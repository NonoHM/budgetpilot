import { randomBytes } from 'node:crypto';
import type { TransactionClient } from '../database/types.ts';
import { normalizeEmail } from './emailAddress.ts';

// What a new password or a change of second factor does to the addresses a member's alerts go to
// (#1886). Relative `.ts` imports: the reset commands in `scripts/` load this in plain Node (#1792).

/**
 * Whether alerts go anywhere but to the account's own mailbox: another app, or another mailbox. The
 * browsers are not counted, they end with their session.
 */
export async function hasOtherAlertAddress(
	db: Pick<TransactionClient, 'alertMail' | 'alertPush' | 'user'>,
	userId: string
): Promise<boolean> {
	const push = await db.alertPush.count({ where: { userId, addressEncrypted: { not: null } } });
	const mail = await db.alertMail.findUnique({ where: { userId }, select: { address: true } });
	return push > 0 || (mail?.address != null && mail.address !== (await ownAddress(db, userId)));
}

/**
 * Erases those addresses, and any still waiting for its code, whoever gave them: somebody who once
 * got past the password would otherwise keep receiving the alerts after the member changed it, or their second factor. The
 * account's own mailbox stays. True when one in use was erased.
 *
 * Run AFTER the statement that ends the account's sessions: a new address commits only with its
 * session, so that statement waits for it and this one then sees it. `AlertPush` is written first,
 * even with nothing to erase there: a run already under way sends nothing once that row has moved
 * (`claim`, `alerts/push.ts`). `AlertSent` is left: whatever is turned on next starts from its own.
 */
export async function eraseOtherAlertAddresses(
	tx: TransactionClient,
	userId: string
): Promise<boolean> {
	await tx.alertPush.updateMany({ where: { userId }, data: { updatedAt: new Date() } });
	const push = await tx.alertPush.updateMany({
		where: { userId, addressEncrypted: { not: null } },
		// A new seed: the topic that was in use is never proposed again.
		data: { addressEncrypted: null, topicSeed: randomBytes(16).toString('hex') }
	});
	// First of the three: it waits for a code being confirmed at this moment, whatever the row holds.
	await tx.alertMail.updateMany({
		where: { userId },
		data: { pendingEncrypted: null, codeExpiresAt: null, codeTries: 0 }
	});
	const own = await ownAddress(tx, userId);
	// Compared here too: MariaDB's collation reads « é » as « e ». And counted by the write, which sees
	// an address confirmed since this transaction's first read where that engine's reads do not.
	const stored = await tx.alertMail.findUnique({ where: { userId }, select: { address: true } });
	const isOther = stored?.address != null && stored.address !== own;
	const mail = await tx.alertMail.deleteMany({
		where: { userId, address: { not: isOther ? null : own } }
	});
	await tx.alertMail.deleteMany({ where: { userId, address: null } });
	return push.count + mail.count > 0;
}

async function ownAddress(db: Pick<TransactionClient, 'user'>, userId: string): Promise<string> {
	const { email } = await db.user.findUniqueOrThrow({
		where: { id: userId },
		select: { email: true }
	});
	return normalizeEmail(email);
}

/**
 * The account has a new address (#2030): the alerts that went to the old one go `to` it, or stop when
 * it is null, nobody having confirmed it. Any address waiting for its code is dropped. `AlertPush` is
 * written first for the same reason as above.
 */
export async function moveAccountAlerts(
	tx: TransactionClient,
	userId: string,
	from: string,
	to: string | null
): Promise<void> {
	await tx.alertPush.updateMany({ where: { userId }, data: { updatedAt: new Date() } });
	// First, as above: it waits for a code being confirmed at this moment.
	await tx.alertMail.updateMany({
		where: { userId },
		data: { pendingEncrypted: null, codeExpiresAt: null, codeTries: 0 }
	});
	// Compared here, for the collation above.
	const stored = await tx.alertMail.findUnique({ where: { userId }, select: { address: true } });
	if (stored?.address !== from) return;
	if (to) await tx.alertMail.update({ where: { userId }, data: { address: to, failures: 0 } });
	else await tx.alertMail.deleteMany({ where: { userId } });
}

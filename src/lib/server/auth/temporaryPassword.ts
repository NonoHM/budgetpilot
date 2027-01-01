import { randomBytes } from 'node:crypto';
import type { TransactionClient } from '../database/types.ts';
import { eraseOtherAlertAddresses } from './alertAddresses.ts';
import { endAllAccess } from './endAccess.ts';

/**
 * A PASSWORD RESET BY SOMEBODY ELSE, and the only code that does one: an administrator on /admin, or
 * the operator with `scripts/reset-password.mjs` (#1792), which plain Node runs, hence the relative
 * `.ts` imports. Two-factor is left on, so a reset never gets past it (ASVS v5.0.0-6.4.3, #155).
 */

// 16 random bytes -> ~22 base64url characters. The policy for a password somebody chooses
// (`auth/passwordPolicy.ts`) accepts it at the default minimum, and its spec holds that.
export function generateTemporaryPassword(): string {
	return randomBytes(16).toString('base64url');
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** Until when one issued now opens a session; `hours` is `BP_TEMPORARY_PASSWORD_HOURS` (#1429). */
export const temporaryPasswordEndsAt = (hours: number, now = new Date()): Date =>
	new Date(now.getTime() + hours * HOUR_MS);

/**
 * How long it still works once it has opened a session. Not zero: the form sent twice, or whose answer
 * was lost, would lock its owner out until another reset.
 */
export const REPEAT_MS = 2 * MINUTE_MS;

/** How long the session it opens lasts, which can only choose a password or sign out. */
export const CHANGE_SESSION_MS = HOUR_MS;

/** The right temporary password, past its time: it opens nothing any more. */
export class TemporaryPasswordEnded extends Error {
	constructor() {
		super('The temporary password has expired or was already used');
	}
}

/** For a screen or a first answer. Decides nothing: `useTemporaryPassword` does, under the lock. */
export const isTemporaryPasswordEnded = (
	user: { forcePasswordChange: boolean; temporaryPasswordExpiresAt: Date | null },
	now = new Date()
): boolean =>
	user.forcePasswordChange &&
	(user.temporaryPasswordExpiresAt === null || user.temporaryPasswordExpiresAt <= now);

/**
 * In the transaction that writes a session: whether the account signs in with a temporary password,
 * which is then used up (ASVS v5.0.0-6.4.1, #1429), or throws when it had ended. Told from the writes,
 * never from a read, which on MySQL could be older than a sign-in this one waited for.
 */
export async function useTemporaryPassword(
	tx: TransactionClient,
	userId: string,
	now: Date
): Promise<boolean> {
	// Holds the row until the commit, so two sign-ins are judged one after the other.
	const waiting = { id: userId, forcePasswordChange: true };
	const held = await tx.user.updateMany({ where: waiting, data: { forcePasswordChange: true } });
	if (held.count === 0) return false;

	const last = new Date(now.getTime() + REPEAT_MS);
	const first = await tx.user.updateMany({
		where: { ...waiting, temporaryPasswordExpiresAt: { gt: last } },
		data: { temporaryPasswordExpiresAt: last }
	});
	if (first.count === 1) return true;
	const again = await tx.user.updateMany({
		where: { ...waiting, temporaryPasswordExpiresAt: { gt: now } },
		data: { forcePasswordChange: true }
	});
	if (again.count === 1) return true;
	throw new TemporaryPasswordEnded();
}

/** Two of `SECURITY_EVENT_KINDS`. */
type ResetKind = 'password_reset_by_admin' | 'password_reset_on_server';

/**
 * Puts a temporary password's hash in force until `expiresAt`, asks for a new one at the next
 * sign-in, and ends every way in the account had, and the alerts sent to another address (#1886).
 * Answers how many access tokens that revoked.
 *
 * The event is on the account's own activity (#1192), with no origin: the device and the network are
 * those of whoever reset it. On the server it is stored with a count of 0, « not in the log yet »:
 * the command's output is not the server's, so the server writes the line (`serverResets.ts`).
 */
export async function setTemporaryPassword(
	tx: TransactionClient,
	userId: string,
	{ passwordHash, expiresAt }: { passwordHash: string; expiresAt: Date },
	kind: ResetKind
): Promise<number> {
	await tx.user.update({
		where: { id: userId },
		data: { passwordHash, forcePasswordChange: true, temporaryPasswordExpiresAt: expiresAt }
	});
	const { tokens } = await endAllAccess(tx, userId);
	const occurredAt = new Date();
	if (await eraseOtherAlertAddresses(tx, userId))
		await tx.securityEvent.create({ data: { userId, kind: 'alert_address_erased', occurredAt } });
	await tx.securityEvent.create({
		data: {
			userId,
			kind,
			occurredAt,
			...(kind === 'password_reset_on_server' && { count: 0 })
		}
	});
	return tokens;
}

import type { TransactionClient } from '../database/types.ts';
import { eraseOtherAlertAddresses } from './alertAddresses.ts';
import { endAllAccess } from './endAccess.ts';

// Relative `.ts` imports: `scripts/reset-two-factor.mjs` loads this in plain Node (#155).

/**
 * Turns two-factor off and drops the recovery codes. False when it was off already. The last accepted
 * step goes with the secret it was a step of (#818): NULL reads « no code accepted since two-factor
 * was last turned off ».
 */
export async function clearTwoFactor(tx: TransactionClient, userId: string): Promise<boolean> {
	const { count } = await tx.user.updateMany({
		where: { id: userId, totpEnabled: true },
		data: {
			totpEnabled: false,
			totpSecretEncrypted: null,
			totpEnabledAt: null,
			totpLastUsedStep: null
		}
	});
	if (count === 0) return false;
	await tx.recoveryCode.deleteMany({ where: { userId } });
	return true;
}

/**
 * TWO-FACTOR REMOVED BY THE OPERATOR, for a member who lost both their device and their recovery
 * codes. No page of the app does this, for an administrator either (the ruling on #155): a stolen
 * administrator session could otherwise strip the factor of any account. The password stays, and
 * every way in the account had ends, with the alerts sent to another address (#1886), as with
 * `setTemporaryPassword`.
 *
 * The event's count of 0 means « not in the log yet »: `serverResets.ts` writes the line.
 */
export async function resetTwoFactor(tx: TransactionClient, userId: string): Promise<boolean> {
	if (!(await clearTwoFactor(tx, userId))) return false;
	await endAllAccess(tx, userId);
	const occurredAt = new Date();
	if (await eraseOtherAlertAddresses(tx, userId))
		await tx.securityEvent.create({ data: { userId, kind: 'alert_address_erased', occurredAt } });
	await tx.securityEvent.create({
		data: { userId, kind: 'two_factor_reset_on_server', occurredAt, count: 0 }
	});
	return true;
}

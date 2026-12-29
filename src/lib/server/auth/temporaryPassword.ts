import { randomBytes } from 'node:crypto';
import type { TransactionClient } from '../database/types.ts';
import { endPendingSignIns, revokeAllAccessTokens } from './endAccess.ts';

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

/** Two of `SECURITY_EVENT_KINDS`. */
type ResetKind = 'password_reset_by_admin' | 'password_reset_on_server';

/**
 * Puts a temporary password's hash in force, asks for a new one at the next sign-in, and ends every
 * way in the account had. Answers how many access tokens that revoked.
 *
 * The event is on the account's own activity (#1192), with no origin: the device and the network are
 * those of whoever reset it. On the server it is stored with a count of 0, « not in the log yet »:
 * the command's output is not the server's, so the server writes the line (`serverResets.ts`).
 */
export async function setTemporaryPassword(
	tx: TransactionClient,
	userId: string,
	passwordHash: string,
	kind: ResetKind
): Promise<number> {
	await tx.user.update({
		where: { id: userId },
		data: { passwordHash, forcePasswordChange: true }
	});
	// The sign-ins waiting at their code step end with the password, before the sessions (#923, see
	// `endPendingSignIns`), and the tokens after them (#1523, see `revokeAllAccessTokens`).
	await endPendingSignIns(tx, userId);
	await tx.session.deleteMany({ where: { userId } });
	const tokens = await revokeAllAccessTokens(tx, userId);
	await tx.securityEvent.create({
		data: {
			userId,
			kind,
			occurredAt: new Date(),
			...(kind === 'password_reset_on_server' && { count: 0 })
		}
	});
	return tokens;
}

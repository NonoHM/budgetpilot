import type { TransactionClient } from '$lib/server/database/types';
import { endAllAccess } from './endAccess';
import { recordSecurityEvent } from './securityEvents';

/**
 * A MEMBER KEPT OUT FOR A TIME (#2032). The account and its data stay, and nothing opens it.
 *
 * A session, or an access token made from one, is the only way into an account. So suspending ends
 * both, and the rest holds by refusing a new session: `createSession`, which writes every one of them,
 * matches `ACTIVE` in the session's own transaction. A new way to sign in is then refused too, without
 * knowing about this. What else reads the column:
 * - `readSessionUser` and `accessTokens.ts`, for one that an older version of the app, back on this
 *   database, opened meanwhile;
 * - `/login`, to answer a right password as a wrong one, before it says more about the account;
 * - `passwordReset.ts`, which sends no link and accepts none;
 * - `alerts/push.ts`, which sends nothing. Bank syncs start from a signed-in member only;
 * - `administrators.ts`, where a suspended one does not count as one.
 */
export const ACTIVE = { suspendedAt: null };

/** What a change ended, or null when the account was already so: nothing is recorded twice. */
export type AccessEnded = { sessions: number; tokens: number } | null;

/** Throws when there is no such account. The row is then held until the commit. */
async function change(tx: TransactionClient, userId: string, from: object, to: Date | null) {
	const { count } = await tx.user.updateMany({
		where: { id: userId, ...from },
		data: { suspendedAt: to }
	});
	if (count === 0) await tx.user.findUniqueOrThrow({ where: { id: userId } });
	return count === 1;
}

/**
 * The account's row first: a sign-in, or a token being made, either waits for it and is refused, or
 * committed before and is ended below.
 */
export async function suspendMember(tx: TransactionClient, userId: string): Promise<AccessEnded> {
	const now = new Date();
	if (!(await change(tx, userId, ACTIVE, now))) return null;
	const ended = await endAllAccess(tx, userId);
	// A way in of its own: an administrator could have sent one to another address of theirs.
	await tx.invitation.updateMany({
		where: { createdByUserId: userId, usedAt: null, revokedAt: null },
		data: { revokedAt: now }
	});
	// Stops an alert run under way that has not claimed its row yet. On the return, the first run records what
	// came up meanwhile without sending it.
	await tx.alertPush.updateMany({ where: { userId }, data: { primed: false } });
	await recordSecurityEvent(tx, userId, 'suspended_by_admin', null);
	return ended;
}

/** Opens sign-in again, and nothing else: what the suspension ended stays ended. */
export async function reactivateMember(tx: TransactionClient, userId: string): Promise<boolean> {
	const changed = await change(tx, userId, { suspendedAt: { not: null } }, null);
	if (changed) await recordSecurityEvent(tx, userId, 'reactivated_by_admin', null);
	return changed;
}

/**
 * Ends the sessions of a member who keeps their account (#252, ASVS v5.0.0-7.4.5), and their access
 * tokens with them, as « log out other sessions » does: whoever held a session could have made one.
 */
export async function endMemberAccess(tx: TransactionClient, userId: string): Promise<AccessEnded> {
	await tx.user.findUniqueOrThrow({ where: { id: userId } });
	const ended = await endAllAccess(tx, userId);
	if (ended.sessions + ended.tokens === 0) return null;
	await recordSecurityEvent(tx, userId, 'sessions_ended_by_admin', null);
	return ended;
}

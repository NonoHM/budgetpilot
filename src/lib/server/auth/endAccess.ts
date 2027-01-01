import type { TransactionClient } from '../database/types.ts';
import { lockMember } from '../database/lockMember.ts';

// What an account's other ways in are ended with, beside its sessions. Relative `.ts` imports:
// `scripts/reset-password.mjs` and `scripts/reset-two-factor.mjs` load this in plain Node (#1792).

/**
 * Ends every sign-in of the account waiting at its code step (#923): the challenge rows go, so a
 * code submitted afterwards is sent back to the password step. Run with every revocation of the
 * account's other sessions, BEFORE the sessions are revoked: a code step that claimed its challenge
 * first holds that row until it commits, and the revocation that follows then sees its session.
 *
 * A password step still comparing when this runs is ended only by a change to how the account signs
 * in (the password, or two-factor on or off, #949), through `signInFactorsStillCurrent` and the User
 * row both write. « Log out other sessions » changes nothing that
 * step reads, so on PostgreSQL a challenge written while it commits outlives it (the contradiction
 * pass on #923): whoever holds it holds the current password, and could sign in again anyway.
 */
export function endPendingSignIns(client: TransactionClient, userId: string) {
	return client.pendingMfaChallenge.deleteMany({ where: { userId } });
}

/**
 * Revokes every token of the account whose own date is not past, and says how many. Run AFTER the
 * statement that ends the account's sessions, never before: a creation still committing holds its
 * session's row, so that statement waits for it, and this one then sees its token. The member's row
 * is taken here and not first: a code step holds its challenge, then needs that row.
 *
 * What any token asked to delete is dropped with them (#1804), also by one that has since expired: it
 * may be the one that leaked.
 */
export async function revokeAllAccessTokens(
	tx: TransactionClient,
	userId: string
): Promise<number> {
	await lockMember(tx, userId);
	await tx.apiDeletion.deleteMany({ where: { userId } });
	const now = new Date();
	const { count } = await tx.personalAccessToken.updateMany({
		// By the date chosen, not `liveWhere`: one that only the instance's longest life ended would
		// work again the day that setting is raised.
		where: { userId, revokedAt: null, expiresAt: { gt: now } },
		data: { revokedAt: now }
	});
	return count;
}

/**
 * Every way in the account has, for a change made by somebody else. Answers how many sessions that
 * still worked, and how many access tokens, it ended. The order is the two functions' above: sign-ins waiting at their code step, then the
 * sessions, then the tokens.
 */
export async function endAllAccess(tx: TransactionClient, userId: string) {
	await endPendingSignIns(tx, userId);
	// Those that still work go first: their number says whether this ended anything.
	const { count: sessions } = await tx.session.deleteMany({
		where: { userId, revokedAt: null, expiresAt: { gt: new Date() } }
	});
	await tx.session.deleteMany({ where: { userId } });
	return { sessions, tokens: await revokeAllAccessTokens(tx, userId) };
}

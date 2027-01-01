import { BACKFILL_USER_EMAIL, BACKFILL_USER_ID, type AuthUser } from '$lib/server/auth';
import {
	administratorIds,
	isOneLeft,
	judgeAdministratorSession,
	UNCLAIMED
} from './administrators';
import type { MemberProfile } from './profile';
import { ensureDefaultCategoriesSeeded } from '$lib/server/categories/defaults';
import { ensureDefaultRulesSeeded } from '$lib/server/categorization/defaultRules';
import { prisma } from '$lib/server/db';
import { ANCHOR_CURRENCY } from '$lib/domain/exchangeRate';
import { newMemberCurrency } from '$lib/server/money/newMemberCurrency';
import { requestReferenceRefresh } from '$lib/server/money/referenceRates';

/** HOW AN ACCOUNT IS WRITTEN, for the sign-up form and for the code that confirms its address (#2030). */

export interface NewMember {
	email: string;
	passwordHash: string;
	profile: MemberProfile;
}

/** Creates the account, or throws `REGISTRATION_RACE` when the accounts changed since `userCount`. */
export async function createUser(
	input: NewMember & {
		admin: AuthUser | null;
		canClaimBackfillUser: boolean;
		userCount: number;
		invitationId?: string;
	}
) {
	if (input.invitationId) {
		return await createUserFromInvitation(input.invitationId, input);
	}
	if (input.canClaimBackfillUser) return await claimBackfillUser(input);
	const administrators = await administratorIds();
	return await prisma.$transaction(async (tx) => {
		// Judged when the request arrived, and its body may have taken minutes to follow (#438).
		if (input.admin) await judgeAdministratorSession(tx, input.admin);
		// Waits for an only administrator who is leaving (#438), so that the count sees it.
		const administered = await isOneLeft(tx, administrators);
		const currentCount = await tx.user.count();
		// The first account makes an administrator; any other needs one to be there.
		if (currentCount !== input.userCount || (currentCount > 0 && !administered))
			throw new Error('REGISTRATION_RACE');
		return tx.user.create({
			data: {
				email: input.email,
				passwordHash: input.passwordHash,
				...input.profile,
				role: currentCount === 0 ? 'ADMIN' : 'USER',
				baseCurrency: newMemberCurrency()
			},
			select: {
				id: true
			}
		});
	});
}

// Marking the invitation as used happens in the SAME transaction as account creation,
// via a conditional updateMany (usedAt: null, revokedAt: null, expiresAt still valid) where
// only the affected row count is trusted: count !== 1 rolls back the transaction (undoing
// the created user), guaranteeing single-use under concurrency without a read-then-write window.
async function createUserFromInvitation(
	invitationId: string,
	{ email, passwordHash, profile }: NewMember
): Promise<{ id: string }> {
	const administrators = await administratorIds();
	return prisma.$transaction(async (tx) => {
		// It opens a member's account, and the only administrator may be leaving right now (#438).
		if (!(await isOneLeft(tx, administrators))) throw new Error('INVITATION_CONSUME_FAILED');
		const user = await tx.user.create({
			data: { email, passwordHash, ...profile, role: 'USER', baseCurrency: newMemberCurrency() },
			select: { id: true }
		});
		const consumed = await tx.invitation.updateMany({
			where: {
				id: invitationId,
				usedAt: null,
				revokedAt: null,
				expiresAt: { gt: new Date() }
			},
			data: { usedAt: new Date(), usedByUserId: user.id }
		});
		if (consumed.count !== 1) throw new Error('INVITATION_CONSUME_FAILED');
		return user;
	});
}

/**
 * SQLite creates this account on every new database, so it is the first one of most installs, and
 * takes the currency of a new member (#1738). One holding data from before accounts keeps its euros.
 */
async function claimBackfillUser({
	email,
	passwordHash,
	profile
}: NewMember): Promise<{ id: string }> {
	const nothing = { none: {} };
	const count = await prisma.$transaction(async (tx) => {
		const claimed = await tx.user.updateMany({
			where: {
				id: BACKFILL_USER_ID,
				email: BACKFILL_USER_EMAIL,
				passwordHash: UNCLAIMED
			},
			data: {
				email,
				passwordHash,
				...profile,
				role: 'ADMIN'
			}
		});
		if (claimed.count === 1) {
			await tx.user.updateMany({
				where: {
					id: BACKFILL_USER_ID,
					accounts: nothing,
					transactions: nothing,
					monthlyBudgets: nothing,
					netWorthAccounts: nothing,
					savingsGoals: nothing
				},
				data: { baseCurrency: newMemberCurrency() }
			});
		}
		return claimed.count;
	});
	if (count !== 1) throw new Error('BACKFILL_CLAIM_FAILED');
	return { id: BACKFILL_USER_ID };
}

/** What a new account needs before its first page. */
export async function fillNewAccount(userId: string): Promise<void> {
	await ensureDefaultCategoriesSeeded(userId);
	await ensureDefaultRulesSeeded(userId);
	// So the first screens have their rates, rather than after the next six hours.
	if (newMemberCurrency() !== ANCHOR_CURRENCY) void requestReferenceRefresh();
}

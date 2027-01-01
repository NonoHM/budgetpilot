import { sameDenomination, type Denomination } from '$lib/domain/money';
import { isStorableIsoDate } from '$lib/domain/transaction';
import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	computeSavingsGoalProgress,
	isSavingsGoalLinkableAccountType,
	resolveSavingsGoalCurrentAmountCents,
	type SavingsGoalStatus
} from '$lib/domain/savingsGoal';
import {
	NET_WORTH_ACCOUNT_TYPES,
	parseNetWorthBalanceCents,
	type NetWorthAccountType
} from '$lib/domain/netWorth';
import type { TransactionClient } from '$lib/server/auth';
import { addOnceFromForm } from '$lib/server/database/formKey';
import { prisma } from '$lib/server/db';
import { normalizeId } from '$lib/server/transactions/where';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';

const MAX_NAME_LENGTH = 120;

export interface SaveSavingsGoalInput {
	name: string;
	targetAmount: string;
	/** 'manual' or 'linked'. Anything else is rejected. */
	trackingMode: string;
	netWorthAccountId?: string;
	/** Only used when trackingMode is 'manual'. Empty/absent = 0. */
	currentAmount?: string;
	/** Optional deadline (YYYY-MM-DD). Empty/absent = no deadline. */
	targetDate?: string;
}

export interface SavingsGoalRecord {
	id: string;
	name: string;
	targetAmountCents: number;
	currentAmountCents: number;
	startingBalanceCents: number;
	/** The pair every amount above is in: the edit form is filled at its exponent (#1451). */
	currency: string;
	exponent: number;
	targetDate: string | null;
	progressPercent: number;
	status: SavingsGoalStatus;
	linkedAccount: { id: string; name: string } | null;
	/** True once the linked account was deleted, or became one a goal cannot follow (#1836): the
	 *  amount is then the last one it had before. */
	linkStale: boolean;
	/** The account that is still there and can no longer be followed: the notice names it. */
	retypedAccountName: string | null;
	reachedAt: string | null;
	reachedBannerDismissedAt: string | null;
	createdAt: string;
}

type SavingsGoalWithAccount = Awaited<ReturnType<typeof findActiveGoals>>[number];

async function findActiveGoals(userId: string) {
	return prisma.savingsGoal.findMany({
		where: { userId, deletedAt: null },
		orderBy: { createdAt: 'asc' },
		include: {
			netWorthAccount: {
				select: {
					id: true,
					name: true,
					type: true,
					balanceCents: true,
					currency: true,
					exponent: true,
					deletedAt: true
				}
			}
		}
	});
}

/**
 * Active goals with progress computed live (from the linked account's balance, or the goal's
 * own currentAmountCents), and what the page stores of it. Writes nothing itself: a token that only
 * reads has to change nothing (#1799).
 */
export async function viewSavingsGoals(userId: string) {
	const goals = await findActiveGoals(userId);
	const now = new Date();
	// Read once per account, however many goals follow it.
	const lastFollowed = new Map<string, Promise<number | null>>();

	return Promise.all(
		goals.map(async (goal) => {
			const account = goal.netWorthAccount;
			const retyped = account !== null && !canFollow(account);
			const linkStale = account !== null && (account.deletedAt !== null || retyped);
			const followedCents = await followedAmount(prisma, userId, goal, lastFollowed);
			const currentAmountCents = resolveSavingsGoalCurrentAmountCents(goal, followedCents);

			const progress = computeSavingsGoalProgress({
				targetAmountCents: goal.targetAmountCents,
				currentAmountCents,
				startingBalanceCents: goal.startingBalanceCents,
				targetDate: goal.targetDate,
				createdAt: goal.createdAt,
				now
			});

			let { reachedAt, reachedBannerDismissedAt } = goal;
			const updateData: {
				reachedAt?: Date | null;
				reachedBannerDismissedAt?: null;
				currentAmountCents?: number;
			} = {};

			if (progress.status === 'reached' && reachedAt === null) {
				reachedAt = now;
				updateData.reachedAt = now;
			} else if (progress.status !== 'reached' && (await reachedByDebt(prisma, userId, goal))) {
				({ reachedAt, reachedBannerDismissedAt } = NOT_REACHED);
				Object.assign(updateData, NOT_REACHED);
			}

			// Stored on every read, so that an account deleted later leaves the last amount known, not the
			// one of the goal's last edit. It also gives a goal that stored a debt its savings back (#1836).
			if (followedCents !== null && followedCents !== goal.currentAmountCents) {
				updateData.currentAmountCents = followedCents;
			}

			return {
				goal,
				updateData,
				record: toRecord(
					{ ...goal, reachedAt, reachedBannerDismissedAt },
					progress,
					currentAmountCents,
					{ linkStale, retypedAccountName: retyped && !account.deletedAt ? account.name : null }
				)
			};
		})
	);
}

const canFollow = ({ type }: { type: string }) =>
	isSavingsGoalLinkableAccountType(type as NetWorthAccountType);

/** The account types a goal follows, for a query. */
const FOLLOWED_TYPES = NET_WORTH_ACCOUNT_TYPES.filter(isSavingsGoalLinkableAccountType);

type FollowingGoal = Denomination & {
	netWorthAccountId: string | null;
	netWorthAccount:
		(Denomination & { type: string; balanceCents: number; deletedAt: Date | null }) | null;
};
type Db = TransactionClient | typeof prisma;

const NEWEST = [{ capturedAt: 'desc' }, { id: 'desc' }] as const satisfies object;

/**
 * What the account of a goal says it has saved, or null when the goal's own amount stands: it
 * follows none, one deleted since, or one in another currency (#313), whose balance is never read as
 * progress.
 *
 * An account that became a debt or a property no longer feeds the goal (#1836): what counts is its
 * last balance before, read from the curve, where each balance keeps the type it was entered with.
 * Nothing has to be stored when the type changes, and a goal that already stored a debt comes right.
 */
export async function followedAmount(
	db: Db,
	userId: string,
	goal: FollowingGoal,
	lastFollowed = new Map<string, Promise<number | null>>()
): Promise<number | null> {
	const { netWorthAccountId: accountId, netWorthAccount: account } = goal;
	if (!accountId || !account || !sameDenomination(account, goal)) return null;
	if (canFollow(account)) return account.deletedAt ? null : account.balanceCents;

	// The goal and its account hold the same currency here, so the account alone is the key.
	const last = lastFollowed.get(accountId) ?? readLastFollowed(db, userId, accountId, goal);
	lastFollowed.set(accountId, last);
	return last;
}

async function readLastFollowed(
	db: Db,
	userId: string,
	accountId: string,
	{ currency, exponent }: Denomination
): Promise<number | null> {
	const last = await db.netWorthSnapshot.findFirst({
		where: { userId, accountId, type: { in: FOLLOWED_TYPES }, currency, exponent },
		orderBy: [...NEWEST],
		select: { balanceCents: true }
	});
	return last?.balanceCents ?? null;
}

/**
 * Whether the day a goal was first seen reached is one when its account was a debt or a property:
 * before #1836 what is owed could reach the target, and the real day would then never be told.
 */
export async function reachedByDebt(
	db: Db,
	userId: string,
	{ netWorthAccountId: accountId, reachedAt }: FollowingGoal & { reachedAt: Date | null }
): Promise<boolean> {
	if (!accountId || !reachedAt) return false;
	const then = await db.netWorthSnapshot.findFirst({
		where: { userId, accountId, capturedAt: { lte: reachedAt } },
		orderBy: [...NEWEST],
		select: { type: true }
	});
	return then !== null && !canFollow(then);
}

/** What takes back the day a target was reached: it is still to reach, and to be told. */
export const NOT_REACHED = { reachedAt: null, reachedBannerDismissedAt: null } as const;

/**
 * The goals as the page shows them, with reachedAt set lazily the first time this detects the
 * target is met — mirrors the "write on change" pattern already used by NetWorthSnapshot. reachedAt
 * is never rewritten once set, and the status badge itself always stays independently live.
 *
 * Stored only over the goal that was read: one the member edited, unlinked or removed in between
 * keeps what they saved, and the next read works from that.
 */
export async function readSavingsGoals(userId: string): Promise<SavingsGoalRecord[]> {
	const views = await viewSavingsGoals(userId);
	return Promise.all(
		views.map(async ({ goal, updateData, record }) => {
			if (Object.keys(updateData).length > 0) {
				const { id, netWorthAccountId, currentAmountCents, targetAmountCents, reachedAt } = goal;
				await prisma.savingsGoal.updateMany({
					where: {
						id,
						userId,
						deletedAt: null,
						netWorthAccountId,
						currentAmountCents,
						targetAmountCents,
						reachedAt
					},
					data: updateData
				});
			}
			return record;
		})
	);
}

export interface SavingsGoalHistoryPoint {
	capturedAt: string;
	balanceCents: number;
}

/** Snapshot history for the linked account, empty for a manually tracked goal (no snapshots exist). */
export async function readSavingsGoalHistory(
	userId: string,
	goalId: string
): Promise<SavingsGoalHistoryPoint[]> {
	const id = normalizeId(goalId);
	if (!id) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}

	const goal = await prisma.savingsGoal.findFirst({
		where: { id, userId, deletedAt: null },
		select: { netWorthAccountId: true }
	});
	if (!goal) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}
	if (!goal.netWorthAccountId) return [];

	const snapshots = await prisma.netWorthSnapshot.findMany({
		// Not what the account was once it became a debt or a property (#1836).
		where: { userId, accountId: goal.netWorthAccountId, type: { in: FOLLOWED_TYPES } },
		orderBy: { capturedAt: 'asc' },
		select: { capturedAt: true, balanceCents: true }
	});

	return snapshots.map((snapshot) => ({
		capturedAt: snapshot.capturedAt.toISOString(),
		balanceCents: snapshot.balanceCents
	}));
}

export async function createSavingsGoal(
	userId: string,
	input: SaveSavingsGoalInput,
	formKey?: string
): Promise<{ id: string; added: boolean }> {
	const form = { key: formKey, kind: 'savings-goal', fields: input } as const;
	return addOnceFromForm(userId, form, () => prepareSavingsGoal(userId, input));
}

async function prepareSavingsGoal(userId: string, input: SaveSavingsGoalInput) {
	// A new goal is held in the member's base (#1451), and read at its exponent.
	const denomination = await totalsCurrency(userId);
	const parsed = await validateInput(userId, input, denomination);

	return async (db: TransactionClient, keyId?: string) => {
		const { id } = await db.savingsGoal.create({
			data: {
				...(keyId && { id: keyId }),
				currency: denomination.currency,
				exponent: denomination.exponent,
				userId,
				name: parsed.name,
				targetAmountCents: parsed.targetAmountCents,
				netWorthAccountId: parsed.netWorthAccountId,
				currentAmountCents: parsed.currentAmountCents,
				startingBalanceCents: parsed.currentAmountCents,
				targetDate: parsed.targetDate
			},
			select: { id: true }
		});
		return { keyId: id };
	};
}

export async function updateSavingsGoal(
	userId: string,
	goalId: string,
	input: SaveSavingsGoalInput
): Promise<void> {
	const id = normalizeId(goalId);
	if (!id) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}

	const existing = await prisma.savingsGoal.findFirst({ where: { id, userId, deletedAt: null } });
	if (!existing) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}

	// Read and written in the goal's own pair (#1451): an edit never re-denominates a goal.
	const parsed = await validateInput(userId, input, existing);

	await prisma.savingsGoal.updateMany({
		where: { id, userId },
		data: {
			name: parsed.name,
			targetAmountCents: parsed.targetAmountCents,
			netWorthAccountId: parsed.netWorthAccountId,
			currentAmountCents: parsed.currentAmountCents,
			targetDate: parsed.targetDate
			// startingBalanceCents is intentionally never touched by an edit: it's a fixed
			// informational anchor set once at creation, used only to estimate the real saving
			// pace since the goal was created.
		}
	});
}

/** Soft delete, consistent with deleteNetWorthAccount. */
export async function deleteSavingsGoal(
	userId: string,
	goalId: string,
	client: TransactionClient = prisma
): Promise<void> {
	const id = normalizeId(goalId);
	if (!id) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}

	const result = await client.savingsGoal.updateMany({
		where: { id, userId, deletedAt: null },
		data: { deletedAt: new Date() }
	});
	if (result.count === 0) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}
}

/** The most goals one request marks. A member with more sees the banner again for the others. */
export const MAX_DISMISSED_GOALS = 500;

/**
 * Marks the one-time "goal reached" banner of these goals as dismissed: those it named, so a goal
 * reached since keeps its own. Once set, it never reappears — even after a later re-crossing of the
 * target, unless the target was reached by a debt (`NOT_REACHED`). Sent twice, it changes nothing more.
 */
export async function dismissReachedBanner(userId: string, goalIds: string[]): Promise<void> {
	const ids = goalIds.slice(0, MAX_DISMISSED_GOALS).map(normalizeId).filter(Boolean);
	const { count } = ids.length
		? await prisma.savingsGoal.updateMany({
				where: { id: { in: ids }, userId, deletedAt: null, reachedAt: { not: null } },
				data: { reachedBannerDismissedAt: new Date() }
			})
		: { count: 0 };
	if (count === 0) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}
}

async function validateInput(
	userId: string,
	input: SaveSavingsGoalInput,
	/** The pair the goal is (or will be) held in: every amount is read at its exponent (#1451). */
	denomination: Denomination
): Promise<{
	name: string;
	targetAmountCents: number;
	netWorthAccountId: string | null;
	currentAmountCents: number;
	targetDate: Date | null;
}> {
	const name = input.name.trim();
	if (!name || name.length > MAX_NAME_LENGTH) throw error(400, m.savings_goal_error_invalid_name());

	const targetAmountCents = parseNetWorthBalanceCents(input.targetAmount, denomination);
	if (targetAmountCents === null || targetAmountCents <= 0) {
		throw error(400, m.savings_goal_error_invalid_target());
	}

	const linked = input.trackingMode === 'linked';
	if (!linked && input.trackingMode !== 'manual') {
		throw error(400, m.savings_goal_error_invalid_account());
	}

	let netWorthAccountId: string | null = null;
	let currentAmountCents = 0;

	if (linked) {
		netWorthAccountId = normalizeId(input.netWorthAccountId ?? '');
		if (!netWorthAccountId) {
			// A malformed id gets the answer an unknown account gets, so the same line: the log is
			// exactly as distinguishable as the answer (L4a design rule 3). An absent one is no
			// reference at all (the picker has no native `required`), so it writes nothing.
			if ((input.netWorthAccountId ?? '').trim() !== '') {
				logReferenceRefused(userId, 'net_worth_account');
			}
			throw error(400, m.savings_goal_error_invalid_account());
		}

		const balanceCents = await followedBalance(prisma, userId, netWorthAccountId, denomination);
		if (balanceCents === null) {
			logReferenceRefused(userId, 'net_worth_account');
			throw error(400, m.savings_goal_error_invalid_account());
		}
		currentAmountCents = balanceCents;
	} else {
		const rawCurrent = (input.currentAmount ?? '').trim();
		if (rawCurrent) {
			const parsedCurrent = parseNetWorthBalanceCents(rawCurrent, denomination);
			if (parsedCurrent === null || parsedCurrent < 0) {
				throw error(400, m.savings_goal_error_invalid_current());
			}
			currentAmountCents = parsedCurrent;
		}
	}

	const targetDate = parseTargetDate(input.targetDate);
	if (targetDate === false) throw error(400, m.savings_goal_error_invalid_date());

	return { name, targetAmountCents, netWorthAccountId, currentAmountCents, targetDate };
}

/**
 * The balance of the member's net worth account a goal held in `denomination` may follow, or null.
 *
 * #313: linking copies the account's balance into the goal, so an account in another pair than the
 * goal's is refused like an unknown one rather than stored as a false figure. /net-worth does not
 * offer it. The goal's pair, not the default (#1451): an edit after the base changed must not copy a
 * balance in the new unit into a goal held in the old one.
 */
export async function followedBalance(
	db: TransactionClient | typeof prisma,
	userId: string,
	netWorthAccountId: string,
	denomination: Denomination
): Promise<number | null> {
	const account = await db.netWorthAccount.findFirst({
		where: { id: netWorthAccountId, userId, deletedAt: null },
		select: { type: true, balanceCents: true, currency: true, exponent: true }
	});
	return account && canFollow(account) && sameDenomination(account, denomination)
		? account.balanceCents
		: null;
}

/**
 * Empty/absent = no deadline (null). Malformed date = false (rejected by the caller).
 *
 * Through `isStorableIsoDate`, the one reading every date writer shares (#758): a calendar date
 * whose year an engine stores faithfully. It used to test the digit shape alone, so `0026-05-01`
 * was stored (MariaDB reads it back as 2026) and `2026-02-30` rolled over
 * to March 2. `storableDateColumns.spec.ts` probes this writer beside every other.
 */
export function parseTargetDate(raw: string | undefined): Date | null | false {
	const trimmed = (raw ?? '').trim();
	if (!trimmed) return null;
	if (!isStorableIsoDate(trimmed)) return false;

	return new Date(`${trimmed}T12:00:00.000Z`);
}

function toRecord(
	goal: SavingsGoalWithAccount,
	progress: { progressPercent: number; status: SavingsGoalStatus },
	currentAmountCents: number,
	{ linkStale, retypedAccountName }: Pick<SavingsGoalRecord, 'linkStale' | 'retypedAccountName'>
): SavingsGoalRecord {
	return {
		id: goal.id,
		name: goal.name,
		targetAmountCents: goal.targetAmountCents,
		currentAmountCents,
		startingBalanceCents: goal.startingBalanceCents,
		currency: goal.currency,
		exponent: goal.exponent,
		targetDate: goal.targetDate ? goal.targetDate.toISOString() : null,
		progressPercent: progress.progressPercent,
		status: progress.status,
		linkedAccount:
			goal.netWorthAccount && !linkStale
				? { id: goal.netWorthAccount.id, name: goal.netWorthAccount.name }
				: null,
		linkStale,
		retypedAccountName,
		reachedAt: goal.reachedAt ? goal.reachedAt.toISOString() : null,
		reachedBannerDismissedAt: goal.reachedBannerDismissedAt
			? goal.reachedBannerDismissedAt.toISOString()
			: null,
		createdAt: goal.createdAt.toISOString()
	};
}

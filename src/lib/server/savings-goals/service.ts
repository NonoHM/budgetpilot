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
import { parseNetWorthBalanceCents, type NetWorthAccountType } from '$lib/domain/netWorth';
import type { TransactionClient } from '$lib/server/auth';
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
	/** True once the linked account was removed/soft-deleted after the goal was linked — the
	 *  displayed amount is then frozen at its last known value (currentAmountCents). */
	linkStale: boolean;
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

	return goals.map((goal) => {
		const linkStale = goal.netWorthAccountId !== null && goal.netWorthAccount?.deletedAt != null;
		// #313: a balance in another currency than the goal's is never read as progress, nor
		// copied into `currentAmountCents` below. The goal keeps its own last stored amount.
		const linkedBalanceCents =
			goal.netWorthAccount &&
			goal.netWorthAccount.deletedAt == null &&
			sameDenomination(goal.netWorthAccount, goal)
				? goal.netWorthAccount.balanceCents
				: null;
		const currentAmountCents = resolveSavingsGoalCurrentAmountCents(goal, linkedBalanceCents);

		const progress = computeSavingsGoalProgress({
			targetAmountCents: goal.targetAmountCents,
			currentAmountCents,
			startingBalanceCents: goal.startingBalanceCents,
			targetDate: goal.targetDate,
			createdAt: goal.createdAt,
			now
		});

		let reachedAt = goal.reachedAt;
		const updateData: { reachedAt?: Date; currentAmountCents?: number } = {};

		if (progress.status === 'reached' && reachedAt === null) {
			reachedAt = now;
			updateData.reachedAt = now;
		}

		// Keeps currentAmountCents in sync with the live linked balance on every read, so that
		// if the link later goes stale (account soft-deleted/unlinked), the "frozen at its last
		// known value" fallback (see linkStale below) actually reflects the last known value —
		// not whatever was captured at goal creation/last edit.
		if (linkedBalanceCents !== null && linkedBalanceCents !== goal.currentAmountCents) {
			updateData.currentAmountCents = linkedBalanceCents;
		}

		return {
			goal,
			updateData,
			record: toRecord(goal, progress, currentAmountCents, linkStale, reachedAt)
		};
	});
}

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
		where: { userId, accountId: goal.netWorthAccountId },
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
	input: SaveSavingsGoalInput
): Promise<{ id: string }> {
	// A new goal is held in the member's base (#1451), and read at its exponent.
	const denomination = await totalsCurrency(userId);
	const parsed = await validateInput(userId, input, denomination);

	const created = await prisma.savingsGoal.create({
		data: {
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

	return { id: created.id };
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

/**
 * Marks the one-time "goal reached" banner as dismissed. Once set, it never reappears — even
 * after a later re-crossing of the target (reachedAt itself is never reset either).
 */
export async function dismissReachedBanner(userId: string, goalId: string): Promise<void> {
	const id = normalizeId(goalId);
	if (!id) {
		logReferenceRefused(userId, 'savings_goal');
		throw error(404, m.savings_goal_error_not_found());
	}

	const result = await prisma.savingsGoal.updateMany({
		where: { id, userId, deletedAt: null, reachedAt: { not: null } },
		data: { reachedBannerDismissedAt: new Date() }
	});
	if (result.count === 0) {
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
	return account &&
		isSavingsGoalLinkableAccountType(account.type as NetWorthAccountType) &&
		sameDenomination(account, denomination)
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
	linkStale: boolean,
	reachedAt: Date | null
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
		reachedAt: reachedAt ? reachedAt.toISOString() : null,
		reachedBannerDismissedAt: goal.reachedBannerDismissedAt
			? goal.reachedBannerDismissedAt.toISOString()
			: null,
		createdAt: goal.createdAt.toISOString()
	};
}

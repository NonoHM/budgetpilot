import { rescaleMinorUnits, sameDenomination, type Denomination } from '$lib/domain/money';
import { denominationOf } from '$lib/domain/currencies';
import { isStorableIsoDate } from '$lib/domain/transaction';
import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	buildNetWorthTimeline,
	isLinkableNetWorthAccountType,
	isNetWorthAccountType,
	parseNetWorthBalanceCents,
	type NetWorthAccountType,
	type NetWorthTimeline
} from '$lib/domain/netWorth';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { loadRates, utcDay } from '$lib/server/money/conversion';
import { toBase } from '$lib/domain/conversion';
import { isSavingsGoalLinkableAccountType } from '$lib/domain/savingsGoal';
import { normalizeId } from '$lib/server/transactions/where';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { lockMember } from '$lib/server/receipts/removals';
import {
	accountsForList,
	displayAccountName,
	type NameableAccount
} from '$lib/server/accounts/projection';
import { ensureManualAccount, findManualAccount } from '$lib/server/budget/dashboard';
import { writeNetWorthLink } from './link';
import { formatShortDate } from '$lib/domain/dateFormat';
import { getLocale } from '$lib/paraglide/runtime';
import { holdsPositions, positionsStateBalance } from './positionGuards';
import {
	LOAN_COLUMNS,
	loanOf,
	newestBalance,
	repaymentAround,
	repaymentColumns,
	repaymentOf,
	stopLoanWithin
} from './loan';
import type { LoanTerms } from '$lib/domain/loan';
import {
	estimatedBalance,
	readLoanEntry,
	withLoanPayments,
	type LoanEntry,
	type LoanRefusal,
	type TrackedBalance
} from '$lib/domain/loanTracking';
import {
	canHoldPlan,
	isLoan,
	lowPoint,
	lowPointOpens,
	owedCents,
	readPlanEntry,
	sameRepayment,
	trackedPlan,
	type Owed,
	type PlanEntry,
	type PlanPoint,
	type PlanRefusal,
	type Repayment,
	type TrackedPlan
} from '$lib/domain/payoffPlan';
import { logReferenceRefused } from '$lib/server/logging/authz';

const MAX_NAME_LENGTH = 120;

export interface SaveNetWorthAccountInput {
	name: string;
	type: string;
	balance: string;
	/** Optional "as of" date (YYYY-MM-DD) for backdating a snapshot. Empty/absent = now. */
	asOfDate?: string;
	/**
	 * ISO 4217 code, read on CREATE only (#1451): an account's pair is written once and never moves.
	 * Absent means the member's base. A claim, validated against the table, refused otherwise.
	 */
	currency?: string;
	/** How a debt is repaid (#191). Absent: nothing is said of it, and what is stored stays. */
	loan?: LoanEntry;
	/** How a card or an overdraft is repaid, in place of `loan`. */
	plan?: PlanEntry;
	/** The day the form was shown, so a balance left as shown is still known as such the next day. */
	shownOn?: string;
}

export interface NetWorthAccountRecord {
	id: string;
	name: string;
	type: NetWorthAccountType;
	/** What the account holds today: for a loan, the balance entered less the payments due since. */
	balanceCents: number;
	/** For a debt: the balance last entered, its day, and how it is repaid from there (#191). */
	debt: { balanceCents: number; since: string; terms: LoanTerms | null } | null;
	/** How a card or an overdraft is repaid (#191), and the balances that tell whether it is. */
	plan: TrackedPlan | null;
	/** For a debt or a checking account: what a plan started today would have to repay. */
	owedCents: number | null;
	/** For a checking account: the most it owed this month, whatever balance is typed for today. */
	lowCents: number | null;
	/**
	 * What `balanceCents` is denominated in, carried on the record rather than assumed by whoever
	 * renders it. The pair travels together for the reason on `Account.currency` in
	 * prisma/schema.prisma: a magnitude without an exponent does not identify an amount.
	 */
	currency: string;
	exponent: number;
	createdAt: string;
	updatedAt: string;
	/** True when at least one technical Account (manual entry or CSV import bucket) links here. */
	connected: boolean;
	/** A bank connection states its balance. */
	synced: boolean;
	/** Its balance is the sum of its positions and its cash (#1460). */
	hasPositions: boolean;
	/** The imported accounts among them, whose statements can be checked (#1672). */
	statementAccounts: { id: string; displayName: string }[];
}

/** Active (non soft-deleted) accounts only — the current list/donut/total. */
export async function readNetWorthAccounts(
	userId: string,
	now = new Date()
): Promise<NetWorthAccountRecord[]> {
	const [accounts, history] = await Promise.all([
		prisma.netWorthAccount.findMany({
			where: { userId, deletedAt: null },
			orderBy: { createdAt: 'asc' },
			include: {
				accounts: {
					where: { userId },
					orderBy: { createdAt: 'asc' },
					select: {
						id: true,
						name: true,
						nameKey: true,
						source: true,
						institution: true,
						bankConnectionId: true,
						syncedBalanceDate: true
					}
				}
			}
		}),
		readRepayable(userId)
	]);

	return accounts.map((account) => toRecord(account, history.get(account.id) ?? [], now));
}

type RepayableBalance = TrackedBalance & { type: string; repayment: Repayment | null };

/** Every balance of the accounts that can owe, in the order the curve reads them. */
async function readRepayable(userId: string): Promise<Map<string, RepayableBalance[]>> {
	const rows = await prisma.netWorthSnapshot.findMany({
		where: { userId, account: { deletedAt: null, type: { in: ['debt', 'checking'] } } },
		orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
		select: { accountId: true, type: true, balanceCents: true, capturedAt: true, ...LOAN_COLUMNS }
	});
	const history = new Map<string, RepayableBalance[]>();
	for (const row of rows) {
		const own = history.get(row.accountId) ?? [];
		own.push({ ...row, loan: loanOf(row), repayment: repaymentOf(row) });
		history.set(row.accountId, own);
	}
	return history;
}

/**
 * Every snapshot for this user, including snapshots of soft-deleted accounts: the timeline
 * must keep showing historically-correct past points even after an account is "removed"
 * from the current list (see buildNetWorthTimeline's doc comment).
 *
 * And every CLOSURE, which is the other half of the same sentence. Reading the snapshots alone
 * left each account's last balance carried forward past the moment the user removed it, so the
 * curve's present point disagreed with the headline above it by exactly the accounts that had
 * been closed.
 */
export async function readNetWorthSeries(
	userId: string,
	now = new Date()
): Promise<NetWorthTimeline> {
	const [stored, closed] = await Promise.all([
		prisma.netWorthSnapshot.findMany({
			where: { userId },
			// Ordered, and the order is load-bearing: `buildNetWorthTimeline` sorts by `capturedAt`
			// with a stable sort, so two snapshots at the SAME instant keep the order they arrive in
			// and the last one wins the point. Unordered, that was whatever the engine returned.
			// This is the same tie-break `updateNetWorthAccount` uses to decide the account's current
			// balance, which is what makes the headline and the curve agree on a tie rather than
			// each picking a defensible different row.
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
			select: {
				accountId: true,
				type: true,
				balanceCents: true,
				currency: true,
				exponent: true,
				capturedAt: true,
				...LOAN_COLUMNS
			}
		}),
		prisma.netWorthAccount.findMany({
			where: { userId, deletedAt: { not: null } },
			select: { id: true, deletedAt: true }
		})
	]);

	const base = await totalsCurrency(userId);
	const closures = new Map(closed.map((account) => [account.id, account.deletedAt as Date]));
	const snapshots = withLoanPayments(
		stored.map((row) => ({ ...row, type: row.type as NetWorthAccountType, loan: loanOf(row) })),
		closures,
		now
	);
	// #1453: a balance in another currency counts at each point's rate, and the curve then ends on
	// today, the day the headline converts at, so the two figures on one card agree.
	const foreign = snapshots.filter((snapshot) => !sameDenomination(snapshot, base));
	const rates =
		foreign.length === 0
			? null
			: await loadRates(
					userId,
					foreign.map((snapshot) => snapshot.currency),
					base,
					new Date(foreign.reduce((min, s) => Math.min(min, s.capturedAt.getTime()), Infinity)),
					now
				);
	// No spread: past the engine's argument limit `Math.max(...rows)` throws (security review F2).
	const lastCapture = snapshots.reduce((max, s) => Math.max(max, s.capturedAt.getTime()), 0);
	return buildNetWorthTimeline(
		snapshots,
		closures,
		base,
		rates
			? {
					toBaseAt: (row, at) => toBase(row.balanceCents, row, utcDay(at), base, rates),
					// A payment due today sits at `now`, which still has to be converted at today's rate.
					until: now.getTime() >= lastCapture ? now : undefined
				}
			: {}
	);
}

export async function createNetWorthAccount(
	userId: string,
	input: SaveNetWorthAccountInput
): Promise<{ id: string }> {
	const denomination =
		input.currency === undefined ? await totalsCurrency(userId) : denominationOf(input.currency);
	if (!denomination) throw error(400, m.money_error_currency_not_listed());
	const checked = validateInput(input, denomination);
	const now = new Date();
	const from = { balanceCents: checked.balanceCents, day: isoDay(checked.asOf ?? now) };
	let repayment: Repayment | null = null;
	if (checked.type === 'debt' && input.loan) {
		repayment = checkedLoan(input.loan, { from, denomination, today: isoDay(now) }).terms;
	} else if (canHoldPlan(checked.type) && input.plan) {
		const owed = { owedCents: owedCents(checked.type, from.balanceCents), day: from.day };
		repayment = checkedPlan(input.plan, { from: owed, denomination, today: isoDay(now) });
	}

	return prisma.$transaction(async (tx) => {
		// A name has no unique key, so two of the same member go one after the other, the API's too.
		await lockMember(tx, userId);
		await assertNameAvailable(tx, userId, checked.name, null);
		return { id: await createNetWorthAccountWithin(tx, userId, checked, denomination, repayment) };
	});
}

/** The account and the first point of its curve, for the page and the API (#1731). */
export async function createNetWorthAccountWithin(
	tx: Tx,
	userId: string,
	{ name, type, balanceCents, asOf }: CheckedNetWorthAccount,
	{ currency, exponent }: Denomination,
	repayment: Repayment | null = null
): Promise<string> {
	const { id } = await tx.netWorthAccount.create({
		data: { currency, exponent, userId, name, nameKey: computeNameKey(name), type, balanceCents },
		select: { id: true }
	});
	await tx.netWorthSnapshot.create({
		data: {
			currency,
			exponent,
			userId,
			accountId: id,
			type,
			balanceCents,
			capturedAt: asOf ?? new Date(),
			...repaymentColumns(repayment)
		}
	});
	return id;
}

export async function updateNetWorthAccount(
	userId: string,
	accountId: string,
	input: SaveNetWorthAccountInput
): Promise<void> {
	if (!normalizeId(accountId)) {
		logReferenceRefused(userId, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}

	// The balance is read at the ACCOUNT's exponent (#1451). Read before the transaction: the pair is
	// written once at creation and never updated, so no concurrent write can move it.
	const denomination = await prisma.netWorthAccount.findFirst({
		where: { id: accountId, userId, deletedAt: null },
		select: { currency: true, exponent: true }
	});
	if (!denomination) {
		logReferenceRefused(userId, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}
	const { name, type, balanceCents, asOf } = validateInput(input, denomination);

	await prisma.$transaction(async (tx) => {
		await lockMember(tx, userId);
		// Read-then-write inside the SAME transaction (SQLite serializes writers), closing the
		// TOCTOU gap of a prior version that read `existing` before starting the transaction:
		// a concurrent update could otherwise slip in between the read and the write below.
		const existing = await tx.netWorthAccount.findFirst({
			where: { id: accountId, userId, deletedAt: null }
		});
		if (!existing) {
			logReferenceRefused(userId, 'net_worth_account');
			throw error(404, m.net_worth_error_not_found());
		}

		await assertNameAvailable(tx, userId, name, accountId);
		if (type !== existing.type && (await holdsPositions(tx, userId, accountId))) {
			throw error(409, m.positions_error_type_kept());
		}

		const now = new Date();
		const shownAt = dayShown(input.shownOn) ?? now;
		const newest = await newestBalance(tx, userId, accountId);
		const current = newest?.repayment ?? null;
		const shown = newest ? estimatedBalance(newest, shownAt) : existing.balanceCents;
		// The form always sends the balance, so one left as it was shown states nothing, unless a day
		// is named: today included, which `asOf` does not tell apart from no day at all.
		// A type changed for a past day left another one on the newest balance: today's is said again.
		const stated =
			Boolean(input.asOfDate) ||
			type !== existing.type ||
			(newest !== null && newest.type !== type) ||
			balanceCents !== shown;

		let repayment = newest?.type === type ? current : null;
		let restart: number | null = null;
		if (type === 'debt' && input.loan) {
			await refuseSyncedLoan(tx, userId, accountId, input.loan);
			// Terms are about the present, and a balance for a past day keeps the ones of its time: both
			// in one form would have a figure of one worked out from the other.
			if (asOf) throw error(400, m.loan_past_day());
			const standing = newest && {
				balanceCents: newest.balanceCents,
				day: isoDay(newest.capturedAt)
			};
			const read = checkedLoan(input.loan, {
				from: stated || !standing ? { balanceCents, day: isoDay(now) } : standing,
				denomination,
				today: isoDay(shownAt),
				standing: standing && newest.loan && { ...standing, terms: newest.loan }
			});
			repayment = read.terms;
			// Up to now, not to the day the page was shown: a payment can have been due since, also on
			// a balance entered that very day.
			if (read.moved && !stated && newest && isoDay(newest.capturedAt) < isoDay(now)) {
				restart = estimatedBalance(newest, now);
			}
		} else if (canHoldPlan(type) && input.plan) {
			if (asOf) throw error(400, m.loan_past_day());
			const owed = await owedToday(tx, userId, accountId, type, balanceCents, now);
			// Never repaid at this amount any more, it still goes on with a new name or balance.
			const kept = repayment && !isLoan(repayment) ? repayment : null;
			repayment = checkedPlan(input.plan, { from: owed, denomination, kept });
		}
		const changed = !sameRepayment(repayment, current);
		// A plan starts from the balance of the day it is made, and one that is given up ends there:
		// neither is written on a balance entered before, unlike the terms of a loan.
		const planned = repayment ?? current;
		if (changed && !asOf && planned && !isLoan(planned)) {
			restart = stated || !newest ? balanceCents : estimatedBalance(newest, now);
		}

		if (stated && restart === null) {
			await recordBalanceWithin(tx, userId, existing, {
				type,
				balanceCents,
				asOf,
				repayment: changed ? repayment : undefined
			});
			// The type is the account's as of today, whatever day the balance was for: a newer balance
			// left under another one would count as a debt in the total and as an asset on the curve.
			if (asOf && newest && newest.type !== type && newest.capturedAt > asOf) {
				const balanceCents = estimatedBalance(newest, now);
				await recordBalanceWithin(tx, userId, existing, { type, balanceCents, repayment });
			}
		}
		// Other terms with the balance left as it was correct what is worked out from it.
		const standing = changed ? await newestBalance(tx, userId, accountId) : null;
		if (restart !== null) {
			await recordBalanceWithin(tx, userId, existing, {
				type,
				balanceCents: restart,
				repayment
			});
		} else if (standing?.loan && !repayment) {
			await stopLoanWithin(tx, userId, accountId, now);
		} else if (standing && !sameRepayment(standing.repayment, repayment)) {
			await tx.netWorthSnapshot.updateMany({
				where: { id: standing.id, userId, accountId },
				data: repaymentColumns(repayment)
			});
		}

		// After the balance, which the positions of an account that is an investment again would refuse.
		await tx.netWorthAccount.updateMany({
			where: { id: accountId, userId },
			data: { name, nameKey: computeNameKey(name), type }
		});

		// A type change to a non-linkable type (real_estate/other) invalidates the "transactional
		// types only" restriction from the linking UI: unlink every technical Account pointing here
		// (manual bucket AND CSV import buckets alike), not just the manual one — otherwise a
		// CSV-linked bucket would keep showing a house/other as its net worth account.
		if (type !== existing.type && !isLinkableNetWorthAccountType(type)) {
			await tx.account.updateMany({
				where: { userId, netWorthAccountId: accountId },
				data: { netWorthAccountId: null }
			});
		}
	});
}

/**
 * A balance stated by the member for a day, for the page and the API (#1731): what was said last
 * for a day stands for it, and the same thing said twice is one point.
 *
 * It is compared with what THAT DAY says, never with the current balance. Filling in January with
 * the amount the account still has is a point of the curve; and « still 1 500 » today has to be
 * stored too, or a balance filled in for yesterday afterwards would become the headline. A type
 * alone (savings -> debt) flips the sign of the same balance, so it counts as another thing said.
 *
 * `NetWorthAccount.balanceCents` is a VERDICT ON THE PRESENT, not a copy of whatever the form last
 * said, so it is derived from the newest snapshot rather than written from the input (CLAUDE.md: a
 * verdict recomputed cannot disagree with its data; one frozen in a column can). It had been written
 * from the input, and a BACKDATED edit therefore pushed a past balance into "now" while leaving the
 * newer snapshot in place: the headline read 9 200 € above a curve reading 8 500 €, sloping DOWN
 * after an increase. That is not an edge case: `docs/using/net-worth.md` recommends filling in past
 * balances as the way to get a curve on day one, so it is the documented onboarding path.
 */
export async function recordBalanceWithin(
	tx: Tx,
	userId: string,
	account: Denomination & { id: string },
	{
		type,
		balanceCents,
		asOf,
		repayment,
		fromPositions = false
	}: Omit<CheckedNetWorthAccount, 'name'> & {
		/** How it is repaid from this balance on (#191). Absent: what held around that day goes on. */
		repayment?: Repayment | null;
		/** Said by `changePositions` alone: any other balance of today is refused beside positions. */
		fromPositions?: boolean;
	}
): Promise<void> {
	const held = fromPositions ? null : await positionsStateBalance(tx, userId, account.id, asOf);
	if (held) {
		const date = held.newest && formatShortDate(isoDay(held.newest), getLocale());
		throw error(409, date ? m.positions_error_past({ date }) : m.positions_error_balance());
	}
	const at = asOf ?? new Date();
	const day = utcDay(at);
	// Positions give the present balance, so one dated later, from a backup or a wrong clock, gives way.
	const until = fromPositions ? {} : { lt: new Date(day.getTime() + 86_400_000) };
	const known = await tx.netWorthSnapshot.findFirst({
		where: {
			userId,
			accountId: account.id,
			capturedAt: { gte: day, ...until }
		},
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { type: true, balanceCents: true, capturedAt: true, ...LOAN_COLUMNS }
	});
	// Midday for a past day, or the last thing already known of it: on a tie the newest row wins.
	const capturedAt = known && known.capturedAt > at ? known.capturedAt : at;
	const terms =
		repayment === undefined
			? await repaymentAround(tx, userId, account.id, type, capturedAt)
			: repayment;
	if (
		known?.balanceCents !== balanceCents ||
		known.type !== type ||
		!sameRepayment(repaymentOf(known), terms)
	) {
		await tx.netWorthSnapshot.create({
			// The account's own pair, for the reason on `recordSyncedBalance` below: a snapshot that
			// disagreed with its account would make the curve and the headline mean different things
			// by the same integer.
			data: {
				currency: account.currency,
				exponent: account.exponent,
				userId,
				accountId: account.id,
				type,
				balanceCents,
				capturedAt,
				...repaymentColumns(terms)
			}
		});
	}
	await syncBalanceToNewestSnapshot(tx, userId, account.id, balanceCents);
}

/**
 * Soft delete: preserves past snapshots so the timeline keeps its historical shape. Also
 * unlinks every technical Account pointing here (manual + CSV import buckets) rather than
 * leaving a dangling link — a later account recreated with the same name must not inherit
 * a stale connection, and the transaction detail view must fall back to the raw account
 * name/source instead of continuing to show a deleted net worth account's name.
 */
export async function deleteNetWorthAccount(userId: string, accountId: string): Promise<void> {
	if (!normalizeId(accountId)) {
		logReferenceRefused(userId, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}

	await prisma.$transaction(async (tx) => {
		await lockMember(tx, userId);
		await deleteNetWorthAccountWithin(tx, userId, accountId);
	});
}

/** The same in a caller's transaction, which holds the member's lock (#1804). */
export async function deleteNetWorthAccountWithin(
	tx: TransactionClient,
	userId: string,
	accountId: string
): Promise<void> {
	const account = await tx.netWorthAccount.findFirst({
		where: { id: accountId, userId, deletedAt: null },
		select: { type: true, balanceCents: true, currency: true, exponent: true }
	});
	const result = await tx.netWorthAccount.updateMany({
		where: { id: accountId, userId, deletedAt: null },
		data: { deletedAt: new Date(), cashCents: null }
	});
	if (!account || result.count === 0) {
		logReferenceRefused(userId, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}

	await tx.investmentPosition.deleteMany({ where: { userId, accountId } });

	// A goal keeps the last amount it followed. Only a page that shows goals stores it, and a script
	// that changed the balance opened none (#1804). A debt was not followed: `followedAmount` reads
	// what came before it (#1836).
	const { type, balanceCents: currentAmountCents, ...unit } = account;
	if (isSavingsGoalLinkableAccountType(type as NetWorthAccountType)) {
		await tx.savingsGoal.updateMany({
			where: { userId, netWorthAccountId: accountId, deletedAt: null, ...unit },
			data: { currentAmountCents }
		});
	}

	await tx.account.updateMany({
		where: { userId, netWorthAccountId: accountId },
		data: { netWorthAccountId: null }
	});
}

export interface LinkableNetWorthAccountOption {
	id: string;
	name: string;
}

/**
 * Active, linkable-type NetWorthAccounts — the single source for every "destination account"
 * Combobox that lets a bucket link to a NetWorthAccount (the CSV import selector on /import
 * and the bank-sync explicit-link UI on /imports/bank-connections). Never re-derive this
 * filter/map at a call site.
 */
export async function readLinkableNetWorthAccounts(
	userId: string
): Promise<LinkableNetWorthAccountOption[]> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: { userId, deletedAt: null },
		orderBy: { createdAt: 'asc' },
		select: { id: true, name: true, type: true }
	});
	return accounts
		.filter((account) => isLinkableNetWorthAccountType(account.type as NetWorthAccountType))
		.map((account) => ({ id: account.id, name: account.name }));
}

/** Net worth account currently linked to the implicit manual-entry bucket, if any. */
export async function getManualAccountNetWorthLink(userId: string): Promise<string | null> {
	const account = await findManualAccount(userId);
	return account?.netWorthAccountId ?? null;
}

/**
 * Links (or clears, when `netWorthAccountId` is null) the manual-entry bucket to a net worth
 * account. Creates the bucket on demand (ensureManualAccount) so this works even before the
 * user has ever entered a manual transaction. Scoped by id AND userId, defense in depth on top
 * of ensureManualAccount already being userId-scoped. When linking, also revalidates the target
 * itself (owned, not soft-deleted) rather than trusting the caller's prior check — this function
 * is the last line of defense before the write, and a future/forgotten caller must not be able
 * to bypass that guarantee.
 */
export async function setManualAccountNetWorthLink(
	userId: string,
	netWorthAccountId: string | null
): Promise<void> {
	if (netWorthAccountId !== null) {
		const target = await prisma.netWorthAccount.findFirst({
			where: { id: netWorthAccountId, userId, deletedAt: null },
			select: { id: true }
		});
		if (!target) {
			logReferenceRefused(userId, 'net_worth_account');
			throw error(404, m.net_worth_error_not_found());
		}
	}

	const account = await ensureManualAccount(userId);
	await prisma.account.updateMany({
		where: { id: account.id, userId },
		data: { netWorthAccountId }
	});
}

/**
 * Explicitly links (or unlinks, when `netWorthAccountId` is null) a bank-sync technical
 * Account bucket to a NetWorthAccount — the bank-sync analogue of
 * setManualAccountNetWorthLink, but targets one specific bucket (by id) rather than the
 * implicit manual one, and is restricted to bank-sync buckets (`Account.bankConnectionId`
 * set): CSV/manual buckets keep going through resolveImportBucketAccount's create-time link,
 * this function is never their path.
 *
 * THE RULE IT ENFORCES NO LONGER LIVES HERE, and that is #501's fix rather than a loosening.
 * "No two synchronized buckets on one NetWorthAccount" (D4) is now `writeNetWorthLink` in
 * `./link.ts`, with the conflict read and the write in one transaction as they always were. It
 * moved because this was its ONLY enforcement site while the column had another writer,
 * `accounts/service.ts`'s `linkNetWorthAccount`, reached from /settings: both writes succeeded, so
 * whether D4 held depended on which screen the write came from. This function is now the door
 * rather than the rule, and it keeps exactly two things of its own - the bucket must be a bank-sync
 * one, and a refusal is reported as the HTTP error /imports/bank-connections renders.
 */
export async function linkBankAccountToNetWorth(
	userId: string,
	accountId: string,
	netWorthAccountId: string | null
): Promise<void> {
	const refusal = await writeNetWorthLink({
		userId,
		accountId,
		netWorthAccountId,
		bucket: 'bank-sync'
	});
	if (refusal === 'already-synced') throw error(409, m.net_worth_error_already_synced());
	if (refusal === 'holds-positions') throw error(409, m.positions_error_link());
	// authz-exempt: logged at the lookup in net-worth/link.ts, which knows account from net_worth_account (L4a design point 4)
	if (refusal) throw error(404, m.net_worth_error_not_found());
}

/**
 * Write-on-change balance snapshot from a successful bank sync — the bank-sync analogue of
 * updateNetWorthAccount's "write a snapshot only if the persisted value actually changed"
 * rule (D5), but the balance comes directly from the provider, never derived/calculated from
 * the app's own transaction history (that idea was explored and explicitly dropped for
 * manual/CSV accounts — see CLAUDE.md's net-worth entries; this is a different source, not a
 * resurrection of it).
 *
 * Called by the sync service once per synced bucket whose netWorthAccountId is set, AFTER a
 * successful transaction sync. A missing/stale/soft-deleted target is a silent no-op, never
 * a thrown error: this runs inside a background sync and must never fail the sync it rides
 * along with (same posture as a balance-fetch error, handled one level up by the caller).
 * Sign handling: `balanceCents` is persisted exactly as the connector reports it — the LOAN
 * sign convention is unconfirmed pending sandbox validation (flagged, not an oversight).
 */
export async function recordSyncedBalance(
	userId: string,
	netWorthAccountId: string,
	balanceCents: number,
	capturedAt: Date,
	/** The bank account's pair, the unit `balanceCents` is in. */
	denomination: Denomination
): Promise<void> {
	await prisma.$transaction(async (tx) => {
		// First, as every other writer of a balance: the same order everywhere leaves no deadlock.
		await lockMember(tx, userId);
		const existing = await tx.netWorthAccount.findFirst({
			where: { id: netWorthAccountId, userId, deletedAt: null },
			select: { id: true, type: true, balanceCents: true, currency: true, exponent: true }
		});
		if (!existing) return;
		// An account linked before it held positions, whose bank comes back: its positions state it.
		if (await holdsPositions(tx, userId, existing.id)) return;
		// #313: a balance in another currency than the account's is never written into it. It
		// would be stamped with the account's currency below and added to every EUR total as if
		// it were euros. Same silent no-op as a missing target: this rides a background sync.
		// The pair (#1451): the same code at another exponent would be scaled by the wrong power of ten.
		if (existing.currency !== denomination.currency) return;
		// #1500: one currency at another exponent (an account stored before #1451) is the same unit,
		// converted exactly or not written.
		const scaled = rescaleMinorUnits(balanceCents, denomination.exponent, existing.exponent);
		if (scaled === null) return;
		// The same amount still has to end a loan's terms: the bank states the balance from here on.
		const current = await newestBalance(tx, userId, existing.id);
		if (existing.balanceCents === scaled && !current?.loan) return;

		await tx.netWorthSnapshot.create({
			data: {
				// The ACCOUNT's pair, never the application default. A snapshot is a fact about the
				// past and an account is a verdict on the present, so the two carry the pair
				// separately; but a snapshot that disagreed with the account it was taken from would
				// make the timeline and the headline mean different things by the same integer.
				currency: existing.currency,
				exponent: existing.exponent,
				userId,
				accountId: existing.id,
				type: existing.type,
				balanceCents: scaled,
				capturedAt,
				// A loan ends here, since the bank states the balance; a plan is about that very balance.
				...repaymentColumns(
					current?.repayment && !current.loan && current.type === existing.type
						? current.repayment
						: null
				)
			}
		});
		// Through the SAME derivation the manual edit uses, not a direct write. An invariant enforced
		// in "the" write path is only enforced if every path is that one (CLAUDE.md), and this was the
		// other path. A sync does not stamp the clock here: `capturedAt` is the caller's `currentTime`,
		// taken ONCE at the start of `syncBankConnection` and passed in only after the transactions have
		// been fetched and persisted. So a manual save landing while a sync is in flight is genuinely
		// newer than the snapshot that sync is about to write, and writing straight to the column would
		// put the superseded figure in the headline while the curve, built from the snapshots, kept the
		// user's.
		await syncBalanceToNewestSnapshot(tx, userId, existing.id, scaled);
	});
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Points `NetWorthAccount.balanceCents` at the account's NEWEST snapshot.
 *
 * The column is a VERDICT ON THE PRESENT, not a copy of whatever the last writer happened to hold
 * (CLAUDE.md: a verdict recomputed cannot disagree with its data; one frozen in a column can). It
 * is what `/net-worth`'s headline sums, while the curve is built from the snapshots — so any writer
 * that sets the column directly can put the two figures out of step, and both writers did.
 *
 * `capturedAt` first, then `id`. Two snapshots can carry the SAME captured instant: `parseAsOfDate`
 * pins a given YYYY-MM-DD to 12:00:00Z, so correcting a backdated balance to the same day writes a
 * second row at the same moment. The tie-break has to exist and, more importantly, has to be THE
 * SAME ONE the curve uses (see `readNetWorthSeries`'s `orderBy`), or the two figures can disagree
 * on a tie while both being defensible. `NetWorthSnapshot` has no `createdAt`; `id` is a `cuid()`,
 * whose prefix is the creation timestamp, so descending id is both stable and chronologically right.
 *
 * `fallbackCents` is unreachable through either caller — both write a snapshot immediately before
 * calling this, and `createNetWorthAccount` writes the first one — and exists so a row that somehow
 * has no snapshot ends up with the value just supplied rather than silently keeping the old one.
 */
async function syncBalanceToNewestSnapshot(
	tx: Tx,
	userId: string,
	accountId: string,
	fallbackCents: number
): Promise<void> {
	const newest = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { balanceCents: true }
	});
	await tx.netWorthAccount.updateMany({
		where: { id: accountId, userId },
		data: { balanceCents: newest?.balanceCents ?? fallbackCents }
	});
}

/**
 * Uniqueness of (userId, name) enforced here against ACTIVE accounts only (see
 * schema.prisma).
 *
 * Compares on `nameKey`, not on `name`: a raw SQL equality on user text is answered by the
 * column's collation, so the same two names would be a conflict on one database engine and
 * not on another. The key is computed by the app, so the answer is the same everywhere.
 */
export async function isNetWorthNameTaken(
	tx: Tx,
	userId: string,
	name: string,
	excludeAccountId: string | null
): Promise<boolean> {
	const conflict = await tx.netWorthAccount.findFirst({
		where: {
			userId,
			nameKey: computeNameKey(name),
			deletedAt: null,
			...(excludeAccountId ? { id: { not: excludeAccountId } } : {})
		},
		select: { id: true }
	});
	return conflict !== null;
}

async function assertNameAvailable(...asked: Parameters<typeof isNetWorthNameTaken>) {
	if (await isNetWorthNameTaken(...asked)) throw error(400, m.net_worth_error_duplicate_name());
}

export interface CheckedNetWorthAccount {
	name: string;
	type: NetWorthAccountType;
	balanceCents: number;
	/** The past day the balance is for. Absent: now. */
	asOf?: Date;
}

/** The rules of an account's fields, or the first one refused: each caller says it its own way. */
export function checkNetWorthAccount(
	input: Pick<SaveNetWorthAccountInput, 'name' | 'type' | 'balance' | 'asOfDate'>,
	denomination: Denomination,
	allowThousandsSeparator = true
): CheckedNetWorthAccount | { refused: 'name' | 'type' | 'balance' | 'date' } {
	const name = input.name.trim();
	if (!name || name.length > MAX_NAME_LENGTH) return { refused: 'name' };
	if (!isNetWorthAccountType(input.type)) return { refused: 'type' };

	const balanceCents = parseNetWorthBalanceCents(
		input.balance,
		denomination,
		allowThousandsSeparator
	);
	if (balanceCents === null) return { refused: 'balance' };

	const asOf = parseAsOfDate(input.asOfDate);
	if (asOf === null) return { refused: 'date' };

	return { name, type: input.type, balanceCents, asOf };
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** The end of the day the form was shown. Not a day, or one to come: now is used instead. */
function dayShown(raw: string | undefined): Date | null {
	if (!raw || !isStorableIsoDate(raw) || raw > isoDay(new Date())) return null;
	return new Date(`${raw}T23:59:59.999Z`);
}

const LOAN_REFUSED: Record<LoanRefusal, () => string> = {
	payment: m.loan_error_payment,
	end: m.loan_error_end,
	rate: m.loan_error_rate_format,
	next: m.loan_error_next,
	never: m.loan_error_rate
};

function checkedLoan(...asked: Parameters<typeof readLoanEntry>) {
	const read = readLoanEntry(...asked);
	if ('refused' in read) throw error(400, LOAN_REFUSED[read.refused]());
	return read;
}

const PLAN_REFUSED: Record<PlanRefusal, () => string> = {
	payment: m.plan_error_amount,
	end: m.plan_error_end,
	rate: m.loan_error_rate_format,
	never: m.plan_error_never
};

function checkedPlan(...asked: Parameters<typeof readPlanEntry>) {
	const read = readPlanEntry(...asked);
	if ('refused' in read) throw error(400, PLAN_REFUSED[read.refused]());
	return read.plan;
}

/** What a plan made now has to repay, with `balanceCents` as the balance of the day. */
async function owedToday(
	tx: Tx,
	userId: string,
	accountId: string,
	type: NetWorthAccountType,
	balanceCents: number,
	now: Date
): Promise<Owed> {
	const day = isoDay(now);
	const last = { owedCents: owedCents(type, balanceCents), day };
	if (type === 'debt') return last;
	const opens = new Date(`${lowPointOpens(day)}T00:00:00Z`);
	const own = { userId, accountId, type };
	const newestFirst = [{ capturedAt: 'desc' as const }, { id: 'desc' as const }];
	const select = { balanceCents: true, capturedAt: true };
	const before = { ...own, capturedAt: { lt: opens } };
	const [standing, rows, bank] = await Promise.all([
		tx.netWorthSnapshot.findFirst({ where: before, orderBy: newestFirst, select }),
		tx.netWorthSnapshot.findMany({
			where: { ...own, capturedAt: { gte: opens } },
			orderBy: newestFirst,
			select
		}),
		tx.account.findFirst({
			where: { userId, netWorthAccountId: accountId, bankConnectionId: { not: null } },
			select: { id: true }
		})
	]);
	const points = [...rows, ...(standing ? [standing] : [])].reverse().map((row) => ({
		owedCents: owedCents(type, row.balanceCents),
		day: isoDay(row.capturedAt)
	}));
	return lowPoint([...points, last], day, bank !== null);
}

/** A bank connection states the balance of this debt, so nothing is worked out beside it. */
async function refuseSyncedLoan(tx: Tx, userId: string, accountId: string, entry: LoanEntry) {
	if (entry.payment.trim() === '') return;
	const synced = await tx.account.findFirst({
		where: { userId, netWorthAccountId: accountId, bankConnectionId: { not: null } },
		select: { id: true }
	});
	if (synced) throw error(400, m.loan_error_synced());
}

const REFUSED = {
	name: m.net_worth_error_invalid_name,
	type: m.net_worth_error_invalid_type,
	balance: m.net_worth_error_invalid_balance,
	date: m.net_worth_error_invalid_date
};

function validateInput(
	input: SaveNetWorthAccountInput,
	denomination: Denomination
): CheckedNetWorthAccount {
	const checked = checkNetWorthAccount(input, denomination);
	if ('refused' in checked) throw error(400, REFUSED[checked.refused]());
	return checked;
}

/**
 * Backdating support: an empty/absent value means "now" (undefined here, defaulted by the
 * caller). A malformed or future date is rejected (`null`) rather than silently clamped —
 * a future-dated snapshot would sort ahead of "now" on the curve and misrepresent it as
 * already-known history. Compared as plain YYYY-MM-DD strings (not parsed Dates) to sidestep
 * timezone edge cases entirely: "today" always compares consistently regardless of the
 * server's local offset.
 *
 * TODAY IS NOW, not noon, and that is #441. A PAST date has no instant of its own, so it is pinned
 * to midday and any position inside the day would do. Today does: every other writer in this module
 * stamps the real clock, so pinning an explicit "as of today" to `T12:00:00.000Z` made the winner
 * of two same-day writes depend on which side of noon the other one landed. Measured, with the same
 * two user actions in the same order and only the clock moved:
 *
 *   explicit today (9 200), then a real-clock write at 09:00Z (8 500)  ->  9 200, the later one lost
 *   explicit today (9 200), then a real-clock write at 14:00Z (8 500)  ->  8 500, correct
 *
 * Returning `undefined` rather than `new Date()` reuses the path that already exists: `undefined`
 * is what "no date given" returns, `validateInput` already resolves it with `?? new Date()`, and
 * "as of today" and "no date" describe the same thing anyway.
 *
 * NOT solved by moving the sentinel to the end of the day, which is the obvious-looking answer.
 * That fixes the symptom and inverts the freshness ordering: a bank sync at 14:00 carrying data the
 * user does not have would lose to a figure typed by hand at 09:00.
 *
 * NOT solved by ordering same-day snapshots by insertion either. Day truncation differs across the
 * three supported engines so it would have to be folded in JS, which turns the sync path's
 * `findFirst` into "read every snapshot for this account and pick"; it silently changes which
 * snapshot is current for any account already holding two on one day; and it puts the
 * headline-versus-curve invariant back at risk, since the curve draws one point per instant.
 */
export function parseAsOfDate(raw: string | undefined): Date | null | undefined {
	if (!raw) return undefined;
	// Through `isStorableIsoDate`, the one reading every date writer shares (#758). It used to
	// test the digit shape alone, so year 0000 reached PostgreSQL (`22008`, a 500) and 0001 to
	// 0099 were stored for MariaDB to read back in the wrong century.
	if (!isStorableIsoDate(raw)) return null;

	const todayIso = new Date().toISOString().slice(0, 10);
	if (raw > todayIso) return null;
	if (raw === todayIso) return undefined;

	return new Date(`${raw}T12:00:00.000Z`);
}

function toRecord(
	account: {
		id: string;
		name: string;
		type: string;
		balanceCents: number;
		cashCents: number | null;
		currency: string;
		exponent: number;
		createdAt: Date;
		updatedAt: Date;
		accounts?: (NameableAccount & {
			id: string;
			bankConnectionId: string | null;
			syncedBalanceDate: Date | null;
		})[];
	},
	history: readonly RepayableBalance[],
	now: Date
): NetWorthAccountRecord {
	const accounts = account.accounts ?? [];
	const type = account.type as NetWorthAccountType;
	const newest = history.at(-1);
	const debt = type === 'debt' ? newest : undefined;
	const synced = accounts.some((linked) => linked.bankConnectionId !== null);
	// A balance from when the account was of another type says nothing of what it owes.
	const points: PlanPoint[] = history
		.filter((row) => row.type === type)
		.map(({ balanceCents, capturedAt, repayment }) => ({
			owedCents: owedCents(type, balanceCents),
			day: isoDay(capturedAt),
			repayment
		}));
	const seenOn = accounts
		.flatMap(({ bankConnectionId, syncedBalanceDate }) =>
			bankConnectionId && syncedBalanceDate ? [isoDay(syncedBalanceDate)] : []
		)
		.at(0);
	const balanceCents = debt?.loan ? estimatedBalance(debt, now) : account.balanceCents;
	const today = isoDay(now);
	const owed = owedCents(type, balanceCents);
	const lowCents =
		type === 'checking'
			? lowPoint([...points, { owedCents: 0, day: today }], today, synced).owedCents
			: null;
	return {
		id: account.id,
		name: account.name,
		type,
		balanceCents,
		debt: debt
			? { balanceCents: debt.balanceCents, since: isoDay(debt.capturedAt), terms: debt.loan }
			: null,
		plan: canHoldPlan(type) ? trackedPlan(points, type, { synced, seenOn: seenOn ?? null }) : null,
		owedCents: canHoldPlan(type) ? Math.max(owed, lowCents ?? owed) : null,
		lowCents,
		currency: account.currency,
		exponent: account.exponent,
		createdAt: account.createdAt.toISOString(),
		updatedAt: account.updatedAt.toISOString(),
		connected: accounts.length > 0,
		synced,
		hasPositions: type === 'investment' && account.cashCents !== null,
		statementAccounts: accountsForList(accounts).map((linked) => ({
			id: linked.id,
			displayName: displayAccountName(linked)
		}))
	};
}

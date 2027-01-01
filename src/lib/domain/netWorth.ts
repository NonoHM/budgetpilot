export const NET_WORTH_ACCOUNT_TYPES = [
	'checking',
	'savings',
	'investment',
	'real_estate',
	'other',
	'debt'
] as const;
export type NetWorthAccountType = (typeof NET_WORTH_ACCOUNT_TYPES)[number];

export function isNetWorthAccountType(value: string): value is NetWorthAccountType {
	return (NET_WORTH_ACCOUNT_TYPES as readonly string[]).includes(value);
}

/**
 * Types that can plausibly hold real transactions and therefore be linked to a technical
 * `Account` bucket (manual entry or CSV import) via `Account.netWorthAccountId`. Excludes
 * `real_estate` and `other`, which stay purely declarative — linking a house to an import
 * bucket has no meaning.
 */
export const LINKABLE_NET_WORTH_ACCOUNT_TYPES = [
	'checking',
	'savings',
	'investment',
	'debt'
] as const;
export type LinkableNetWorthAccountType = (typeof LINKABLE_NET_WORTH_ACCOUNT_TYPES)[number];

export function isLinkableNetWorthAccountType(
	type: NetWorthAccountType
): type is LinkableNetWorthAccountType {
	return (LINKABLE_NET_WORTH_ACCOUNT_TYPES as readonly string[]).includes(type);
}

/**
 * Pre-selects a NetWorthAccountType for the bank-sync explicit-link form from the provider's
 * cash_account_type (Enable Banking's ISO 20022-derived CashAccountType — CACC/SVGS/CARD/
 * LOAN/CASH/OTHR, persisted verbatim on Account.providerCashAccountType). Deliberately never
 * authoritative: this only pre-fills the form the user confirms/overrides when explicitly
 * linking a bucket (see CLAUDE.md's "lien toujours explicite" convention) — the caller must
 * never use this to auto-link.
 *
 * CACC/SVGS map directly. LOAN maps to `debt` (sign convention assumed, not yet confirmed
 * against a real ASPSP loan account — treat as a form default only). CARD is ambiguous
 * between a debit card (checking) and a credit card (debt): `hasCreditLimit` breaks the tie
 * when the caller has it (from a live provider account fetch — not persisted on Account, so
 * pass `false`/unknown when only the stored `providerCashAccountType` is available, which
 * conservatively suggests `checking`). CASH/OTHR/unrecognized codes return no suggestion.
 */
export function suggestNetWorthAccountType(
	cashAccountType: string | null,
	hasCreditLimit: boolean
): LinkableNetWorthAccountType | null {
	switch (cashAccountType) {
		case 'CACC':
			return 'checking';
		case 'SVGS':
			return 'savings';
		case 'LOAN':
			return 'debt';
		case 'CARD':
			return hasCreditLimit ? 'debt' : 'checking';
		default:
			return null;
	}
}

import { maxMinorUnits, parseMoney, sameDenomination, type Denomination } from './money';

// In major units, scaled by the exponent (#1451), and ten times the bound of one transaction: a
// balance is what many of them add up to. A savings goal's target is held to it too.
export const MAX_NET_WORTH_BALANCE_MAJOR = 100_000_000_000;

/**
 * Unlike parseManualAmountCents (transaction amounts), 0 is a valid value here — a fresh,
 * empty account is a legitimate declared balance. Supports both European thousands-separator
 * conventions (see parseMoney's allowThousandsSeparator doc). The grammar itself lives in
 * domain/money.ts, which is the only place that knows an amount is scaled by a power of ten.
 */
export function parseNetWorthBalanceCents(
	value: string,
	denomination: Denomination,
	/** Off for the API (#1731): `1234.500` is a decimal number there, never 1,234,500. */
	allowThousandsSeparator = true
): number | null {
	return (
		parseMoney(value, {
			...denomination,
			allowThousandsSeparator,
			maxAbsMinorUnits: maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, denomination),
			requireSafeInteger: true
		})?.minorUnits ?? null
	);
}

export interface NetWorthAccountBalance {
	type: NetWorthAccountType;
	balanceCents: number;
	/** #313: every total below adds the totals pair only; others are left out, never 1:1. */
	currency: string;
	exponent: number;
}

/**
 * The accounts a total in `currency` may add (#313). Every total in this file goes through it, and
 * takes the denomination as a REQUIRED argument, so no caller can add two units by omission. The
 * PAIR is compared (#1451): the same code at another exponent is another unit.
 */
function inCurrency<T extends Denomination>(rows: readonly T[], currency: Denomination): T[] {
	return rows.filter((row) => sameDenomination(row, currency));
}

/** A debt reduces net worth; other account types increase it. */
export function signedNetWorthCents(type: NetWorthAccountType, balanceCents: number): number {
	return type === 'debt' ? -balanceCents : balanceCents;
}

export function computeNetWorthTotal(
	accounts: readonly NetWorthAccountBalance[],
	currency: Denomination
): number {
	return inCurrency(accounts, currency).reduce(
		(total, account) => total + signedNetWorthCents(account.type, account.balanceCents),
		0
	);
}

export const ASSET_NET_WORTH_ACCOUNT_TYPES = [
	'checking',
	'savings',
	'investment',
	'real_estate',
	'other'
] as const;
export type AssetNetWorthAccountType = (typeof ASSET_NET_WORTH_ACCOUNT_TYPES)[number];

export interface NetWorthAssetBreakdownEntry {
	type: AssetNetWorthAccountType;
	totalCents: number;
	pct: number;
}

/**
 * Sums each account's signed contribution to net worth (see signedNetWorthCents) PER TYPE —
 * shared between buildNetWorthAssetBreakdown() and computeNegativeBalanceTotal() so both always
 * agree on what a "type" is worth overall. Grouping matters: two checking accounts, +1200€ and
 * -300€, must be judged on their combined 900€ (an asset, shown in the donut), not have the
 * -300€ side counted separately as if it were its own negative line — that would double-count
 * the same 300€ once inside the donut's netted total and once again in the negative-balance line.
 */
function groupSignedTotalsByType(
	accounts: readonly NetWorthAccountBalance[],
	currency: Denomination
): Map<NetWorthAccountType, number> {
	const totalsByType = new Map<NetWorthAccountType, number>();
	for (const account of inCurrency(accounts, currency)) {
		const signed = signedNetWorthCents(account.type, account.balanceCents);
		totalsByType.set(account.type, (totalsByType.get(account.type) ?? 0) + signed);
	}
	return totalsByType;
}

/**
 * Assets grouped by type (checking/savings/investment), debt deliberately excluded — debt is
 * shown separately as it already reduces the net worth total rather than being "an asset slice".
 * Types with a zero or negative total are omitted (nothing to represent as a donut slice).
 *
 * The percentage base is the sum of the POSITIVE type totals only, never the raw sum across
 * all asset types: an overdrawn checking account (a negative balance is a valid, allowed value —
 * see parseNetWorthBalanceCents) must never zero out or skew the breakdown of genuinely positive
 * savings/investment balances just because it drags the raw sum below zero.
 */
export function buildNetWorthAssetBreakdown(
	accounts: readonly NetWorthAccountBalance[],
	currency: Denomination
): NetWorthAssetBreakdownEntry[] {
	const totalsByType = groupSignedTotalsByType(accounts, currency);

	const positiveTotal = ASSET_NET_WORTH_ACCOUNT_TYPES.map((type) => totalsByType.get(type) ?? 0)
		.filter((cents) => cents > 0)
		.reduce((sum, cents) => sum + cents, 0);
	if (positiveTotal <= 0) return [];

	return ASSET_NET_WORTH_ACCOUNT_TYPES.filter((type) => (totalsByType.get(type) ?? 0) > 0).map(
		(type) => {
			const totalCents = totalsByType.get(type) ?? 0;
			return { type, totalCents, pct: (totalCents / positiveTotal) * 100 };
		}
	);
}

/**
 * Every type whose overall balance is non-positive — every declared debt (always ≤ 0 once
 * signed), plus any non-debt type whose accounts net out at or below zero (an overdrawn checking
 * account, a brokerage type down -5000€ overall, etc.). A negative balance drags down net worth
 * exactly like a debt does regardless of the account's declared type, and
 * buildNetWorthAssetBreakdown() deliberately excludes non-positive type totals from the donut, so
 * this is the only other place that money can surface. Together, this total and the donut's
 * positive-type totals are exhaustive: they always sum to computeNetWorthTotal() (see the
 * regression test asserting this invariant) — because both are just a partition, by sign, of the
 * exact same per-type totals.
 */
export function computeNegativeBalanceTotal(
	accounts: readonly NetWorthAccountBalance[],
	currency: Denomination
): number {
	const totalsByType = groupSignedTotalsByType(accounts, currency);
	return [...totalsByType.values()]
		.filter((cents) => cents <= 0)
		.reduce((sum, cents) => sum + cents, 0);
}

/**
 * Guards against JS's negative-zero formatting quirk: `formatCents(-0)` renders "-0,00 €" (a
 * real Intl.NumberFormat behavior), which reads as if a negative balance existed but wasn't
 * counted. A zero total must display as a plain "0,00 €".
 */
export function negativeBalanceDisplayCents(negativeBalanceTotalCents: number): number {
	return negativeBalanceTotalCents === 0 ? 0 : negativeBalanceTotalCents;
}

export interface NetWorthSnapshotPoint {
	accountId: string;
	/**
	 * Frozen at capture time (see the NetWorthSnapshot.type doc comment in schema.prisma):
	 * this timeline must never re-derive a point's sign from the account's CURRENT type,
	 * or a later type change (e.g. savings -> debt) would retroactively flip the sign of
	 * every past point on the curve.
	 */
	type: NetWorthAccountType;
	balanceCents: number;
	/** #313: the curve adds snapshots in the totals pair only. */
	currency: string;
	exponent: number;
	capturedAt: Date;
}

/** How the curve reads a balance in the base at a point (#1453), and the day it ends on. */
export interface TimelineConversion {
	toBaseAt?: (row: NetWorthSnapshotPoint, at: Date) => number | null;
	until?: Date;
}

export interface NetWorthTimelinePoint {
	capturedAt: string;
	totalCents: number;
}

/**
 * One point per day, the day's last snapshot: a balance curve's unit is the day (#204), and two
 * snapshots on one day drew a vertical tail at the curve's end (#1295). Oldest first, in and out.
 */
export function lastOfEachDay<Point extends { capturedAt: string }>(
	points: readonly Point[]
): Point[] {
	const day = (point?: Point) => point?.capturedAt.slice(0, 10);
	return points.filter((point, i) => day(points[i + 1]) !== day(point));
}

/**
 * The curve, and the accounts it left out of at least one step for want of a rate (#1470), by id
 * with their currency: a closed account, or an open one with no rate on a past day. The page
 * counts those its headline did not already leave out, so its notice covers the whole card.
 */
export interface NetWorthTimeline {
	points: NetWorthTimelinePoint[];
	missed: ReadonlyMap<string, string>;
}

/**
 * Timeline of total net worth, one point per distinct snapshot timestamp (no monthly
 * grouping — manual entries are rare and deliberate, unlike bank-synced apps that
 * group by month to filter daily sync noise). At each timestamp, the total is still
 * aggregated PER ACCOUNT: the latest known snapshot of EACH account as of that instant
 * (or before), summed — never the latest snapshot across all rows, which would give a
 * wrong total as soon as accounts are updated at different times.
 * An account with no snapshot yet at a given timestamp is simply excluded from that
 * point's total. Every snapshot carries its own type, so a soft-deleted account's PAST
 * snapshots keep contributing their historically-correct sign to the points before it
 * was closed.
 *
 * `deletedAtByAccount` is what stops that carrying-forward from running past the closure,
 * and it is required rather than optional on purpose. Without it an account's last known
 * balance was carried forward at EVERY later timestamp, including the rightmost one — so a
 * closed account went on contributing to « today » forever and the curve's present point
 * overstated by whatever the user had removed. Measured on the real screen: headline
 * 2 400,00 € above a curve reading 10 900,00 €, same card, same render.
 *
 * A deletion is also a POINT, not only a cutoff. Soft-deleting writes no snapshot, so
 * without its own timestamp the change would not appear on the curve at all until the next
 * unrelated edit — the total would step down retroactively at whatever moment came next,
 * which is a different (and later) date than the one the user acted on.
 *
 * Deliberately NOT solved by writing a zero-balance closing snapshot: that would record a
 * balance the account never had, and it would be indistinguishable afterwards from an
 * account the user really did empty.
 */
export function buildNetWorthTimeline(
	allSnapshots: readonly NetWorthSnapshotPoint[],
	deletedAtByAccount: ReadonlyMap<string, Date>,
	currency: Denomination,
	options: TimelineConversion = {}
): NetWorthTimeline {
	// #1453: a balance in another currency counts at EACH POINT's rate, so a carried-forward balance
	// moves with the rate as the headline does. Without a converter, the base pair only (#313).
	const toBaseAt =
		options.toBaseAt ??
		((row: NetWorthSnapshotPoint) => (sameDenomination(row, currency) ? row.balanceCents : null));
	const until = options.until;
	// A capture with no rate that day adds no point of its own, but the snapshot stays: each point
	// below asks for its own rate, so it counts wherever one exists, `until` included (contradiction
	// pass on the code, F1).
	// An account missing from any step, its own capture's included, is a gap the notice names.
	const missed = new Map<string, string>();
	const miss = (row: NetWorthSnapshotPoint) => missed.set(row.accountId, row.currency);
	const counted: NetWorthSnapshotPoint[] = [];
	for (const snapshot of allSnapshots) {
		if (toBaseAt(snapshot, snapshot.capturedAt) !== null) counted.push(snapshot);
		else miss(snapshot);
	}

	const atUntil = until ? allSnapshots.some((s) => toBaseAt(s, until) !== null) : false;
	if (counted.length === 0 && !atUntil) return { points: [], missed };

	const deletionTimes = new Map<string, number>();
	for (const [accountId, deletedAt] of deletedAtByAccount) {
		deletionTimes.set(accountId, deletedAt.getTime());
	}

	const seriesKnown = new Set(counted.map((s) => s.accountId));
	const timestamps = [
		...new Set([
			...counted.map((s) => s.capturedAt.getTime()),
			// Only closures of accounts this series actually knows about: a deletion with no snapshot
			// behind it would add a point at which nothing changed.
			...[...deletionTimes.entries()]
				.filter(([accountId]) => seriesKnown.has(accountId))
				.map(([, time]) => time),
			// The headline's own day, so the curve ends on the figure above it (#1453).
			...(until ? [until.getTime()] : [])
		])
	].sort((a, b) => a - b);

	const inOrder = (a: NetWorthSnapshotPoint, b: NetWorthSnapshotPoint) =>
		a.capturedAt.getTime() - b.capturedAt.getTime();
	// Stable: of two snapshots at one instant, the last one given wins.
	const snapshots = [...allSnapshots].sort(inOrder);
	const closures = [...deletionTimes].sort(([, a], [, b]) => a - b);
	let nextSnapshot = 0;
	let nextClosure = 0;
	const lastKnown = new Map<string, NetWorthSnapshotPoint>();
	const closed = new Set<string>();
	// A balance in the base pair counts the same at every point, so its sum is only adjusted when it
	// changes. The others are asked for their rate at each point. Adding every account up again at
	// each point took 1.5 s for 500 accounts and 20,000 snapshots, on a route a script calls (#1799).
	let inBasePair = 0;
	const converted = new Map<string, NetWorthSnapshotPoint>();
	const forget = (accountId: string) => {
		const row = lastKnown.get(accountId);
		if (!row) return;
		if (!converted.delete(accountId)) {
			inBasePair -= signedNetWorthCents(row.type, row.balanceCents);
		}
		lastKnown.delete(accountId);
	};

	const points = timestamps.map((ts) => {
		for (; snapshots[nextSnapshot]?.capturedAt.getTime() <= ts; nextSnapshot += 1) {
			const row = snapshots[nextSnapshot];
			if (closed.has(row.accountId)) continue;
			forget(row.accountId);
			lastKnown.set(row.accountId, row);
			if (sameDenomination(row, currency)) {
				inBasePair += signedNetWorthCents(row.type, row.balanceCents);
			} else converted.set(row.accountId, row);
		}
		// `<=`, so the deletion's own point already shows the total WITHOUT the closed account —
		// that point exists to say what changed, and it would say nothing if it still counted it.
		for (; closures[nextClosure]?.[1] <= ts; nextClosure += 1) {
			forget(closures[nextClosure][0]);
			closed.add(closures[nextClosure][0]);
		}

		let totalCents = inBasePair;
		for (const row of converted.values()) {
			// No rate at this point: the account is out of this point only (no 1:1, #746).
			const inBase = toBaseAt(row, new Date(ts));
			if (inBase === null) miss(row);
			else totalCents += signedNetWorthCents(row.type, inBase);
		}
		return { capturedAt: new Date(ts).toISOString(), totalCents };
	});
	return { points, missed };
}

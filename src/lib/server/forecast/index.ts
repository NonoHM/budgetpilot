import {
	buildRealizedLedgerDays,
	detectionEndExclusive,
	feedsCashFlowProjection,
	isReliableConfirmedFlow,
	type CashFlowLedgerDay,
	type FlowCadence,
	type FlowConfidenceTier,
	type FlowDirection,
	type FlowOccurrenceStatus,
	type RecurringFlow
} from '$lib/domain/forecast';
import {
	computeMonthEndRange,
	FORECAST_LOOKBACK_MONTHS,
	forecastLookbackStart,
	projectKnownHistory,
	rangeLookbackStart,
	rangeNeedsOlderPast,
	type MonthEndRange
} from '$lib/domain/forecastRange';
import {
	getCurrentMonth,
	readDashboardDataForRange,
	type ReadDashboardRange
} from '$lib/server/budget/dashboard';
import { readNetWorthAccounts } from '$lib/server/net-worth/service';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { convertBalances } from '$lib/server/money/conversion';
import { anonymizeLabel } from '$lib/server/reports/monthly';
import { listScheduledTransactions, withMemberDeclaredFlows } from '$lib/server/scheduled/service';
import { balanceBehindSince } from './balanceBehind';
import { recurrenceOf } from './recurrence';

export { FORECAST_LOOKBACK_MONTHS };

/** /reports' forecast horizon — a fixed ~3 months, independent of the report's own period
 *  selector (same "independent of the period selector" rule as the dashboard's insights). */
export const FORECAST_REPORTS_HORIZON_DAYS = 90;

/** Rounded month count derived from FORECAST_REPORTS_HORIZON_DAYS, for display only —
 *  keeps the UI label in sync if the horizon ever changes. */
export const FORECAST_REPORTS_HORIZON_MONTHS = Math.round(FORECAST_REPORTS_HORIZON_DAYS / 30);

export interface CashFlowLedger {
	/** Realized days (oldest first) up to and including "today", followed by the projected days. */
	days: CashFlowLedgerDay[];
	/** Index within `days` of "today" — the explicit realized/projected boundary. Computed here
	 *  once rather than re-derived from dates by every caller/component (see the design-audit fix
	 *  this closes: a component-side guess at "today" is exactly the kind of drift this avoids). */
	todayIndex: number;
}

export interface CashFlowForecast {
	/** Every detected flow (confirmed AND tentative) — the tentative ones are shown as "à confirmer", never fed into the ledger. */
	flows: RecurringFlow[];
	ledger: CashFlowLedger;
	/** False when no checking NetWorthAccount exists — the ledger then starts at a relative 0 (net projected flow), never a fabricated balance. */
	hasBalanceAnchor: boolean;
	/** The "today" this forecast was computed against — carried alongside the flows so
	 *  `toDisplayCashFlowForecast` can re-derive `isStreamStale` per flow without a second
	 *  `new Date()` read (a second clock read is exactly the kind of drift this codebase avoids
	 *  elsewhere, see `detectionEndExclusive`'s own reasoning). */
	todayIso: string;
	/** The balance of the last day as a range (#1194), only when the horizon is that day. */
	monthEndRange?: MonthEndRange | null;
}

export async function loadCashFlowForecast(
	userId: string,
	horizonDays: number,
	{
		withMonthEndRange = false,
		readRange = readDashboardDataForRange
	}: {
		/** Reads a second year when it counts, to replay the past months: only where `horizonDays`
		 *  ends the month. */
		withMonthEndRange?: boolean;
		/** The page's shared read, where other blocks read the same months. */
		readRange?: ReadDashboardRange;
	} = {}
): Promise<CashFlowForecast> {
	const today = new Date();
	const todayIso = today.toISOString().slice(0, 10);
	const lookbackStart = forecastLookbackStart(todayIso);
	const readSince = (from: string, to: Date) =>
		readRange(userId, {
			from: new Date(`${from}T00:00:00.000Z`),
			to,
			budgetMonth: getCurrentMonth()
		});

	const [{ transactions }, startingBalance, schedules] = await Promise.all([
		// Exclusive upper bound pinned to `detectionEndExclusive`, not `today` (a Date carrying the
		// request's own time-of-day): every detector call site uses the same value, and a transaction
		// dated today is now counted regardless of what time today's request runs at.
		readSince(lookbackStart, detectionEndExclusive(todayIso)),
		resolveStartingBalance(userId),
		withMonthEndRange ? listScheduledTransactions(userId) : []
	]);

	const { flows: detected } = recurrenceOf(transactions);
	// The member's declarations join the detected flows (#189); a detected flow they replace stays in
	// the residual exclusion below, or its payments would count twice (pool plus declared projection).
	const flows = await withMemberDeclaredFlows(userId, detected, transactions, todayIso);
	const projected = projectKnownHistory({
		transactions,
		detected,
		flows,
		todayIso,
		horizonDays,
		startingBalanceCents: startingBalance.balanceCents
	});

	// Realized segment mirrors the projected horizon's length (same number of days looking back as
	// forward) — a simple, symmetric choice absent a distinct spec value. Uses every actual
	// transaction (recurring included), not the residual-only subset the projection's daily-average
	// math uses — the realized balance must reflect everything that really happened.
	// ASSUMED LIMITATION (closing audit, deliberate — do not "fix" without a product decision):
	// ALL of the user's transactions are subtracted from a checking-only anchor, so for a
	// multi-account user whose import buckets are linked to savings/investment NetWorthAccounts the
	// reconstructed history can diverge from the real checking history. Accepted as consistent with
	// /net-worth's declarative philosophy (minority case); Account.netWorthAccountId is deliberately
	// NOT used to filter transactions here.
	const realizedDays = buildRealizedLedgerDays(
		transactions,
		startingBalance.balanceCents,
		todayIso,
		horizonDays
	);
	// realizedDays' last day and projected[0] are the same "today" anchor (same date, same
	// balance, projectCashFlow's own day 0) — drop the duplicate before concatenating.
	const days = [...realizedDays.slice(0, -1), ...projected];
	const todayIndex = realizedDays.length - 1;

	return {
		flows,
		ledger: { days, todayIndex },
		hasBalanceAnchor: startingBalance.hasAnchor,
		todayIso,
		// Not where the card shows no figure at all, see `CashFlowForecastEmptyState`.
		monthEndRange:
			withMonthEndRange && flows.some((flow) => feedsCashFlowProjection(flow, todayIso))
				? await monthEndRange()
				: null
	};

	async function monthEndRange() {
		const year = {
			transactions,
			schedules,
			todayIso,
			projectedCents: projected.map((day) => day.balanceCents),
			balanceBehindSince: await balanceBehindSince(userId, startingBalance.anchorIds, todayIso)
		};
		if (!rangeNeedsOlderPast(year)) return computeMonthEndRange(year);
		const older = await readSince(
			rangeLookbackStart(todayIso),
			new Date(`${lookbackStart}T00:00:00.000Z`)
		);
		return computeMonthEndRange({
			...year,
			transactions: [...transactions, ...older.transactions]
		});
	}
}

/**
 * Anchors the ledger on the sum of the user's checking NetWorthAccounts (the only type that
 * plausibly represents "the money the forecast is about" — savings/investment/debt accounts
 * aren't day-to-day cash). Falls back to a relative 0 starting point (not a fabricated real
 * balance) when none exists — the app has no other opening-balance anchor to derive one from
 * (see the net-worth "derive balance from transactions" idea, explicitly dropped — CLAUDE.md).
 */
async function resolveStartingBalance(
	userId: string
): Promise<{ balanceCents: number; hasAnchor: boolean; anchorIds: string[] }> {
	const [accounts, currency] = await Promise.all([
		readNetWorthAccounts(userId),
		totalsCurrency(userId)
	]);
	// #313, #1453: the anchor is a sum, so it adds checking accounts in the base, each converted at
	// today's rate; one with no rate is left out. Counted where the forecast is shown, through
	// `countForeignForecastAnchors`, which calls the same `convertBalances`.
	const { rows: checkingAccounts } = await convertBalances(
		userId,
		accounts.filter((account) => account.type === 'checking'),
		currency,
		new Date()
	);
	if (checkingAccounts.length === 0) return { balanceCents: 0, hasAnchor: false, anchorIds: [] };

	return {
		balanceCents: checkingAccounts.reduce((sum, account) => sum + account.balanceCents, 0),
		hasAnchor: true,
		anchorIds: checkingAccounts.map((account) => account.id)
	};
}

// ─── Display view (anonymized) ──────────────────────────────────────────────
// Single place where a raw label ever gets anonymized before reaching a route's `load` return
// (and therefore the client) — mirrors getRecurringPayments' own anonymization boundary. Both
// the dashboard and /reports must go through this, never read CashFlowForecast.flows/ledger
// directly for display.

export interface CashFlowForecastFlowView {
	/** Stable per-flow identity for the client — the flow's most recent occurrence id, the same
	 *  anchor `RecurringStreamAction.anchorTransactionIds` and `resolveLastOccurrence` already use.
	 *
	 *  NOT `RecurringFlow.key`, and that distinction is the whole reason this field exists: `key` is
	 *  direction + normalized merchant + category, and `getSimilarAmountGroups` splits ONE such group
	 *  into one flow per amount band, so several flows legitimately share a key — along with `label`,
	 *  `category` and `direction`, which they all inherit from the same group. A route keying an
	 *  `#each` on any combination of those renders a duplicate key, which Svelte 5 throws on at
	 *  runtime IN PRODUCTION BUILDS and which tears down the hydrated tree: /reports went blank.
	 *  `occurrenceIds` are disjoint across flows by construction (the split partitions the group), so
	 *  this is unique without needing a positional index. */
	id: string;
	category: string;
	direction: FlowDirection;
	cadence: FlowCadence;
	status: FlowOccurrenceStatus;
	confidence: FlowConfidenceTier;
	label: string;
	averageAmountCents: number;
	lastDate: string;
	/** Whether THIS flow actually feeds the projection ledger's math right now — the server's own
	 *  `feedsCashFlowProjection` predicate, computed once here rather than re-implemented
	 *  client-side. A route's "included in the calculation" table must filter on this field, never
	 *  re-run `isReliableConfirmedFlow` alone: a reliable flow that has gone stale is excluded from
	 *  the ledger but would still pass that narrower check, which is exactly the divergence this
	 *  field exists to close (a client can't recompute staleness itself — this view intentionally
	 *  does not carry `medianIntervalDays`/`intervalCoefficientOfVariation`). */
	feedsProjection: boolean;
}

export interface CashFlowLedgerEventView {
	amountCents: number;
	label: string;
	cadence: FlowCadence;
}

export interface CashFlowLedgerDayView {
	date: string;
	balanceCents: number;
	events: CashFlowLedgerEventView[];
}

/**
 * Distinguishes the two reasons `flows.every(f => !f.feedsProjection)` can hold, so a route can
 * render the right empty-state copy instead of one sentence that only describes one of them:
 *  - 'none-detected': no flow ever reached reliable-confirmed (the pre-existing "not enough
 *    recurring flows yet" copy still applies).
 *  - 'all-stale': at least one flow IS reliable-confirmed, but every one of them has gone stale
 *    (`isStreamStale`) — the count condition is satisfied, staleness is the actual reason, and
 *    the pre-existing copy's remedy ("wait for more occurrences") cannot help.
 * `null` when a live reliable-confirmed flow exists (`feedsProjection` true on at least one
 * flow) — the empty state isn't rendered at all in that case, so callers only need to switch on
 * this value inside their `emptyState !== null` branch.
 * Computed here, from the exact same inputs `feedsProjection` uses per flow, so the two can never
 * drift apart the way the single collapsed boolean did.
 */
export type CashFlowForecastEmptyState = 'none-detected' | 'all-stale';

export interface CashFlowForecastView {
	hasBalanceAnchor: boolean;
	days: CashFlowLedgerDayView[];
	/** Index within `days` of "today" — see CashFlowLedger.todayIndex. */
	todayIndex: number;
	flows: CashFlowForecastFlowView[];
	/** See `CashFlowForecastEmptyState`. `null` when at least one flow currently feeds the
	 *  projection (`flows.some(f => f.feedsProjection)` is true). */
	emptyState: CashFlowForecastEmptyState | null;
	/** See `CashFlowForecast.monthEndRange`. */
	monthEndRange?: MonthEndRange | null;
}

export function toDisplayCashFlowForecast(forecast: CashFlowForecast): CashFlowForecastView {
	const flows = forecast.flows.map((flow) => ({
		// A declaration nothing has paid yet has no occurrence; its key is unique (#189).
		id: flow.occurrenceIds.at(-1) ?? flow.key,
		category: flow.category,
		direction: flow.direction,
		cadence: flow.cadence,
		status: flow.status,
		confidence: flow.confidence,
		label: anonymizeLabel(flow.label, flow.category),
		averageAmountCents: flow.averageAmountCents,
		lastDate: flow.lastDate,
		feedsProjection: feedsCashFlowProjection(flow, forecast.todayIso)
	}));

	const hasLiveConfirmedFlow = flows.some((flow) => flow.feedsProjection);
	const emptyState: CashFlowForecastEmptyState | null = hasLiveConfirmedFlow
		? null
		: forecast.flows.some(isReliableConfirmedFlow)
			? 'all-stale'
			: 'none-detected';

	return {
		hasBalanceAnchor: forecast.hasBalanceAnchor,
		todayIndex: forecast.ledger.todayIndex,
		days: forecast.ledger.days.map((day) => ({
			date: day.date,
			balanceCents: day.balanceCents,
			events: day.events.map((event) => ({
				amountCents: event.amountCents,
				label: anonymizeLabel(event.flowLabel, event.flowCategory),
				cadence: event.cadence
			}))
		})),
		flows,
		emptyState,
		monthEndRange: forecast.monthEndRange
	};
}

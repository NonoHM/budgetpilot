import type { TransactionKind } from './transaction';
import { rescaleMinorUnits } from './money';

/**
 * A transfer between two of a member's own accounts, as two stored rows linked to each other (#1189).
 *
 * `kind` is the row's DIRECTION, resolved by the caller through `resolveTransactionType`
 * (server/transactions/totals.ts), never read from the sign here: `server/import/persist.ts` stores
 * a magnitude and keeps the direction in `type`, so two imported legs are both positive. `date` is
 * the ISO day (`YYYY-MM-DD`), truncated by the caller, because the restore accepts a full instant.
 */
export interface PairLeg {
	id: string;
	accountId: string;
	date: string;
	amountCents: number;
	kind: TransactionKind;
	currency: string;
	exponent: number;
	transferPairId: string | null;
	splitCount: number;
}

export type PairRefusal =
	| 'same-transaction'
	| 'already-paired'
	| 'split'
	| 'same-account'
	| 'same-direction'
	| 'zero-amount'
	| 'unequal-amount';

/**
 * THE ONE VALIDITY RULE for a pair, consulted by every writer of the link: a single confirm,
 * « Pair all », and the restore. `null` means the two legs may be linked.
 */
export function pairRefusal(a: PairLeg, b: PairLeg): PairRefusal | null {
	if (a.id !== b.id && (a.transferPairId !== null || b.transferPairId !== null)) {
		return 'already-paired';
	}
	return linkRefusal(a, b);
}

/**
 * The part of `pairRefusal` that is about the two legs only, not about their link state. The
 * restore reads a file whose legs already name each other, so it asks this one.
 */
export function linkRefusal(a: PairLeg, b: PairLeg): PairRefusal | null {
	if (a.id === b.id) return 'same-transaction';
	if (a.splitCount > 0 || b.splitCount > 0) return 'split';
	if (a.accountId === b.accountId) return 'same-account';
	if (a.kind === b.kind) return 'same-direction';
	if (a.amountCents === 0 || b.amountCents === 0) return 'zero-amount';
	// #1455: two currencies are two amounts, what left and what arrived. Any non-zero pair is valid
	// once the member confirms it, because fees and bank spreads vary; only the PROPOSAL reads a rate.
	if (a.currency !== b.currency) return null;
	// #1500: one currency at two exponents (a bucket stored before #1451) is one unit: compare values.
	const scaledB = rescaleMinorUnits(Math.abs(b.amountCents), b.exponent, a.exponent);
	if (scaledB !== Math.abs(a.amountCents)) return 'unequal-amount';
	return null;
}

/**
 * The rate in force on an ISO day for a currency, as units per 1 EUR in the stored decimal text
 * (`rateOn`, domain/exchangeRate.ts), or null when there is none.
 */
export type RateLookup = (isoDay: string, currency: string) => string | null;

/**
 * How far a cross-currency incoming amount may sit from the outgoing one at the day's rate, in
 * percent, either way. Bank conversion markups run about 1 % to 4 % over the mid-market rate
 * (Financial Consumer Agency of Canada, read 2026-12-04); the rest covers the rate moving within
 * the day. The member still confirms every proposal.
 */
export const CROSS_CURRENCY_TOLERANCE_PERCENT = 5n;

const RATE_SCALE = 6;

/** A stored rate (at most six decimals, `parseRate`) as an integer scaled by 10^6. */
function scaledRate(rate: string): bigint {
	const [whole, fraction = ''] = rate.split('.');
	return BigInt(whole + fraction.padEnd(RATE_SCALE, '0'));
}

function outAndIn(a: PairLeg, b: PairLeg): [PairLeg, PairLeg] {
	return a.kind === 'expense' ? [a, b] : [b, a];
}

/**
 * Whether the incoming leg is within the tolerance of the outgoing one converted at the rate on
 * the OUTGOING day, in exact integers. No rate for either currency is no match, never 1:1.
 */
function matchesAtRate(a: PairLeg, b: PairLeg, rateFor: RateLookup): boolean {
	const [sent, received] = outAndIn(a, b);
	const sentRate = rateFor(sent.date, sent.currency);
	const receivedRate = rateFor(sent.date, received.currency);
	if (!sentRate || !receivedRate) return false;
	// received / 10^re ≈ sent / 10^se × receivedRate / sentRate, cross-multiplied.
	const actual =
		BigInt(Math.abs(received.amountCents)) * scaledRate(sentRate) * 10n ** BigInt(sent.exponent);
	const expected =
		BigInt(Math.abs(sent.amountCents)) *
		scaledRate(receivedRate) *
		10n ** BigInt(received.exponent);
	const gap = actual > expected ? actual - expected : expected - actual;
	return gap * 100n <= expected * CROSS_CURRENCY_TOLERANCE_PERCENT;
}

type Amount = Pick<PairLeg, 'amountCents' | 'exponent'>;
type Side = Amount & Pick<PairLeg, 'currency'>;

/**
 * A linked pair as [what left, what arrived], both as magnitudes, from the selected row and its
 * partner as `loadTransferPartner` returns it: the partner's amount signed by its direction.
 */
export function sentAndReceived(own: Side, partner: Side): [Side, Side] {
	const magnitude = (side: Side) => ({ ...side, amountCents: Math.abs(side.amountCents) });
	return partner.amountCents < 0
		? [magnitude(partner), magnitude(own)]
		: [magnitude(own), magnitude(partner)];
}

/** Units received per unit sent, for display only: never stored, never summed. */
export function impliedRate(sent: Amount, received: Amount): number {
	return (
		Math.abs(received.amountCents) /
		10 ** received.exponent /
		(Math.abs(sent.amountCents) / 10 ** sent.exponent)
	);
}

function isCandidate(a: PairLeg, b: PairLeg, windowDays: number, rateFor: RateLookup): boolean {
	if (linkRefusal(a, b) !== null) return false;
	if (Math.abs(dayNumber(a.date) - dayNumber(b.date)) > windowDays) return false;
	return a.currency === b.currency || matchesAtRate(a, b, rateFor);
}

export interface TransferProposals {
	/** Each pair as its two ids in sorted order, the pairs sorted. */
	proposed: [string, string][];
	/** Legs with a candidate that were not proposed, because a candidacy is not unique. */
	ambiguous: string[];
	/** Legs with no candidate at all. */
	none: string[];
}

/**
 * How many pairs one request may link (« Link all ») or unlink (« Undo », « Unlink »). The same
 * figure bounds both so a « Link all » press always produces an Undo the unlink action accepts.
 * 250 is `MAX_TRANSACTION_ID_FILTER`'s, the existing cap on ids in one request.
 */
export const MAX_PAIRS_PER_REQUEST = 250;

const DAY_MS = 86_400_000;

function dayNumber(isoDay: string): number {
	return Date.parse(`${isoDay}T00:00:00.000Z`) / DAY_MS;
}

function magnitude(leg: PairLeg): number {
	return Math.abs(leg.amountCents);
}

function indexKey(currency: string, exponent: number, kind: string, day: number): string {
	return `${currency}|${exponent}|${kind}|${day}`;
}

function isoDay(day: number): string {
	return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The first index of a magnitude-sorted list at or above `floor`. */
function lowerBound(list: readonly PairLeg[], floor: number): number {
	let [low, high] = [0, list.length];
	while (low < high) {
		const middle = (low + high) >> 1;
		if (magnitude(list[middle]) < floor) low = middle + 1;
		else high = middle;
	}
	return low;
}

/**
 * The magnitudes a partner of `leg` in `currency`/`exponent`, dated `day`, may have and still be
 * within the tolerance, or null without a rate. A superset by one unit each way: `matchesAtRate`
 * decides exactly. The rate is the OUTGOING day's, so it is the leg's own day when the leg is
 * outgoing and the partner's day otherwise.
 */
function partnerRange(
	leg: PairLeg,
	currency: string,
	exponent: number,
	day: number,
	rateFor: RateLookup
): [number, number] | null {
	const outgoing = leg.kind === 'expense';
	const sentDay = outgoing ? leg.date : isoDay(day);
	const legRate = rateFor(sentDay, leg.currency);
	const otherRate = rateFor(sentDay, currency);
	if (!legRate || !otherRate) return null;
	// Partner P and leg L in minor units: P / 10^pe × rate(L) ≈ L / 10^le × rate(P), at ±T %.
	const toward = BigInt(magnitude(leg)) * scaledRate(otherRate) * 10n ** BigInt(exponent) * 100n;
	const per = scaledRate(legRate) * 10n ** BigInt(leg.exponent);
	const tolerance = CROSS_CURRENCY_TOLERANCE_PERCENT;
	// An outgoing leg's partner is what arrived: 100 ± T percent of the converted amount. An
	// incoming leg's partner is what left: the converted amount over 100 ± T percent.
	const [low, high] = outgoing
		? [
				(toward * (100n - tolerance)) / (100n * 100n * per),
				(toward * (100n + tolerance)) / (100n * 100n * per)
			]
		: [
				(toward * 100n) / ((100n + tolerance) * 100n * per),
				(toward * 100n) / ((100n - tolerance) * 100n * per)
			];
	return [Number(low) - 1, Number(high) + 1];
}

/**
 * Proposes (A, B) only when each is the other's SOLE candidate within `windowDays` days: where the
 * data exhibits two answers it proposes neither and says so (AGENTS.md, « Code style »). Legs
 * already paired or split are neither candidates nor entries. Nothing here writes; a proposal is
 * not an answer (#1205).
 */
export function proposeTransferPairs(
	legs: readonly PairLeg[],
	windowDays: number,
	rateFor: RateLookup = () => null
): TransferProposals {
	const open = legs.filter((leg) => leg.transferPairId === null && leg.splitCount === 0);
	// One index, by currency, exponent, direction and day, each list sorted by magnitude: a leg
	// reads only the opposite direction inside its window, and only between the magnitudes it may
	// pair with (security review 1455-code F1, pass 1455-fix-1 F1 and F3; ASVS V15.2.2). Still
	// quadratic: legs in range that `linkRefusal` refuses, mostly one account's own debits and
	// credits of one amount, as on main before #1455 (pass 1455-fix-2 F1, filed separately). A
	// zero amount pairs with nothing.
	const index = new Map<string, PairLeg[]>();
	const denominations = new Map<string, [string, number]>();
	for (const leg of open) {
		if (leg.amountCents === 0) continue;
		denominations.set(`${leg.currency}|${leg.exponent}`, [leg.currency, leg.exponent]);
		const key = indexKey(leg.currency, leg.exponent, leg.kind, dayNumber(leg.date));
		const list = index.get(key);
		if (list) list.push(leg);
		else index.set(key, [leg]);
	}
	for (const list of index.values()) list.sort((a, b) => magnitude(a) - magnitude(b));

	// Two candidates already make a leg ambiguous, and its partners read only whether its list has
	// exactly one, so each search stops at two.
	function search(leg: PairLeg, sameCurrency: boolean): string[] {
		const found: string[] = [];
		const day = dayNumber(leg.date);
		const opposite = leg.kind === 'expense' ? 'income' : 'expense';
		for (const [currency, exponent] of denominations.values()) {
			if ((currency === leg.currency) !== sameCurrency) continue;
			for (let other = day - windowDays; other <= day + windowDays; other += 1) {
				const list = index.get(indexKey(currency, exponent, opposite, other));
				if (!list) continue;
				const range = sameCurrency
					? [magnitude(leg), magnitude(leg)]
					: partnerRange(leg, currency, exponent, other, rateFor);
				if (!range) continue;
				for (let i = lowerBound(list, range[0]); i < list.length; i += 1) {
					if (magnitude(list[i]) > range[1]) break;
					if (!isCandidate(leg, list[i], windowDays, rateFor)) continue;
					found.push(list[i].id);
					if (found.length === 2) return found;
				}
			}
		}
		return found;
	}

	const candidates = new Map<string, string[]>();
	for (const leg of open) {
		const exact = search(leg, true);
		// An exact match in the leg's own currency outranks a match within a rate's tolerance, so a
		// foreign leg nearby never turns a same-currency pair, proposed before #1455, ambiguous.
		candidates.set(leg.id, exact.length > 0 ? exact : search(leg, false));
	}

	const proposed: [string, string][] = [];
	const ambiguous: string[] = [];
	const none: string[] = [];
	for (const leg of open) {
		const mine = candidates.get(leg.id) ?? [];
		if (mine.length === 0) {
			none.push(leg.id);
			continue;
		}
		const theirs = mine.length === 1 ? (candidates.get(mine[0]) ?? []) : [];
		if (theirs.length === 1 && theirs[0] === leg.id) {
			if (leg.id < mine[0]) proposed.push([leg.id, mine[0]]);
		} else {
			ambiguous.push(leg.id);
		}
	}

	return {
		proposed: proposed.sort(([a], [b]) => (a < b ? -1 : 1)),
		ambiguous: ambiguous.sort(),
		none: none.sort()
	};
}

import type { Denomination } from './money';

/**
 * The alerts shown inside the app (#1458). An alert is worked out from stored rows on each read and
 * is never stored itself, so a deleted row or a renewed connection takes its alert with it.
 *
 * `key` names ONE occurrence, and what the member has seen is stored against it: a state that gets
 * worse (near, then over) is another key, so it shows as new again.
 */
interface AlertBase {
	key: string;
}

export interface ConsentAlert extends AlertBase {
	kind: 'consent';
	state: ConsentState;
	bank: string | null;
	/** ISO `yyyy-mm-dd`, for `soon` only: a connection can end before its date (a refusal, a restore). */
	expiresOn: string | null;
}

export interface BalanceAlert extends AlertBase, Denomination {
	kind: 'balance';
	account: string;
	balanceCents: number;
}

export interface BudgetLimitAlert extends AlertBase, Denomination {
	kind: 'budget';
	status: 'near_limit' | 'over_budget';
	category: string;
	spentCents: number;
	limitCents: number;
}

export interface ChargeAlert extends AlertBase, Denomination {
	kind: 'charge';
	transactionId: string;
	label: string;
	date: string;
	/** In the transaction's own currency, as its row shows it. */
	amountCents: number;
}

export interface DigestAlert extends AlertBase {
	kind: 'digest';
	/** Monday and Sunday, ISO `yyyy-mm-dd`, both included. */
	from: string;
	to: string;
}

/** What an access token asked to delete and that still waits (#1804). No setting turns it off. */
export interface DeletionsAlert extends AlertBase {
	kind: 'deletions';
	token: string;
	count: number;
	/** The first day one of them can go, ISO `yyyy-mm-dd`. */
	from: string;
}

export type Alert =
	DeletionsAlert | ConsentAlert | BalanceAlert | BudgetLimitAlert | ChargeAlert | DigestAlert;

const DAY_MS = 86_400_000;
export const CONSENT_SOON_DAYS = 7;
/** Older charges are history the member has already lived with, such as a first import. */
export const CHARGE_WINDOW_DAYS = 30;
export const SUGGESTION_MONTHS = 3;

/** How far above its usual month a category goes before the dashboard lists it (#1739). */
export const UNUSUAL_PERCENTS = [20, 30, 50, 100] as const;
export type UnusualPercent = (typeof UNUSUAL_PERCENTS)[number];
export const DEFAULT_UNUSUAL_PERCENT = 30;
/** As stored: only a value of the list is ever written. */
export const storedUnusualPercent = (stored: number | null): UnusualPercent | null =>
	stored === null
		? null
		: (UNUSUAL_PERCENTS.find((offered) => offered === stored) ?? DEFAULT_UNUSUAL_PERCENT);
/** In the smallest unit of whatever currency the member's amounts are in: 20.00 euros. */
export const DEFAULT_UNUSUAL_FROM_CENTS = 2000;

export type ConsentState = 'soon' | 'ended';

/**
 * The date decides even while the stored status still says `active`: no sync may have run since.
 * `error` is the bank refusing the session (`syncBankConnection`), so it needs a renewal as well.
 */
export function consentState(
	connection: { status: string; consentExpiresAt: Date | null },
	now: Date
): ConsentState | null {
	if (connection.status !== 'active') return 'ended';
	if (!connection.consentExpiresAt) return null;
	const left = connection.consentExpiresAt.getTime() - now.getTime();
	if (left <= 0) return 'ended';
	return left <= CONSENT_SOON_DAYS * DAY_MS ? 'soon' : null;
}

/** The last whole week, Monday to Sunday in UTC, the basis every period in the app is read on. */
export function digestWeek(now: Date): { from: string; to: string } {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	const thisMonday = today - ((now.getUTCDay() + 6) % 7) * DAY_MS;
	const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
	return { from: iso(thisMonday - 7 * DAY_MS), to: iso(thisMonday - DAY_MS) };
}

/** Twice the median of each month's largest charge: rent does not raise it, one odd month either. */
export function suggestLargeCharge(monthlyLargest: number[], exponent: number): number | null {
	if (monthlyLargest.length === 0) return null;
	const sorted = [...monthlyLargest].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	const median =
		sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
	const ten = 10 ** (exponent + 1);
	return Math.ceil((2 * median) / ten) * ten;
}

export function suggestLowBalance(lowestCents: number | null, exponent: number): number | null {
	if (lowestCents === null) return null;
	const ten = 10 ** (exponent + 1);
	return Math.floor(Math.max(0, lowestCents) / ten) * ten;
}

/** What the bell shows: past nine the exact number helps nobody. */
export function badgeCount(count: number): string {
	return count > 9 ? '9+' : String(count);
}

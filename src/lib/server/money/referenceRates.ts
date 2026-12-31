import { prisma } from '$lib/server/db';
import { isUniqueConstraintViolation } from '$lib/server/database/upsert';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { logReferenceRatesFetch } from '$lib/server/logging/rates';
import { fetchWithRedirectGuard } from '$lib/server/net/redirectGuard';
import {
	ANCHOR_CURRENCY,
	EARLIEST_REFERENCE_RATE,
	planReferenceFetch,
	REFERENCE_RATE_MAX_AGE_DAYS,
	type DatedRate,
	type ReferenceFile
} from '$lib/domain/exchangeRate';
import { readEcbFile } from './ecbFile';

/**
 * THE ONE PATH TO THE ECB (#1452). Default on (owner ruling, 2026-12-03, #746): rates fill
 * themselves, the member only types one to override. Never mandatory: `BP_EXCHANGE_RATES=off`
 * stops every request, and an install where every currency in use is EUR makes none.
 *
 * - One fixed public host, https only, on the first request and on every redirect hop.
 * - Each request downloads a whole file holding every currency, so it says nothing about what a
 *   member holds; no member data, cookie or credential is ever sent.
 * - The body is bounded and read by the closed grammar in `ecbFile.ts`.
 */

const HOST = 'www.ecb.europa.eu';
const FILES: Record<ReferenceFile, string> = {
	daily: 'eurofxref-daily.xml',
	'90d': 'eurofxref-hist-90d.xml',
	hist: 'eurofxref-hist.xml'
};
const urlOf = (file: ReferenceFile) => `https://${HOST}/stats/eurofxref/${FILES[file]}`;

// The history file measured 8.2 MB on 2026-12-03 and grows by about 1 KB a working day.
const MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;

export type RefreshOutcome =
	| { outcome: 'off' | 'not_needed' | 'up_to_date' }
	| { outcome: 'stored'; file: ReferenceFile; stored: number; refused: number; skipped: number }
	| { outcome: 'failed'; file: ReferenceFile; reason: FetchFailure };

export type FetchFailure = 'network' | 'status' | 'too_large' | 'refused_file' | 'not_stored';

export interface RefreshOptions {
	env?: NodeJS.ProcessEnv;
	/** Injectable for tests: the automated suite never reaches the ECB. */
	fetchImpl?: typeof fetch;
	now?: () => Date;
	/** The oldest date a conversion may need, or null when nothing but EUR is in use. */
	readNeed?: () => Promise<Date | null>;
}

const isEcb = (target: URL) => target.protocol === 'https:' && target.hostname === HOST;

/**
 * The oldest date a conversion may need, or null when every currency anywhere is EUR. Every table
 * carrying a currency is asked, because a member can hold one through an account, a net worth
 * account, a base currency, an alert's amount, or a restored row. The oldest date is that of any transaction or
 * snapshot, whatever its currency: with a base other than EUR, a euro row needs a rate too
 * (contradiction pass 1452-note-1, F3).
 */
export async function readNeed(): Promise<Date | null> {
	const beyondEuro = { currency: { not: ANCHOR_CURRENCY } };
	const found = await Promise.all([
		prisma.user.findFirst({
			where: { baseCurrency: { not: ANCHOR_CURRENCY } },
			select: { id: true }
		}),
		prisma.account.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.transaction.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.netWorthAccount.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.netWorthSnapshot.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.monthlyBudget.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.savingsGoal.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.scheduledTransaction.findFirst({ where: beyondEuro, select: { id: true } }),
		prisma.alertSettings.findFirst({ where: beyondEuro, select: { userId: true } }),
		prisma.investmentPosition.findFirst({
			where: { quotedCurrency: { not: null } },
			select: { id: true }
		})
	]);
	if (found.every((row) => row === null)) return null;

	const [transaction, snapshot] = await Promise.all([
		prisma.transaction.aggregate({ _min: { date: true } }),
		prisma.netWorthSnapshot.aggregate({ _min: { capturedAt: true } })
	]);
	const dates = [transaction._min.date, snapshot._min.capturedAt].filter((d) => d !== null);
	const oldest = dates.length ? Math.min(...dates.map((d) => d.getTime())) : Date.now();
	return utcDay(new Date(Math.max(oldest, EARLIEST_REFERENCE_RATE.getTime())));
}

const utcDay = (date: Date) =>
	new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

async function readBounded(response: Response): Promise<Buffer | null> {
	if (!response.body) return Buffer.alloc(0);
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BYTES) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}

/**
 * Rows that appear twice in one file with two different rates are contradictory: both are dropped
 * and counted, never one picked by whichever engine inserted first (1452-note-1, F4).
 */
function withoutContradictions(rows: DatedRate[]): { rows: DatedRate[]; contradictory: number } {
	const byKey = new Map<string, DatedRate | null>();
	for (const row of rows) {
		const key = `${row.date.toISOString()}|${row.currency}`;
		const seen = byKey.get(key);
		if (seen === undefined) byKey.set(key, row);
		else if (seen && seen.rate !== row.rate) byKey.set(key, null);
	}
	const kept = [...byKey.values()].filter((row) => row !== null);
	return { rows: kept, contradictory: rows.length - kept.length };
}

/** One run: decide, fetch at most one file, store what is new. Never throws. */
export async function refreshReferenceRates(options: RefreshOptions = {}): Promise<RefreshOutcome> {
	const env = options.env ?? process.env;
	if (readChoiceSetting('BP_EXCHANGE_RATES', env) === 'off') return { outcome: 'off' };
	const need = await (options.readNeed ?? readNeed)();
	if (!need) return { outcome: 'not_needed' };

	const today = utcDay((options.now ?? (() => new Date()))());
	const range = await prisma.referenceRate.aggregate({
		_min: { date: true },
		_max: { date: true }
	});
	const stored =
		range._min.date && range._max.date ? { first: range._min.date, last: range._max.date } : null;
	const file = planReferenceFetch(need, stored, today);
	if (file === 'none') return { outcome: 'up_to_date' };

	const result = await fetchAndStore(file, need, today, options.fetchImpl);
	logReferenceRatesFetch(result);
	return result;
}

async function fetchAndStore(
	file: ReferenceFile,
	need: Date,
	today: Date,
	fetchImpl: typeof fetch | undefined
): Promise<Extract<RefreshOutcome, { outcome: 'stored' | 'failed' }>> {
	const failed = (reason: FetchFailure) => ({ outcome: 'failed' as const, file, reason });
	let body: Buffer | null;
	try {
		const response = await fetchWithRedirectGuard(
			urlOf(file),
			{ method: 'GET', signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit' },
			{ fetchImpl, upstream: 'reference_rates', isRedirectTargetAllowed: isEcb }
		);
		if (!response.ok) {
			await response.body?.cancel();
			return failed('status');
		}
		body = await readBounded(response);
	} catch {
		return failed('network');
	}
	if (body === null) return failed('too_large');

	let read: ReturnType<typeof readEcbFile>;
	try {
		read = readEcbFile(new TextDecoder('utf-8', { fatal: true }).decode(body));
	} catch {
		return failed('refused_file');
	}
	const from = need.getTime() - REFERENCE_RATE_MAX_AGE_DAYS * DAY_MS;
	// A row dated after today would read as "today is stored" and stop every later fetch.
	const future = read.rows.filter((row) => row.date > today).length;
	const { rows, contradictory } = withoutContradictions(
		read.rows.filter((row) => row.date.getTime() >= from && row.date <= today)
	);
	let stored: number;
	try {
		stored = await storeNew(rows);
	} catch {
		return failed('not_stored');
	}
	return {
		outcome: 'stored',
		file,
		stored,
		refused: read.refused + contradictory + future,
		skipped: read.skipped
	};
}

/**
 * Inserts the rows not stored yet; a stored row is never rewritten. Existing keys are read first
 * because SQLite has no `skipDuplicates`; a concurrent run that wins the race on a key is the only
 * way to meet a duplicate, and then the batch is retried row by row.
 */
async function storeNew(rows: DatedRate[]): Promise<number> {
	if (rows.length === 0) return 0;
	const dates = rows.map((row) => row.date.getTime());
	const existing = await prisma.referenceRate.findMany({
		where: { date: { gte: new Date(Math.min(...dates)), lte: new Date(Math.max(...dates)) } },
		select: { date: true, currency: true }
	});
	const have = new Set(existing.map((row) => `${row.date.toISOString()}|${row.currency}`));
	const fresh = rows.filter((row) => !have.has(`${row.date.toISOString()}|${row.currency}`));
	let stored = 0;
	for (let start = 0; start < fresh.length; start += 5000) {
		const batch = fresh.slice(start, start + 5000);
		try {
			stored += (await prisma.referenceRate.createMany({ data: batch })).count;
		} catch {
			for (const row of batch)
				// Only a row another run stored meanwhile is skipped; any other failure is the run's.
				stored += await prisma.referenceRate.create({ data: row }).then(
					() => 1,
					(caught: unknown) => {
						if (isUniqueConstraintViolation(caught)) return 0;
						throw caught;
					}
				);
		}
	}
	return stored;
}

/** Boot check: an unknown `BP_EXCHANGE_RATES` stops the start, naming the accepted values. */
export function assertExchangeRatesConfigured(): void {
	readChoiceSetting('BP_EXCHANGE_RATES');
}

// ── When it runs ────────────────────────────────────────────────────────────────────────────────

const MIN_INTERVAL_MS = 60 * 60 * 1000;
const PERIOD_MS = 6 * 60 * 60 * 1000;
let inFlight: Promise<RefreshOutcome> | null = null;
let lastRequest = 0;

/**
 * Asks for a run without waiting for it: one at a time, and at most one an hour that reaches the
 * ECB. A run that asked nobody (all EUR, or up to date) holds nothing back. Called at start, every
 * six hours, and when a screen that shows rates is opened, so a new currency gets its rates without
 * the member waiting for the next period (1452-note-1, F5). Returns the run, the one going on if there
 * is one, or nothing if skipped.
 */
export function requestReferenceRefresh(
	options: RefreshOptions = {}
): Promise<RefreshOutcome> | undefined {
	if (inFlight) return inFlight;
	if (Date.now() - lastRequest < MIN_INTERVAL_MS) return;
	const started = Date.now();
	inFlight = refreshReferenceRates(options)
		.then((result) => {
			if (result.outcome === 'stored' || result.outcome === 'failed') lastRequest = started;
			return result;
		})
		// Only a database failure before any request reaches here: it holds nothing back.
		.catch(() => ({ outcome: 'failed', file: 'daily', reason: 'not_stored' }) as const)
		.finally(() => {
			inFlight = null;
		});
	return inFlight;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Started once from `init`: a run now and one every six hours, never holding the process open. */
export function startReferenceRefresh(): void {
	requestReferenceRefresh();
	timer ??= setInterval(() => requestReferenceRefresh(), PERIOD_MS);
	timer.unref();
}

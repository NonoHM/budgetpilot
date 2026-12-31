import type { PriceSource } from '$lib/domain/priceSources';
import { prisma } from '$lib/server/db';
import { logPricesRead } from '$lib/server/logging/prices';
import { applyPrices, priceKey, type PriceAnswer } from '$lib/server/net-worth/positions';
import { activeSource, readQuote, type QuoteAnswer, type SourceFailure } from './sources';

/**
 * The prices of the positions that have a code (#1955), read once a day each. A code two members
 * hold is asked once. When a code was asked is stored before the request: a restart, or a second
 * process on the same database, asks nothing again. Cut halfway, what was read is not written, the
 * last prices stay and the next day's reading replaces them.
 */

const PERIOD_MS = 60 * 60 * 1000;
const DAY_MS = 24 * PERIOD_MS;
/** Between two requests: a source refuses a burst. */
const PAUSE_MS = 1500;
/** The rest goes on at the next check. */
const MAX_CODES = 200;
/** Never at the first: one code the source always refuses would then stop every other one. */
const FAILURES_IN_A_ROW = 3;
/** Failures that say nothing of the code asked. */
const NOT_THE_CODE: readonly string[] = ['network', 'limit'];

export type PricesRun =
	| { outcome: 'off' | 'not_needed' }
	| { outcome: 'done' | SourceFailure; source: PriceSource; taken: number; refused: number };

interface RunOptions {
	env?: NodeJS.ProcessEnv;
	now?: () => Date;
	/** Injectable for tests: the automated suite never reaches a source. */
	read?: (source: PriceSource, code: string) => Promise<QuoteAnswer>;
	pause?: () => Promise<unknown>;
}

const LIVE = { deletedAt: null, type: 'investment' } as const;

/** One run: ask for each code that is due, then write each account once. */
export async function readDuePrices(options: RunOptions = {}): Promise<PricesRun> {
	const source = activeSource(options.env);
	if (!source) return { outcome: 'off' };
	const now = (options.now ?? (() => new Date()))();
	const read = options.read ?? ((from, code) => readQuote(from, code, { env: options.env }));
	const pause = options.pause ?? (() => new Promise((done) => setTimeout(done, PAUSE_MS)));

	const codes = await dueCodes(source, now);
	if (codes.length === 0) return { outcome: 'not_needed' };
	const answers = new Map<string, PriceAnswer>();
	let outcome: 'done' | SourceFailure = 'done';
	/** The last ones, with no answer since. */
	let failed: string[] = [];
	for (const [i, code] of codes.entries()) {
		if (i > 0) await pause();
		// Turned off, or changed, since the run began.
		if (activeSource(options.env) !== source) break;
		const { count } = await prisma.investmentPosition.updateMany({
			where: { priceSource: source, priceCode: code, ...notAskedOn(now) },
			data: { priceAskedAt: now }
		});
		if (count === 0) continue;
		const answer = await read(source, code);
		if ('down' in answer) {
			outcome = answer.down;
			failed.push(code);
			if (failed.length === FAILURES_IN_A_ROW) break;
			continue;
		}
		failed = [];
		answers.set(priceKey(source, code), answer);
	}
	if (failed.length === FAILURES_IN_A_ROW || answers.size === 0 || NOT_THE_CODE.includes(outcome)) {
		// The source answers nobody any more: due again at the next check, after every other code. Before
		// them, three codes it always refuses would end each run there.
		await prisma.investmentPosition.updateMany({
			where: { priceSource: source, priceCode: { in: failed }, priceAskedAt: now },
			data: { priceAskedAt: toRetry(now) }
		});
	}

	await writeAnswers(source, answers, now);
	const refused = [...answers.values()].filter((answer) => 'issue' in answer).length;
	const run = { outcome, source, taken: answers.size - refused, refused } as const;
	logPricesRead(run);
	return run;
}

/** The day in UTC, which is also how EODHD counts its daily limit. */
const dayStart = (now: Date) => new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);

/** Due on that day, and known from a time by its last millisecond before midnight. */
const toRetry = (now: Date) => new Date(dayStart(now).getTime() - 1);
const isRetry = (at: number) => at % DAY_MS === DAY_MS - 1;

const notAskedOn = (now: Date) => ({
	OR: [
		{ priceAskedAt: null },
		{ priceAskedAt: { lt: dayStart(now) } },
		// A clock put back would leave it waiting for as long.
		{ priceAskedAt: { gt: now } }
	]
});

/**
 * The codes nobody's position was asked for today, the oldest first, so a daily limit leaves none
 * behind. One of each member in turn: a member with hundreds does not hold back the others.
 */
async function dueCodes(source: PriceSource, now: Date): Promise<string[]> {
	const rows = await prisma.investmentPosition.groupBy({
		by: ['userId', 'priceCode'],
		where: { priceSource: source, priceCode: { not: null }, account: LIVE },
		_max: { priceAskedAt: true }
	});
	const asked = new Map<string, number>();
	const at = (code: string) => asked.get(code) ?? 0;
	for (const { priceCode, _max } of rows) {
		asked.set(priceCode!, Math.max(at(priceCode!), _max.priceAskedAt?.getTime() ?? 0));
	}
	const due = rows
		.map(({ userId, priceCode }) => ({ userId, code: priceCode! }))
		.filter(({ code }) => at(code) < dayStart(now).getTime() || at(code) > now.getTime())
		.sort((a, b) => at(a.code) - at(b.code));
	const turns = new Map<string, number>();
	const inTurn = due.map(({ userId, code }) => {
		const turn = turns.get(userId) ?? 0;
		turns.set(userId, turn + 1);
		return { code, turn, retry: Number(isRetry(at(code))) };
	});
	inTurn.sort((a, b) => a.retry - b.retry || a.turn - b.turn);
	return [...new Set(inTurn.map(({ code }) => code))].slice(0, MAX_CODES);
}

async function writeAnswers(
	source: PriceSource,
	answers: ReadonlyMap<string, PriceAnswer>,
	now: Date
): Promise<void> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: {
			positions: { some: { priceSource: source, priceCode: { not: null }, priceAskedAt: now } }
		},
		select: { id: true, userId: true }
	});
	for (const { id, userId } of accounts) {
		// One account that cannot be written takes nothing from the others: it is read again tomorrow.
		await applyPrices(userId, id, answers, now).catch(() => {});
	}
}

let running: Promise<unknown> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

/** One run at a time. Never throws: a database that does not answer is tried at the next check. */
function check(): void {
	running ??= readDuePrices()
		.catch(() => {})
		.finally(() => {
			running = null;
		});
}

/** Started once from `init`: a check now and one every hour, never holding the process open. */
export function startPriceReading(): void {
	check();
	timer ??= setInterval(check, PERIOD_MS);
	timer.unref();
}

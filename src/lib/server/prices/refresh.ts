import { PRICE_SOURCES, type PriceSource } from '$lib/domain/priceSources';
import { prisma } from '$lib/server/db';
import { logPricesRead } from '$lib/server/logging/prices';
import { logRequestFailure } from '$lib/server/logging/requestFailure';
import { applyPrices, priceKey, type PriceAnswer } from '$lib/server/net-worth/positions';
import {
	activeSources,
	CODES_PER_REQUEST,
	readQuotes,
	type QuotesAnswer,
	type SourceFailure
} from './sources';

/**
 * The prices of the positions that have a code (#1955), read once a day each, cryptocurrencies
 * twice. A code two members hold is asked once. When a code was asked is stored before the request: a restart, or a second
 * process on the same database, asks nothing again. Cut halfway, what was read is not written, the
 * last prices stay and the next day's reading replaces them.
 */

const PERIOD_MS = 60 * 60 * 1000;
const HALF_DAY_MS = 12 * PERIOD_MS;
/** How often a code is asked for. CoinGecko's terms want what is kept to be under 24 hours old. */
const EVERY_MS: Record<PriceSource, number> = {
	yahoo: 2 * HALF_DAY_MS,
	eodhd: 2 * HALF_DAY_MS,
	coingecko: HALF_DAY_MS
};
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
	read?: (source: PriceSource, codes: string[]) => Promise<QuotesAnswer>;
	pause?: () => Promise<unknown>;
}

const LIVE = { deletedAt: null, type: 'investment' } as const;

/** One run of a source: ask for each code that is due, then write each account once. */
export async function readDuePrices(
	source: PriceSource,
	options: RunOptions = {}
): Promise<PricesRun> {
	const isOn = () => activeSources(options.env).includes(source);
	if (!isOn()) return { outcome: 'off' };
	const now = (options.now ?? (() => new Date()))();
	const read = options.read ?? ((from, codes) => readQuotes(from, codes, { env: options.env }));
	const pause = options.pause ?? (() => new Promise((done) => setTimeout(done, PAUSE_MS)));

	const codes = await dueCodes(source, now);
	if (codes.length === 0) return { outcome: 'not_needed' };
	const answers = new Map<string, PriceAnswer>();
	let outcome: 'done' | SourceFailure = 'done';
	/** The last requests, with no answer since. */
	let failures = 0;
	let failed: string[] = [];
	/** Not asked after all: what failed was the source, or a request for many. */
	const again: string[] = [];
	const size = CODES_PER_REQUEST[source];
	for (let i = 0; i < codes.length; i += size) {
		if (i > 0) await pause();
		// Turned off, or changed, since the run began.
		if (!isOn()) break;
		const asked: string[] = [];
		for (const code of codes.slice(i, i + size)) {
			const { count } = await prisma.investmentPosition.updateMany({
				where: { priceSource: source, priceCode: code, ...notAskedSince(source, now) },
				data: { priceAskedAt: now }
			});
			if (count > 0) asked.push(code);
		}
		if (asked.length === 0) continue;
		const answer = await read(source, asked);
		if ('down' in answer) {
			outcome = answer.down;
			(size > 1 || NOT_THE_CODE.includes(answer.down) ? again : failed).push(...asked);
			if (++failures === FAILURES_IN_A_ROW) break;
			continue;
		}
		failures = 0;
		failed = [];
		for (const [code, one] of answer.answers) answers.set(priceKey(source, code), one);
	}
	if (failures === FAILURES_IN_A_ROW || answers.size === 0) again.push(...failed);
	if (again.length > 0) {
		// Due again at the next check, after every other code. Before them, three codes the source always
		// refuses would end each run of the day there.
		await prisma.investmentPosition.updateMany({
			where: { priceSource: source, priceCode: { in: again }, priceAskedAt: now },
			data: { priceAskedAt: toRetry(source, now) }
		});
	}

	await writeAnswers(source, answers, now);
	const refused = [...answers.values()].filter((answer) => 'issue' in answer).length;
	const run = { outcome, source, taken: answers.size - refused, refused } as const;
	logPricesRead(run);
	return run;
}

/** The start of the day in UTC, which is also how EODHD counts its daily limit, or of its half. */
const since = (source: PriceSource, now: Date) =>
	new Date(now.getTime() - (now.getTime() % EVERY_MS[source]));

/**
 * Due from then on, and after the others until the period ends. In the next one it is the oldest and
 * goes first: always last, a daily limit would never reach it.
 */
const toRetry = (source: PriceSource, now: Date) => new Date(since(source, now).getTime() - 1);

const notAskedSince = (source: PriceSource, now: Date) => ({
	OR: [
		{ priceAskedAt: null },
		{ priceAskedAt: { lt: since(source, now) } },
		// A clock put back would leave it waiting for as long.
		{ priceAskedAt: { gt: now } }
	]
});

/**
 * The codes nobody's position was asked for in this period, the oldest first, so a daily limit leaves none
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
		.filter(({ code }) => at(code) < since(source, now).getTime() || at(code) > now.getTime())
		.sort((a, b) => at(a.code) - at(b.code));
	const turns = new Map<string, number>();
	const inTurn = due.map(({ userId, code }) => {
		const turn = turns.get(userId) ?? 0;
		turns.set(userId, turn + 1);
		return { code, turn, retry: Number(at(code) === toRetry(source, now).getTime()) };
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
		await applyPrices(userId, id, answers, now).catch(logRequestFailure);
	}
}

let running: Promise<unknown> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

/** One run at a time. Never throws: a database that does not answer is tried at the next check. */
function check(): void {
	running ??= Promise.all(
		PRICE_SOURCES.map((source) => readDuePrices(source).catch(logRequestFailure))
	).finally(() => {
		running = null;
	});
}

/** Started once from `init`: a check now and one every hour, never holding the process open. */
export function startPriceReading(): void {
	check();
	timer ??= setInterval(check, PERIOD_MS);
	timer.unref();
}

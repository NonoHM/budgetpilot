import type { PriceSource } from '$lib/domain/priceSources';
import { prisma } from '$lib/server/db';
import { logPricesRead } from '$lib/server/logging/prices';
import { applyPrices, priceKey, type PriceAnswer } from '$lib/server/net-worth/positions';
import { activeSource, readQuote, type QuoteAnswer, type SourceFailure } from './sources';

/**
 * The prices of the positions that have a code (#1955), read once a day each. A code two members
 * hold is asked once. The day a code was asked is stored before the request: a restart, or a second
 * process on the same database, asks nothing again. Cut halfway, what was read is not written, the
 * last prices stay and the next day's reading replaces them.
 */

/** Under a day, so an hourly check never slips to the next one. */
const DUE_AFTER_MS = 20 * 60 * 60 * 1000;
const PERIOD_MS = 60 * 60 * 1000;
/** Between two requests: a source refuses a burst. */
const PAUSE_MS = 1500;
/** The rest goes on at the next check. */
const MAX_CODES = 200;
const FAILURES_IN_A_ROW = 3;

/** The source answers nobody now, so asking for the next code would fail too. */
const STOPS: readonly SourceFailure[] = ['limit', 'refused', 'network'];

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
	const due = {
		priceSource: source,
		OR: [
			{ priceAskedAt: null },
			{ priceAskedAt: { lt: new Date(now.getTime() - DUE_AFTER_MS) } },
			// A clock put back would leave it waiting for as long.
			{ priceAskedAt: { gt: now } }
		]
	};

	const codes = await dueCodes(due);
	if (codes.length === 0) return { outcome: 'not_needed' };
	const answers = new Map<string, PriceAnswer>();
	let outcome: 'done' | SourceFailure = 'done';
	let failures = 0;
	for (const [i, code] of codes.entries()) {
		if (i > 0) await pause();
		const { count } = await prisma.investmentPosition.updateMany({
			where: { ...due, priceCode: code },
			data: { priceAskedAt: now }
		});
		if (count === 0) continue;
		const answer = await read(source, code);
		if (!('down' in answer)) {
			failures = 0;
			answers.set(priceKey(source, code), answer);
			continue;
		}
		failures += 1;
		outcome = answer.down;
		if (STOPS.includes(answer.down)) {
			// Not asked after all: the first one of the next check.
			await prisma.investmentPosition.updateMany({
				where: { priceSource: source, priceCode: code, priceAskedAt: now },
				data: { priceAskedAt: null }
			});
			break;
		}
		if (failures === FAILURES_IN_A_ROW) break;
	}

	await writeAnswers(source, answers, now);
	const refused = [...answers.values()].filter((answer) => 'issue' in answer).length;
	const run = { outcome, source, taken: answers.size - refused, refused } as const;
	logPricesRead(run);
	return run;
}

/** The oldest asked first, those never asked before them, so a daily limit leaves none behind. */
async function dueCodes(due: object): Promise<string[]> {
	const rows = await prisma.investmentPosition.groupBy({
		by: ['priceCode'],
		where: { ...due, account: LIVE },
		_min: { priceAskedAt: true }
	});
	const age = (row: (typeof rows)[number]) => row._min.priceAskedAt?.getTime() ?? 0;
	return rows
		.sort((a, b) => age(a) - age(b))
		.flatMap(({ priceCode }) => priceCode ?? [])
		.slice(0, MAX_CODES);
}

async function writeAnswers(
	source: PriceSource,
	answers: ReadonlyMap<string, PriceAnswer>,
	now: Date
): Promise<void> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: {
			...LIVE,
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

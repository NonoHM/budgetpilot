import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { EARLIEST_REFERENCE_RATE } from '$lib/domain/exchangeRate';
import { readNeed, refreshReferenceRates, requestReferenceRefresh } from './referenceRates';

/**
 * #1452: the ECB fetch, against a real engine with a fake network. ReferenceRate is install-wide and
 * written only by `referenceRates.ts`, so this suite empties it before each case; the run must point
 * at a throwaway database, which the guard below enforces.
 */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL to a throwaway database.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day('2026-11-27'); // a Friday

const envelope = (cubes: string) =>
	`<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube>${cubes}</Cube></gesmes:Envelope>`;
const GBP_DAY = (iso: string, rate: string) =>
	`<Cube time='${iso}'><Cube currency='GBP' rate='${rate}'/><Cube currency='USD' rate='1.08'/></Cube>`;

type Call = { url: string; init: RequestInit | undefined };

/** A fake network: records every request and answers each from `answer`. */
function network(answer: (url: string) => Response) {
	const calls: Call[] = [];
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(input), init });
		return answer(String(input));
	}) as typeof fetch;
	return { calls, fetchImpl };
}

const ok = (body: string) => () => new Response(body, { status: 200 });
const need = (iso: string) => async () => day(iso);
const options = (fetchImpl: typeof fetch, oldest = '2026-11-20') => ({
	env: {},
	fetchImpl,
	now: () => TODAY,
	readNeed: need(oldest)
});

let userId: string;

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `rates-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
});

beforeEach(async () => {
	await prisma.referenceRate.deleteMany({});
});

afterAll(async () => {
	await prisma.referenceRate.deleteMany({});
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#1452: when the app asks the ECB, and when it does not', () => {
	it('makes no request when nothing but EUR is in use', async () => {
		const { calls, fetchImpl } = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		const result = await refreshReferenceRates({
			...options(fetchImpl),
			readNeed: async () => null
		});
		expect(result).toEqual({ outcome: 'not_needed' });
		expect(calls).toHaveLength(0);
	});

	it('makes no request when the operator turned it off, even with a need', async () => {
		const { calls, fetchImpl } = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		const result = await refreshReferenceRates({
			...options(fetchImpl),
			env: { BP_EXCHANGE_RATES: 'off' }
		});
		expect(result).toEqual({ outcome: 'off' });
		expect(calls).toHaveLength(0);
	});

	it('asks the ECB over https, with no credential, and stores every row of the need', async () => {
		const { calls, fetchImpl } = network(
			ok(envelope(GBP_DAY('2026-11-27', '0.834') + GBP_DAY('2026-11-26', '0.836')))
		);
		const result = await refreshReferenceRates(options(fetchImpl));
		expect(result).toEqual({ outcome: 'stored', file: '90d', stored: 4, refused: 0, skipped: 0 });
		expect(calls.map((call) => call.url)).toEqual([
			'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml'
		]);
		expect(calls[0].init?.credentials).toBe('omit');
		expect(calls[0].init?.headers).toBeUndefined();
		const gbp = await prisma.referenceRate.findMany({
			where: { currency: 'GBP' },
			orderBy: { date: 'asc' },
			select: { date: true, rate: true }
		});
		expect(gbp).toEqual([
			{ date: day('2026-11-26'), rate: '0.836' },
			{ date: day('2026-11-27'), rate: '0.834' }
		]);
	});

	it('asks for nothing once today is stored', async () => {
		const first = network(
			ok(envelope(GBP_DAY('2026-11-27', '0.834') + GBP_DAY('2026-11-13', '0.83')))
		);
		await refreshReferenceRates(options(first.fetchImpl));
		const second = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		expect(await refreshReferenceRates(options(second.fetchImpl))).toEqual({
			outcome: 'up_to_date'
		});
		expect(second.calls).toHaveLength(0);
	});
});

describe('#1452: what a run never does to stored rates', () => {
	it('never rewrites a stored ECB rate', async () => {
		await prisma.referenceRate.create({
			data: { date: day('2026-11-26'), currency: 'GBP', rate: '0.836' }
		});
		const { fetchImpl } = network(
			ok(envelope(GBP_DAY('2026-11-27', '0.834') + GBP_DAY('2026-11-26', '0.999')))
		);
		const result = await refreshReferenceRates(options(fetchImpl));
		expect(result).toMatchObject({ outcome: 'stored', stored: 3 });
		const kept = await prisma.referenceRate.findUnique({
			where: { date_currency: { date: day('2026-11-26'), currency: 'GBP' } },
			select: { rate: true }
		});
		expect(kept).toEqual({ rate: '0.836' });
	});

	it('never touches a rate the member typed', async () => {
		const typed = await prisma.memberRate.create({
			data: { userId, date: day('2026-11-27'), currency: 'GBP', rate: '0.9' }
		});
		const { fetchImpl } = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		await refreshReferenceRates(options(fetchImpl));
		expect(
			await prisma.memberRate.findUnique({
				where: { id: typed.id },
				select: { rate: true, updatedAt: true }
			})
		).toEqual({ rate: '0.9', updatedAt: typed.updatedAt });
	});

	it('stores nothing dated more than a week before the need', async () => {
		const { fetchImpl } = network(
			ok(envelope(GBP_DAY('2026-11-27', '0.834') + GBP_DAY('2026-11-12', '0.8')))
		);
		await refreshReferenceRates(options(fetchImpl, '2026-11-20'));
		expect(await prisma.referenceRate.count({ where: { date: day('2026-11-12') } })).toBe(0);
	});

	// 1452-note-1, F4: SQLite would throw on the second insert, Postgres and MySQL would keep one of
	// the two at random. Neither is a rate anybody published.
	it('drops a date and currency the file gives two different rates, and counts both', async () => {
		const { fetchImpl } = network(
			ok(
				envelope(
					"<Cube time='2026-11-27'><Cube currency='GBP' rate='0.834'/><Cube currency='GBP' rate='0.9'/><Cube currency='USD' rate='1.08'/></Cube>"
				)
			)
		);
		const result = await refreshReferenceRates(options(fetchImpl));
		expect(result).toEqual({ outcome: 'stored', file: '90d', stored: 1, refused: 2, skipped: 0 });
		expect(await prisma.referenceRate.count({ where: { currency: 'GBP' } })).toBe(0);
	});
});

describe('#1452: a row dated after today', () => {
	// A future date would read as "today is stored" and stop every later fetch.
	it('is not stored, and is counted as refused', async () => {
		const { fetchImpl } = network(
			ok(envelope(GBP_DAY('2026-11-28', '0.9') + GBP_DAY('2026-11-27', '0.834')))
		);
		const result = await refreshReferenceRates(options(fetchImpl));
		expect(result).toEqual({ outcome: 'stored', file: '90d', stored: 2, refused: 2, skipped: 0 });
		expect(await prisma.referenceRate.count({ where: { date: day('2026-11-28') } })).toBe(0);
	});
});

describe('#1452: a hostile or broken answer stores nothing', () => {
	it.each([
		[
			'a redirect to another host',
			() => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }),
			'network'
		],
		[
			'a redirect off https',
			() =>
				new Response(null, { status: 302, headers: { location: 'http://www.ecb.europa.eu/x' } }),
			'network'
		],
		['an error status', () => new Response('no', { status: 503 }), 'status'],
		['a body past 16 MiB', () => new Response(new Uint8Array(16 * 1024 * 1024 + 1)), 'too_large'],
		[
			'bytes that are not UTF-8',
			() => new Response(new Uint8Array([0xff, 0xfe, 0x3c])),
			'refused_file'
		],
		['a page that is not the ECB file', () => new Response('<html>rates</html>'), 'refused_file']
	])('%s', async (_name, answer, reason) => {
		const { calls, fetchImpl } = network(answer);
		const result = await refreshReferenceRates(options(fetchImpl));
		expect(result).toEqual({ outcome: 'failed', file: '90d', reason });
		expect(calls).toHaveLength(1); // the refused redirect was not followed
		expect(await prisma.referenceRate.count()).toBe(0);
	});
});

describe('#1452: what counts as a need', () => {
	it('a GBP account makes the oldest transaction date a need', async () => {
		const account = await prisma.account.create({
			data: {
				userId,
				name: 'GBP',
				nameKey: `gbp-${crypto.randomUUID()}`,
				currency: 'GBP',
				exponent: 2
			},
			select: { id: true }
		});
		const need = await readNeed();
		expect(need).not.toBeNull();
		// The shared database holds other suites' rows, some dated before the ECB's first rate.
		const [transaction, snapshot] = await Promise.all([
			prisma.transaction.aggregate({ _min: { date: true } }),
			prisma.netWorthSnapshot.aggregate({ _min: { capturedAt: true } })
		]);
		const dates = [transaction._min.date, snapshot._min.capturedAt].filter((d) => d !== null);
		const oldest = dates.length ? Math.min(...dates.map((d) => d.getTime())) : Date.now();
		const expected = Math.max(oldest, EARLIEST_REFERENCE_RATE.getTime());
		expect(need!.getTime()).toBeLessThanOrEqual(expected);
		expect(need!.getTime()).toBeGreaterThan(expected - 24 * 3600 * 1000);
		await prisma.account.delete({ where: { id: account.id } });
	});
});

// Code review: a database failure before any request must not hold the next run back an hour.
describe('#1452: a run that failed before asking anybody', () => {
	it('holds nothing back', async () => {
		const broken = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		const first = requestReferenceRefresh({
			...options(broken.fetchImpl),
			readNeed: async () => {
				throw new Error('database unavailable');
			}
		});
		expect(await first).toMatchObject({ outcome: 'failed', reason: 'not_stored' });
		const next = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		expect(
			requestReferenceRefresh({ ...options(next.fetchImpl), readNeed: async () => null })
		).toBeDefined();
		expect(broken.calls).toHaveLength(0);
	});
});

// Contradiction pass on the code, finding 4: a start-up run on an all-EUR install asked nobody, so
// it must not hold back the run a new currency needs for an hour.
describe('#1452: only a run that asked the ECB holds the next one back', () => {
	it('runs again at once after a run that made no request, then waits after one that did', async () => {
		const quiet = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		const first = requestReferenceRefresh({
			...options(quiet.fetchImpl),
			readNeed: async () => null
		});
		expect(await first).toEqual({ outcome: 'not_needed' });

		const asked = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		expect(await requestReferenceRefresh(options(asked.fetchImpl))).toMatchObject({
			outcome: 'stored'
		});

		const third = network(ok(envelope(GBP_DAY('2026-11-27', '0.834'))));
		expect(requestReferenceRefresh(options(third.fetchImpl))).toBeUndefined();
		expect([quiet.calls.length, asked.calls.length, third.calls.length]).toEqual([0, 1, 0]);
	});
});

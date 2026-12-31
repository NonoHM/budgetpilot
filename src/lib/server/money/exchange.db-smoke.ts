import { env } from '$env/dynamic/private';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { prisma } from '$lib/server/db';

/** #1460: today's rate for a price typed in another currency, against a real engine and a fake ECB. */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const USER = 'nobody-typed-a-rate';
const today = new Date().toISOString().slice(0, 10);
const body = `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>Reference rates</gesmes:subject><gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender><Cube><Cube time='${today}'><Cube currency='GBP' rate='0.8'/><Cube currency='USD' rate='1.25'/></Cube></Cube></gesmes:Envelope>`;

/** Each test has its own module: the last run is held in it, for an hour. */
async function fresh() {
	vi.resetModules();
	const { fetchExchange } = await import('./exchange');
	const { requestReferenceRefresh } = await import('./referenceRates');
	const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));
	const options = { env: {}, fetchImpl: fetchImpl as unknown as typeof fetch };
	return { fetchExchange, requestReferenceRefresh, fetchImpl, options };
}

beforeEach(async () => void (await prisma.referenceRate.deleteMany({})));
afterAll(async () => void (await prisma.referenceRate.deleteMany({})));

it('asks the ECB once when no rate is stored, then answers from what is', async () => {
	const { fetchExchange, fetchImpl, options } = await fresh();
	const ask = (currency: string) => fetchExchange(USER, currency, DEFAULT_DENOMINATION, options);
	expect(await ask('USD')).toEqual({ from: '1.25', to: '1' });
	expect(await ask('GBP')).toEqual({ from: '0.8', to: '1' });
	expect(await ask('TWD')).toEqual({ missing: 'TWD' });
	expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('waits for the run already going on, and asks again after one that needed nothing', async () => {
	const { fetchExchange, requestReferenceRefresh, fetchImpl, options } = await fresh();
	const ask = (currency: string) => fetchExchange(USER, currency, DEFAULT_DENOMINATION, options);
	const slow = () => new Promise<null>((resolve) => setTimeout(() => resolve(null), 300));
	void requestReferenceRefresh({ ...options, readNeed: slow });
	expect(await Promise.all([ask('USD'), ask('GBP')])).toEqual([
		{ from: '1.25', to: '1' },
		{ from: '0.8', to: '1' }
	]);
	expect(fetchImpl).toHaveBeenCalledTimes(1);
});

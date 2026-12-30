import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { BACKFILL_USER_EMAIL, BACKFILL_USER_ID } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { answerKeyFor } from '$lib/server/import/answerBinding';
import { mappingFromPostedIndices } from '$lib/server/import/mapping/designation';
import { fingerprintFor } from '$lib/server/import/mapping/fingerprint';
import { UNKNOWN_LAYERS } from '$lib/server/import/mapping/layers';
import { saveColumnMapping } from '$lib/server/import/mapping/store';
import { MAISON_V3_HEADER } from '$lib/server/import/profiles/maison-v3';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions as importActions } from '../import/+page.server';
import { POST as createAccount } from '../import/accounts/+server';
import { actions } from './+page.server';

/**
 * #1738: an instance whose new members count in another currency than the euro. SQLite creates the
 * first account in a migration, so that account is claimed and not created, and must follow too; and
 * a first statement that declares no currency lands in the member's own, or its amounts would be
 * stored in euros.
 */
const alone = vi.hoisted(() => ({ onlyBackfill: false }));
vi.mock('$lib/server/auth/registration', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/registration')>()),
	// The suite shares one database with others, so « nobody else is here » is said, not read.
	isOnlyBackfillUser: async () => alone.onlyBackfill
}));
vi.mock('$lib/server/money/referenceRates', () => ({ requestReferenceRefresh: () => {} }));

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c4'.repeat(32);
	env.BOOTSTRAP_TOKEN = 'bootstrap-secret';
});
afterEach(() => vi.unstubAllEnvs());

const post = (path: string, fields: Record<string, string | File>) => {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return new Request(`http://localhost${path}`, { method: 'POST', body });
};

async function claim(): Promise<string> {
	alone.onlyBackfill = true;
	const email = `first-${crypto.randomUUID()}@example.test`;
	const fields = { email, password: 'mot-de-passe-long', bootstrapToken: 'bootstrap-secret' };
	try {
		await expect(
			actions.default!(
				requestEvent({
					url: new URL('http://localhost/register'),
					request: post('/register', fields),
					cookies: { get: () => undefined, set: () => {} },
					getClientAddress: () => '192.0.2.7'
				})
			)
		).rejects.toMatchObject({ status: 303 });
	} finally {
		alone.onlyBackfill = false;
	}
	return (await prisma.user.findUniqueOrThrow({ where: { email } })).baseCurrency;
}

describe('the first account of an instance', () => {
	// The other specs share this database, and some count its administrators: it gets back the one it
	// had, which SQLite alone has, and keeps none of those claimed here.
	let before: Awaited<ReturnType<typeof prisma.user.findUnique>>;
	beforeAll(async () => {
		before = await prisma.user.findUnique({ where: { id: BACKFILL_USER_ID } });
	});
	afterAll(async () => {
		await prisma.user.deleteMany({ where: { id: BACKFILL_USER_ID } });
		if (before) await prisma.user.create({ data: before });
	});

	const unclaimed = async () => {
		await prisma.user.deleteMany({ where: { id: BACKFILL_USER_ID } });
		await prisma.user.create({
			data: {
				id: BACKFILL_USER_ID,
				email: BACKFILL_USER_EMAIL,
				passwordHash: 'BACKFILL_LOGIN_DISABLED'
			}
		});
	};

	it('counts in the currency of the instance, and in euros when nothing is set', async () => {
		await unclaimed();
		expect(await claim()).toBe('EUR');
		await unclaimed();
		vi.stubEnv('BP_DEFAULT_CURRENCY', 'USD');
		expect(await claim()).toBe('USD');
	});

	it('keeps its euros when it holds data from before accounts', async () => {
		await unclaimed();
		await prisma.account.create({
			data: {
				userId: BACKFILL_USER_ID,
				name: 'Old',
				nameKey: 'old',
				source: 'csv',
				...DEFAULT_DENOMINATION
			}
		});
		vi.stubEnv('BP_DEFAULT_CURRENCY', 'USD');
		expect(await claim()).toBe('EUR');
	});
});

describe('the statements of a member who does not count in euros', () => {
	const member = async (baseCurrency = 'JPY') =>
		(
			await prisma.user.create({
				data: {
					email: `yen-${crypto.randomUUID()}@example.test`,
					passwordHash: 'x',
					baseCurrency
				}
			})
		).id;
	const V1_HEADER = 'date;libelle;categorie;montant;type;nature;source_bancaire';
	const v1 = (day: string) => `${V1_HEADER}\n${day};MARKET;Courses;-12.00;expense;spending;Banque`;
	const send = async (userId: string, text: string, answers: Record<string, string> = {}) => {
		const file = new File([text], 'statement.csv', { type: 'text/csv' });
		await importActions.default!(
			requestEvent({
				locals: { user: { id: userId } },
				request: post('/import', {
					csvFile: file,
					answersFor: await answerKeyFor(file),
					...answers
				}),
				getClientAddress: () => '192.0.2.8'
			})
		);
		return prisma.transaction.findMany({
			where: { userId },
			select: { amountCents: true, currency: true, exponent: true }
		});
	};

	it('stores a file that declares no currency in yen, at its own scale', async () => {
		const rows = await send(await member(), 'date,label,amount\n2026-05-02,SHOP,-1200');
		expect(rows).toMatchObject([{ amountCents: 1200, currency: 'JPY', exponent: 0 }]);
	});

	it('stores a file in a format that is always in euros in euros', async () => {
		const rows = await send(await member(), v1('2026-05-02'));
		expect(rows.map(({ currency, exponent }) => [currency, exponent])).toEqual([['EUR', 2]]);
	});

	// The `csv` account is shared by several formats: a euro one was stored in the member's currency.
	it('never files a euro format into the account the first statement opened in dollars', async () => {
		const userId = await member('USD');
		await send(userId, 'date,label,amount\n2026-05-02,SHOP,-1200');
		const rows = await send(userId, v1('2026-05-03'));
		expect(rows.map(({ currency }) => currency)).toEqual(['USD']);
	});

	const v3 =
		MAISON_V3_HEADER +
		'\n2026-05-03;MARKET;Courses;-12.00;expense;spending;Banque;-12.00;1/1;Courses;Checking';
	const openChecking = (userId: string) =>
		prisma.account.create({
			data: { userId, name: 'Checking', source: 'enable_banking', currency: 'USD', exponent: 2 }
		});

	// A bank could be synced in dollars before the export had a currency column (#600, #1480).
	it('files an old export into the account it names, in the currency of that account', async () => {
		const userId = await member('USD');
		await openChecking(userId);
		const rows = await send(userId, v3);
		expect(rows).toMatchObject([{ amountCents: 1200, currency: 'USD' }]);
	});

	it('takes the currency of the account chosen for an old export that names none it knows', async () => {
		const userId = await member('USD');
		await send(userId, 'date,label,amount\n2026-05-02,SHOP,-1200');
		const { id } = await prisma.account.findFirstOrThrow({ where: { userId } });
		const rows = await send(userId, v1('2026-05-03'), { accountId: id });
		expect(rows.map(({ currency }) => currency)).toEqual(['USD', 'USD']);
	});

	// A remembered column choice reads the same file under another profile name.
	it('keeps a euro format out of a dollar account when its columns were once chosen by hand', async () => {
		const userId = await member('USD');
		await send(userId, 'date,label,amount\n2026-05-02,SHOP,-1200');
		const mapping = mappingFromPostedIndices({
			headers: V1_HEADER.split(';'),
			posted: { date: '0', label: '1', amount: '3' },
			hasHeaderRow: true
		});
		if (!mapping.ok) throw new Error('mapping refused');
		await saveColumnMapping(
			userId,
			fingerprintFor(V1_HEADER.split(';'), 'name'),
			mapping.mapping,
			UNKNOWN_LAYERS,
			null
		);
		const rows = await send(userId, v1('2026-05-03'));
		expect(rows.map(({ currency }) => currency)).toEqual(['USD']);
	});

	it('creates « Nouveau compte » in yen when the page names no currency', async () => {
		const userId = await member();
		const answer = await createAccount(
			requestEvent({
				locals: { user: { id: userId } },
				request: post('/import/accounts', { name: 'Main' }),
				getClientAddress: () => '192.0.2.8'
			}) as Parameters<typeof createAccount>[0]
		);
		expect((await answer.json()).account.currency).toBe('JPY');
	});
});

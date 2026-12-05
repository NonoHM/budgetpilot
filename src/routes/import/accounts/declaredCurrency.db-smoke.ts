import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import * as m from '$lib/paraglide/messages';
import { refusalLabel } from '$lib/i18n/refusalLabel';
import { answerKeyFor } from '$lib/server/import/answerBinding';
import { resolveImportBucketAccount } from '$lib/server/import/persist';
import { actions as importActions } from '../+page.server';
import { actions as columnsActions } from '../columns/+page.server';
import { POST } from './+server';

/**
 * #741: THE WAY FORWARD FROM THE CURRENCY REFUSAL, THROUGH THE ROUTES.
 *
 * A user whose only account is held in USD (a `csv` bucket, as a restore can leave one) uploads a
 * statement declaring EUR. `/import` refuses it and asks for « un compte en EUR »; the page's
 * « Nouveau compte » posts to `/import/accounts` with the currency the refusal named; the next
 * import files the rows into the new account. Every step here is a route handler a browser POST
 * reaches, and the currency posted to the create is READ OFF the refusal's own payload, never
 * retyped, so what is asserted is that the page can hand back what the server handed it.
 *
 * db-smoke because the figure is a stored column: a fake decides what `create` receives.
 */

/** ISO dates on purpose: an ambiguous one would make `/import` ask its reading first. */
const GENERIC_DECLARING_EUR = [
	'date,label,amount,currency',
	'2026-06-03,Boulangerie Mercier,-4.20,EUR',
	'2026-06-14,Virement salaire,1850.00,EUR'
].join('\n');

const EUR_INTO_USD = refusalLabel({
	code: 'declared-currency-mismatch',
	declared: 'EUR',
	destination: 'USD'
});

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

function requestOf(url: string, fields: Record<string, string | File>): Request {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return new Request(url, { method: 'POST', body });
}

type ActionOutcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

/** `/import`, with every answer bound to the file as the page binds it (`answerBinding.ts`). */
async function postImport(userId: string, fields: Record<string, string | File>) {
	const file = fields.csvFile as File;
	const event = {
		locals: { user: { id: userId } },
		request: requestOf('http://localhost/import', {
			...fields,
			answersFor: await answerKeyFor(file)
		}),
		// One address per user: the import limiter counts per address too (#693).
		getClientAddress: () => `client-${userId}`
	} as unknown as Parameters<NonNullable<typeof importActions.default>>[0];
	return (await importActions.default!(event)) as ActionOutcome;
}

async function postCreate(userId: string, fields: Record<string, string | File>) {
	const response = await POST({
		locals: { user: { id: userId } },
		request: requestOf('http://localhost/import/accounts', fields),
		getClientAddress: () => `client-${userId}`
	} as unknown as Parameters<typeof POST>[0]);
	return {
		status: response.status,
		body: (await response.json()) as { error?: string; field?: string; account?: { id: string } }
	};
}

/** A fresh user whose ONLY account is a `csv` bucket held in USD. */
async function seedUsdOnlyUser(tag: string) {
	const user = await prisma.user.create({
		data: { email: `c741-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const usd = await resolveImportBucketAccount({
		userId: user.id,
		name: 'Checking USD',
		source: 'csv',
		denomination: { currency: 'USD', exponent: 2 }
	});
	return { userId: user.id, usdId: usd.accountId };
}

/** The refusal `/import` answers this user's EUR statement with, and the currency it names. */
async function refusalFor(userId: string) {
	const refused = await postImport(userId, { csvFile: fileOf(GENERIC_DECLARING_EUR) });
	const account = refused.data?.account as { declaredCurrency?: string } | undefined;
	return { refused, declaredCurrency: account?.declaredCurrency };
}

async function accountsOf(userId: string) {
	return prisma.account.findMany({
		where: { userId },
		select: { id: true, name: true, currency: true, exponent: true },
		orderBy: { name: 'asc' }
	});
}

beforeAll(() => {
	// The limiter's HMAC key, as an explicit fixture: see `createAccount.db-smoke.ts`.
	env.RATE_LIMIT_HASH_SECRET = 'c7'.repeat(32);
});

describe('#741: an account created from the currency refusal is held in the declared currency', () => {
	it('/import refuses the EUR statement into the only account, naming EUR for the panel', async () => {
		// The starting state, measured rather than assumed: without it every figure below could be
		// about a user who was never refused.
		const { userId } = await seedUsdOnlyUser('refused');
		const { refused, declaredCurrency } = await refusalFor(userId);
		expect({ status: refused.status, error: refused.data?.error, declaredCurrency }).toEqual({
			status: 400,
			error: EUR_INTO_USD,
			declaredCurrency: 'EUR'
		});
	});

	it('the create, posted with the refusal’s currency, stores the account in EUR at exponent 2', async () => {
		const { userId } = await seedUsdOnlyUser('create');
		const { declaredCurrency } = await refusalFor(userId);
		const created = await postCreate(userId, {
			name: 'Compte joint',
			csvFile: fileOf(GENERIC_DECLARING_EUR),
			currency: declaredCurrency!
		});
		expect(created.status).toBe(200);
		const stored = await accountsOf(userId);
		expect(stored.map(({ name, currency, exponent }) => ({ name, currency, exponent }))).toEqual([
			{ name: 'Checking USD', currency: 'USD', exponent: 2 },
			{ name: 'Compte joint', currency: 'EUR', exponent: 2 }
		]);
	});

	it('the next « Importer le relevé » files both rows into the created account, stored EUR', async () => {
		// SEPARATES: « the refusal has a way forward that ends in an import » FROM « the created
		// account is refused like the first », the dead end #741 names.
		const { userId, usdId } = await seedUsdOnlyUser('import');
		const { declaredCurrency } = await refusalFor(userId);
		const created = await postCreate(userId, {
			name: 'Compte joint',
			csvFile: fileOf(GENERIC_DECLARING_EUR),
			currency: declaredCurrency!
		});
		const accountId = created.body.account!.id;

		const imported = await postImport(userId, {
			csvFile: fileOf(GENERIC_DECLARING_EUR),
			accountId
		});
		expect(imported.status).toBeUndefined();
		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { accountId: true, currency: true },
			orderBy: { amountCents: 'asc' }
		});
		expect(rows).toEqual([
			{ accountId, currency: 'EUR' },
			{ accountId, currency: 'EUR' }
		]);
		expect(rows.some((row) => row.accountId === usdId)).toBe(false);
	});

	it('the posted currency, not the default, decides: USD is stored USD (#1454)', async () => {
		// SEPARATES: « the endpoint creates the account in the currency it resolved » FROM « it
		// ignores the posted currency and applies the default » (the break: `denomination` not passed
		// to `createStatementAccount`). Needed a widened allow list until #1454 put USD on it.
		const { userId } = await seedUsdOnlyUser('posted-usd');
		const created = await postCreate(userId, {
			name: 'Compte dollars',
			csvFile: fileOf(GENERIC_DECLARING_EUR),
			currency: 'USD'
		});
		expect(created.status).toBe(200);
		const stored = await prisma.account.findFirst({
			where: { userId, name: 'Compte dollars' },
			select: { currency: true, exponent: true }
		});
		expect(stored).toEqual({ currency: 'USD', exponent: 2 });
	});

	it('refuses a currency off the allow list, with the generic sentence, and writes nothing', async () => {
		// SEPARATES: « a currency no file can be imported into is refused » FROM « it falls back to
		// the default and an account is created anyway » (the break: the `null` check removed). The
		// account count before the post is this test's starting figure.
		// HRK: the kuna, withdrawn in 2023, off the repository's ISO 4217 table. Since #1500 every
		// code on the table is on the list, at its own exponent.
		const { userId } = await seedUsdOnlyUser('off-list');
		expect((await accountsOf(userId)).length).toBe(1);
		const refused = await postCreate(userId, {
			name: 'Compte kunas',
			csvFile: fileOf(GENERIC_DECLARING_EUR),
			currency: 'HRK'
		});
		expect(refused).toEqual({
			status: 400,
			body: { error: m.import_account_create_error_generic() }
		});
		expect((await accountsOf(userId)).length).toBe(1);
	});

	it('with no currency posted, the designation screen’s request, the account is the default', async () => {
		// SEPARATES: « absent means the default, as before #741 » FROM « absent is refused », which
		// would break the designation screen's create, the endpoint's other host.
		const { userId } = await seedUsdOnlyUser('absent');
		const created = await postCreate(userId, {
			name: 'Compte courant',
			csvFile: fileOf(GENERIC_DECLARING_EUR)
		});
		expect(created.status).toBe(200);
		const stored = await prisma.account.findFirst({
			where: { userId, name: 'Compte courant' },
			select: { currency: true, exponent: true }
		});
		expect(stored).toEqual({ currency: 'EUR', exponent: 2 });
	});
});

/**
 * #1454: THE MIRROR, the case C5 exists for. A member whose only account is in EUR uploads a GBP
 * statement. Until #1454 every row was refused (`unsupported-currency`) and nothing led anywhere.
 * Now `/import` asks for a GBP account, the create stores it in GBP, the next import files the rows
 * there in GBP, and the summary carries GBP so the totals are not printed in euros.
 */
/**
 * #1424 (blind test 1.4): the headline of a file whose every row is refused for its currency named
 * no reason. The code is no ISO 4217 currency, so no account can take it.
 */
describe('#1424: every row refused for one currency, on /import', () => {
	it('says the reason in the headline', async () => {
		const user = await prisma.user.create({
			data: { email: `c1424-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		const xyz = [
			'date,label,amount,currency',
			'2026-06-03,Shop,-4.20,XYZ',
			'2026-06-14,Pay,18.00,XYZ'
		].join('\n');
		const refused = await postImport(user.id, { csvFile: fileOf(xyz) });
		expect(refused.data?.error).toBe(
			m.import_error_every_row_refused({
				reason: refusalLabel({ code: 'unsupported-currency', currency: 'XYZ' })
			})
		);
		expect(await prisma.transaction.count({ where: { userId: user.id } })).toBe(0);
	});
});

describe('#1454: a GBP statement for a member who only holds EUR', () => {
	const GENERIC_DECLARING_GBP = [
		'date,label,amount,currency',
		'2026-06-03,Corner Shop,-4.20,GBP',
		'2026-06-14,Salary,1850.00,GBP'
	].join('\n');

	async function seedEurOnlyUser(tag: string) {
		const user = await prisma.user.create({
			data: { email: `c1454-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		const eur = await resolveImportBucketAccount({
			userId: user.id,
			name: 'Compte courant',
			source: 'csv'
		});
		return { userId: user.id, eurId: eur.accountId };
	}

	it('for a member with no account yet, asks for a GBP account rather than filing into EUR', async () => {
		// The by-source bucket `/import` would create is the default (EUR), so the GBP statement is
		// asked an account first and nothing is created or written behind the question.
		const user = await prisma.user.create({
			data: { email: `c1454-none-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		const refused = await postImport(user.id, { csvFile: fileOf(GENERIC_DECLARING_GBP) });
		const offered = refused.data?.account as { declaredCurrency?: string } | undefined;
		expect({ status: refused.status, declaredCurrency: offered?.declaredCurrency }).toEqual({
			status: 400,
			declaredCurrency: 'GBP'
		});
		expect(await prisma.transaction.count({ where: { userId: user.id } })).toBe(0);
		expect(await accountsOf(user.id)).toEqual([]);
	});

	it('asks for a GBP account, creates it in GBP, and imports the rows there in GBP', async () => {
		const { userId, eurId } = await seedEurOnlyUser('flow');
		const refused = await postImport(userId, {
			csvFile: fileOf(GENERIC_DECLARING_GBP),
			accountId: eurId
		});
		const offered = refused.data?.account as { declaredCurrency?: string } | undefined;
		expect({ status: refused.status, declaredCurrency: offered?.declaredCurrency }).toEqual({
			status: 400,
			declaredCurrency: 'GBP'
		});

		const created = await postCreate(userId, {
			name: 'Current GBP',
			csvFile: fileOf(GENERIC_DECLARING_GBP),
			currency: offered!.declaredCurrency!
		});
		expect(created.status).toBe(200);
		const accountId = created.body.account!.id;

		const imported = await postImport(userId, {
			csvFile: fileOf(GENERIC_DECLARING_GBP),
			accountId
		});
		expect(imported.status).toBeUndefined();
		const summary = imported.importResult as { denomination?: unknown; totalDebitCents?: number };
		expect(summary.denomination).toEqual({ currency: 'GBP', exponent: 2 });
		expect(summary.totalDebitCents).toBe(420);

		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { accountId: true, currency: true, exponent: true, amountCents: true },
			orderBy: { amountCents: 'asc' }
		});
		// Spread to plain objects: the money extension tags each row with an inspect symbol.
		expect(
			rows.map(({ accountId, currency, exponent, amountCents }) => ({
				accountId,
				currency,
				exponent,
				amountCents: Number(amountCents)
			}))
		).toEqual([
			{ accountId, currency: 'GBP', exponent: 2, amountCents: 420 },
			{ accountId, currency: 'GBP', exponent: 2, amountCents: 185000 }
		]);
	});

	/**
	 * Owner, 2026-12-04: the least frustrating answer to a file in two currencies. Into the EUR
	 * account its EUR rows import and the GBP row is listed with the way to add it; the same file
	 * into a GBP account then adds the GBP row, and nothing is stored twice or in the wrong unit.
	 */
	it('imports a mixed file one currency per account, listing the other rows each time', async () => {
		const MIXED = [
			'date,label,amount,currency',
			'2026-06-03,Corner Shop,-4.20,GBP',
			'2026-06-04,Boulangerie,-2.10,EUR',
			'2026-06-14,Salaire,1850.00,EUR'
		].join('\n');
		const { userId, eurId } = await seedEurOnlyUser('mixed');

		const intoEur = await postImport(userId, { csvFile: fileOf(MIXED), accountId: eurId });
		expect(intoEur.status).toBeUndefined();
		const eurSummary = intoEur.importResult as {
			importedRows: number;
			invalidRows: number;
			invalidRowDetails: Array<{ fact: unknown }>;
			otherCurrencyRows: unknown;
		};
		expect(eurSummary.importedRows).toBe(2);
		// #1509: a valid GBP line is said apart, never counted or listed as a refused row.
		expect(eurSummary.invalidRows).toBe(0);
		expect(eurSummary.invalidRowDetails).toEqual([]);
		expect(eurSummary.otherCurrencyRows).toEqual([{ currency: 'GBP', rows: 1 }]);

		const created = await postCreate(userId, {
			name: 'Current GBP',
			csvFile: fileOf(MIXED),
			currency: 'GBP'
		});
		const gbpId = created.body.account!.id;
		const intoGbp = await postImport(userId, { csvFile: fileOf(MIXED), accountId: gbpId });
		expect(intoGbp.status).toBeUndefined();
		expect((intoGbp.importResult as { importedRows: number }).importedRows).toBe(1);

		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { accountId: true, currency: true, amountCents: true },
			orderBy: { amountCents: 'asc' }
		});
		expect(
			rows.map(({ accountId, currency, amountCents }) => ({
				accountId,
				currency,
				amountCents: Number(amountCents)
			}))
		).toEqual([
			{ accountId: eurId, currency: 'EUR', amountCents: 210 },
			{ accountId: gbpId, currency: 'GBP', amountCents: 420 },
			{ accountId: eurId, currency: 'EUR', amountCents: 185000 }
		]);
	});

	it('says a GBP line apart on a run that imports nothing (contradiction pass F1)', async () => {
		// SEPARATES « the refused-run summary counts and lists the same rows » FROM « it counts the
		// GBP line it no longer lists »: one GBP line and one bad amount into the EUR account.
		const { userId, eurId } = await seedEurOnlyUser('mixed-refused');
		const outcome = await postImport(userId, {
			csvFile: fileOf(
				['date,label,amount,currency', '2026-06-03,Shop,-4.20,GBP', '2026-06-04,X,abc,EUR'].join(
					'\n'
				)
			),
			accountId: eurId
		});
		// A run that imports nothing is a `fail(400)`: its summary sits under `data`.
		expect(outcome.status).toBe(400);
		const summary = (outcome.data as { importResult: unknown }).importResult as {
			importedRows: number;
			invalidRows: number;
			invalidRowDetails: unknown[];
			otherCurrencyRows: unknown;
		};
		expect(summary.importedRows).toBe(0);
		expect(summary.invalidRows).toBe(1);
		expect(summary.invalidRowDetails).toHaveLength(1);
		expect(summary.otherCurrencyRows).toEqual([{ currency: 'GBP', rows: 1 }]);
	});

	it('does the same on the designation door', async () => {
		// Headers no profile recognises, so the file is designated; `currency` still declares.
		const MIXED = [
			'poste_1,poste_2,poste_3,currency',
			'2026-06-03,Corner Shop,-4.20,GBP',
			'2026-06-04,Boulangerie,-2.10,EUR'
		].join('\n');
		const { userId, eurId } = await seedEurOnlyUser('mixed-columns');
		const body = new FormData();
		for (const [key, value] of Object.entries({
			csvFile: fileOf(MIXED),
			dateIndex: '0',
			labelIndex: '1',
			amountIndex: '2',
			remember: 'false',
			accountId: eurId
		}))
			body.set(key, value);
		const outcome = (await columnsActions.default!({
			locals: { user: { id: userId } },
			request: new Request('http://localhost/import/columns', { method: 'POST', body }),
			getClientAddress: () => `client-${userId}`
		} as unknown as Parameters<NonNullable<typeof columnsActions.default>>[0])) as ActionOutcome;
		const summary = outcome.importResult as {
			importedRows: number;
			invalidRowDetails: Array<{ fact: unknown }>;
			otherCurrencyRows: unknown;
		};
		expect(summary.importedRows).toBe(1);
		expect(summary.invalidRowDetails).toEqual([]);
		expect(summary.otherCurrencyRows).toEqual([{ currency: 'GBP', rows: 1 }]);
		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { currency: true }
		});
		expect(rows.map(({ currency }) => currency)).toEqual(['EUR']);
	});

	it('refuses on the designation door when the account keeps no row, writing nothing', async () => {
		// Final pass R1: the first parse kept the GBP row, the re-parse into EUR keeps none (its only
		// EUR row is a zero amount). Refused like any empty parse, no batch, no saved mapping.
		const MIXED = [
			'poste_1,poste_2,poste_3,currency',
			'2026-06-03,Corner Shop,-4.20,GBP',
			'2026-06-04,Boulangerie,0.00,EUR'
		].join('\n');
		const { userId, eurId } = await seedEurOnlyUser('mixed-empty');
		const body = new FormData();
		for (const [key, value] of Object.entries({
			csvFile: fileOf(MIXED),
			dateIndex: '0',
			labelIndex: '1',
			amountIndex: '2',
			remember: 'true',
			accountId: eurId
		}))
			body.set(key, value);
		const outcome = (await columnsActions.default!({
			locals: { user: { id: userId } },
			request: new Request('http://localhost/import/columns', { method: 'POST', body }),
			getClientAddress: () => `client-${userId}`
		} as unknown as Parameters<NonNullable<typeof columnsActions.default>>[0])) as ActionOutcome;
		expect(outcome.status).toBe(400);
		expect(await prisma.importBatch.count({ where: { userId } })).toBe(0);
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(0);
	});
});

/**
 * #1500, THROUGH THE ROUTE: a yen statement lands at the yen account's exponent. The figure is a
 * stored column, so db-smoke: a unit fake decides what `create` receives.
 */
describe('#1500 a statement in a currency without hundredths', () => {
	const YEN = ['date,label,amount,currency', '2026-06-03,Ramen,-1200,JPY'].join('\n');

	async function seedOnly(tag: string, exponent: number) {
		const user = await prisma.user.create({
			data: { email: `c1500-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		await resolveImportBucketAccount({
			userId: user.id,
			name: 'Compte yens',
			source: 'csv',
			denomination: { currency: 'JPY', exponent }
		});
		return user.id;
	}

	async function storedRows(userId: string) {
		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { amountCents: true, currency: true, exponent: true }
		});
		return rows.map(({ amountCents, currency, exponent }) => ({
			amountCents: Number(amountCents),
			currency,
			exponent
		}));
	}

	// Breaks: reading the cell in hundredths stores 120000 at exponent 0, 1200.00 shown as 120 000 ¥.
	it('stores 1200 yen as 1200 at exponent 0', async () => {
		const userId = await seedOnly('yen', 0);
		expect(await storedRows(userId)).toEqual([]);
		const imported = await postImport(userId, { csvFile: fileOf(YEN) });
		expect(imported.status ?? 200).toBe(200);
		expect(await storedRows(userId)).toEqual([{ amountCents: 1200, currency: 'JPY', exponent: 0 }]);
	});

	// An account stored at exponent 2 before #1451: the same value, ×100, never 12.00 yen.
	it('stores 1200 yen as 120000 in a yen account stored at exponent 2', async () => {
		const userId = await seedOnly('legacy', 2);
		await postImport(userId, { csvFile: fileOf(YEN) });
		expect(await storedRows(userId)).toEqual([
			{ amountCents: 120000, currency: 'JPY', exponent: 2 }
		]);
	});

	// No currency column: read at the account's exponent, which the route passes once it knows it.
	// Breaks: read in hundredths, « 12,30 » parses and makes the whole write fail at the exact
	// conversion, so the yen row beside it is lost too; at 0 it is refused on its own row.
	it('reads an undeclared statement at the yen account exponent', async () => {
		const userId = await seedOnly('undeclared', 0);
		await postImport(userId, {
			csvFile: fileOf(
				['date;label;amount', '2026-06-03;Ramen;-1200', '2026-06-04;Sushi;-12,30'].join('\n')
			)
		});
		expect(await storedRows(userId)).toEqual([{ amountCents: 1200, currency: 'JPY', exponent: 0 }]);
	});
});

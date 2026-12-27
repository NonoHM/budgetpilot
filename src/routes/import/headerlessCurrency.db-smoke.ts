import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { resolveImportBucketAccount } from '$lib/server/import/persist';
import { createStatementAccount } from '$lib/server/accounts/service';
import { refusalLabel } from '$lib/i18n/refusalLabel';
import * as m from '$lib/paraglide/messages';
import { actions as columnsActions } from './columns/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1213: A HEADERLESS FILE DECLARES ITS CURRENCY THROUGH A COLUMN THE MEMBER DESIGNATES.
 *
 * Owner ruling of 2026-11-04, options 3 and 2 together: a « Currency » role on the headerless
 * designation screen, and an undesignated column whose every non-empty value is an ISO 4217 code
 * makes the door ASK rather than file the rows under the account's currency.
 *
 * Measured before the fix (by reading, the issue's reproduction): the USD file below, posted with
 * `hasHeaderRow=false` into a EUR account, imported two EUR rows and refused nothing.
 *
 * Through the REAL route action, against a real engine: the figure is stored rows, which a fake
 * would decide for itself.
 */

/** The issue's reproduction: column 4 reads USD on every row, and line 1 is a transaction. */
const HEADERLESS_USD = ['2026-06-01;CB A;-10.00;USD', '2026-06-02;CB B;-20.00;USD'].join('\n');
/** The same shape declaring EUR, so a designated column can be compared with a USD account. */
const HEADERLESS_EUR = ['2026-06-01;CB A;-10.00;EUR', '2026-06-02;CB B;-20.00;EUR'].join('\n');
/** The calibration: no column of codes at all, so there is nothing to ask. */
const HEADERLESS_NO_CODES = ['2026-06-01;CB A;-10.00;X1', '2026-06-02;CB B;-20.00;X2'].join('\n');

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

type ActionOutcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function postColumns(userId: string, fields: Record<string, string | File>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	const event = requestEvent({
		locals: { user: { id: userId } },
		request: new Request('http://localhost/import/columns', { method: 'POST', body }),
		// One address per user: the import limiter counts per address too.
		getClientAddress: () => `client-${userId}`
	});
	return (await columnsActions.default!(event)) as ActionOutcome;
}

/** The headerless designation every test posts, with the fields a test adds or overrides. */
function headerless(text: string, accountId: string, extra: Record<string, string> = {}) {
	return {
		csvFile: fileOf(text),
		hasHeaderRow: 'false',
		dateIndex: '0',
		labelIndex: '1',
		amountIndex: '2',
		remember: 'false',
		accountId,
		...extra
	};
}

async function seedUser(tag: string) {
	const user = await prisma.user.create({
		data: { email: `hl-ccy-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	// The account bank sync creates, as in `declaredCurrency.db-smoke.ts`.
	const usd = await resolveImportBucketAccount({
		userId: user.id,
		name: 'Checking USD',
		source: 'enablebanking',
		denomination: { currency: 'USD', exponent: 2 },
		providerAccountId: `uid-${tag}-usd`,
		providerCashAccountType: 'CACC'
	});
	const eur = await createStatementAccount({ userId: user.id, name: 'Compte courant' });
	return { userId: user.id, usdId: usd.accountId, eurId: eur.id };
}

async function storedCurrencies(userId: string) {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		select: { currency: true },
		orderBy: { label: 'asc' }
	});
	return rows.map((row) => row.currency);
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'b2'.repeat(32);
});

describe('#1213: a headerless file declares its currency through a designated column', () => {
	/** Separates « asked » from « filed as EUR in silence », the issue's measured case (2 EUR rows). */
	it('an undesignated column of currency codes is asked, and nothing is written', async () => {
		expect.assertions(3);
		const { userId, eurId } = await seedUser('ask');
		const asked = await postColumns(userId, headerless(HEADERLESS_USD, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.status).toBe(400);
		expect(asked.data?.keepDesignation).toBe(true);
	});

	/** The ask is the member's sentence, naming the column by its position, compared whole. */
	it('the ask names the column in plain words', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('ask-sentence');
		const asked = await postColumns(userId, headerless(HEADERLESS_USD, eurId));
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/**
	 * The designated column IS the file's declaration: EUR into the USD account is refused with
	 * #600's sentence. Separates « the role reaches the comparison » from « the role is read and
	 * dropped », which would import two USD rows.
	 */
	it('a designated column declaring EUR is refused into the USD account', async () => {
		expect.assertions(3);
		const { userId, usdId } = await seedUser('designated-refused');
		const refused = await postColumns(
			userId,
			headerless(HEADERLESS_EUR, usdId, { currencyIndex: '3' })
		);
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.status).toBe(400);
		expect(refused.data?.error).toBe(
			refusalLabel({ code: 'declared-currency-mismatch', declared: 'EUR', destination: 'USD' })
		);
	});

	/** The calibration of the one above: the same designation into EUR imports, stored EUR. */
	it('a designated column declaring EUR imports into the EUR account', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('designated-ok');
		const accepted = await postColumns(
			userId,
			headerless(HEADERLESS_EUR, eurId, { currencyIndex: '3' })
		);
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/** A designated USD column is never stored as EUR: every row is refused, nothing written. */
	it('a designated column declaring USD writes nothing into the EUR account', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('designated-usd');
		const refused = await postColumns(
			userId,
			headerless(HEADERLESS_USD, eurId, { currencyIndex: '3' })
		);
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.status).toBe(400);
	});

	/** The member's answer « not a currency » is honoured: the account's currency applies. */
	it('a column declined as « not a currency » imports under the account', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('declined');
		const accepted = await postColumns(
			userId,
			headerless(HEADERLESS_USD, eurId, { currencyIndex: 'none' })
		);
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/** Calibration: a headerless file with no column of codes has nothing to ask and imports. */
	it('calibration: no column of codes imports as before', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('calibrate');
		const accepted = await postColumns(userId, headerless(HEADERLESS_NO_CODES, eurId));
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/**
	 * ASVS v5.0.0-2.2.1: the posted index is validated positively, never coerced. The REASON is
	 * asserted, because the ask answers 400 too (note pass P6): posted on the code-free file, a door
	 * that skipped this validation would import, and on the USD file it would ask.
	 */
	it.each([
		['3abc', 'not an integer'],
		['9', 'out of range'],
		['2', 'the amount column'],
		['-1', 'negative']
	])('currencyIndex %j (%s) is refused as an invalid designation', async (value) => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser(`hostile-${value}`);
		const refused = await postColumns(
			userId,
			headerless(HEADERLESS_NO_CODES, eurId, { currencyIndex: value })
		);
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.data?.error).toBe(m.import_columns_error_invalid_designation());
	});

	/** An empty field is no answer: the column is asked, not declined. */
	it('an empty currencyIndex is no answer, so the column is asked', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('empty');
		const asked = await postColumns(
			userId,
			headerless(HEADERLESS_USD, eurId, { currencyIndex: '' })
		);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/**
	 * Decided in the PR (note pass P7, reversible): only the Currency role answers. A column of codes
	 * the member gave to Category is still asked, because a category named USD says nothing about
	 * the amounts' unit.
	 */
	it('a column of codes designated as Category is still asked', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('as-category');
		const asked = await postColumns(
			userId,
			headerless(HEADERLESS_USD, eurId, { categoryIndex: '3' })
		);
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/**
	 * Note pass P4a: `currencyOfCell` upper-cases, so a column of ordinary lowercase words that
	 * happen to spell codes (`all`, `top`, `try`) would be asked for no reason. A code is written in
	 * capitals; this column is not one, and imports.
	 */
	it('a column of lowercase words that spell codes is not asked', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('lowercase');
		const words = ['2026-06-01;CB A;-10.00;all', '2026-06-02;CB B;-20.00;top'].join('\n');
		const accepted = await postColumns(userId, headerless(words, eurId));
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/**
	 * Code pass A, finding 2: a cell holding only a zero-width space is BLANK, as `currencyOfCell`
	 * reads it. Counted as filled, it hid the column from the detector and the rows were stored EUR.
	 * Built with `fromCharCode` so the source carries no invisible character.
	 */
	it('a zero-width-space cell is blank, so the column is still asked', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('zero-width');
		const zeroWidth = String.fromCharCode(0x200b);
		const text = ['2026-06-01;CB A;-10.00;USD', `2026-06-02;CB B;-20.00;${zeroWidth}`].join('\n');
		const asked = await postColumns(userId, headerless(text, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});
});

/**
 * #1262 (option 1, ruled by #1454): A FILE WITH A HEADER ROW DECLARES ITS CURRENCY THROUGH A
 * DESIGNATED COLUMN TOO.
 *
 * Measured before the fix (by reading, the issue's reproduction): the `Ccy` file below, designated
 * with a header row into a EUR account, imported two EUR rows and refused nothing, because only a
 * header named `currency` or `devise` declared.
 */
const HEADED_USD = [
	'date;label;amount;Ccy',
	'2026-06-01;CB A;-10.00;USD',
	'2026-06-02;CB B;-20.00;USD'
].join('\n');
const HEADED_EUR = [
	'date;label;amount;Ccy',
	'2026-06-01;CB A;-10.00;EUR',
	'2026-06-02;CB B;-20.00;EUR'
].join('\n');

const NOTES_ENDING_IN_A_CODE = [
	'2026-06-01;CB A;-10.00;resto',
	'2026-06-02;CB B;-20.00;cadeau',
	'2026-06-03;CB C;-30.00;EUR'
].join('\n');
const TITLE_EUR_HEADER_USD = [
	'Statement;June;Compte courant (EUR)',
	'date;label;Amount (USD)',
	'2026-06-01;CB A;-10.00',
	'2026-06-02;CB B;-20.00'
].join('\n');

/** Row 1 declares EUR by name; row 2 declares nothing and carries USD under a name nobody reads. */
const PARTLY_DECLARED = [
	'date;label;amount;currency;Ccy',
	'2026-06-01;CB A;-10.00;EUR;EUR',
	'2026-06-02;CB B;-20.00;;USD'
].join('\n');

function headed(text: string, accountId: string, extra: Record<string, string> = {}) {
	return { ...headerless(text, accountId, extra), hasHeaderRow: 'true', ...extra };
}

describe('#1262: a file with a header row declares its currency through a designated column', () => {
	/** The issue's measured case: two EUR rows in silence. Now asked, nothing written. */
	it('an undesignated column of codes under an unlisted header is asked', async () => {
		expect.assertions(3);
		const { userId, eurId } = await seedUser('h-ask');
		const asked = await postColumns(userId, headed(HEADED_USD, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
		expect(asked.data?.keepDesignation).toBe(true);
	});

	/** Line 1 is a header: its `Ccy` is not a code, so it does not hide the column from the detector. */
	it('a designated column declaring USD is refused into the EUR account, naming USD', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('h-usd');
		const refused = await postColumns(userId, headed(HEADED_USD, eurId, { currencyIndex: '3' }));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.data?.declaredCurrency).toBe('USD');
	});

	it('a designated column declaring USD imports into the USD account', async () => {
		expect.assertions(2);
		const { userId, usdId } = await seedUser('h-usd-ok');
		const accepted = await postColumns(userId, headed(HEADED_USD, usdId, { currencyIndex: '3' }));
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['USD', 'USD']);
	});

	it('a column declined as « not a currency » imports under the account', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('h-declined');
		const accepted = await postColumns(
			userId,
			headed(HEADED_EUR, eurId, { currencyIndex: 'none' })
		);
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/**
	 * A header the import already reads (`currency`) declares by name, whatever is posted: declining
	 * it never files USD rows as EUR. Separates « the name still declares » from « none overrides it ».
	 */
	it('« none » does not silence a column named currency', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('h-named');
		const named = HEADED_USD.replace('Ccy', 'currency');
		const refused = await postColumns(userId, headed(named, eurId, { currencyIndex: 'none' }));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.data?.declaredCurrency).toBe('USD');
	});

	/** A named column is the declaration already: nothing to ask, so the account step answers. */
	it('a column named currency is not asked', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('h-named-ask');
		const named = HEADED_USD.replace('Ccy', 'currency');
		const refused = await postColumns(userId, headed(named, eurId));
		expect(refused.data?.declaredCurrency).toBe('USD');
	});

	/**
	 * The stored mapping carries no currency (`DESIGNATION_ROLES`), so a mapping remembered from a
	 * designation that needed one would file the next statement of this shape under the account's
	 * currency in silence. Not remembered.
	 */
	it('a designation with a currency column is not remembered', async () => {
		expect.assertions(2);
		const { userId, usdId } = await seedUser('h-remember');
		const accepted = await postColumns(userId, {
			...headed(HEADED_USD, usdId, { currencyIndex: '3' }),
			remember: 'true'
		});
		expect(accepted.status).toBeUndefined();
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(0);
	});

	/**
	 * Security review: a header named `__proto__` designated as the currency was read off the plain
	 * object's prototype, not the cell, and the request ended in a 500. A record has no prototype.
	 */
	it('a currency column headed __proto__ is read as its cells', async () => {
		expect.assertions(2);
		const { userId, usdId } = await seedUser('h-proto');
		const proto = HEADED_USD.replace('Ccy', '__proto__');
		const accepted = await postColumns(userId, headed(proto, usdId, { currencyIndex: '3' }));
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['USD', 'USD']);
	});

	/**
	 * Contradiction pass F1: a decline is not remembered either. Remembered, the next statement of
	 * this shape reading USD went through `/import` on the stored mapping and was stored as EUR.
	 */
	it('a declined currency column is not remembered', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('h-remember-none');
		await postColumns(userId, {
			...headed(HEADED_EUR, eurId, { currencyIndex: 'none' }),
			remember: 'true'
		});
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(0);
	});

	/**
	 * Contradiction pass F2: a column the import reads by name (`currency`) declares on every later
	 * file, so its designation is remembered as before #1262.
	 */
	it('a file declaring by a named currency column is remembered', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('h-remember-named');
		await postColumns(userId, {
			...headed(HEADED_EUR.replace('Ccy', 'currency'), eurId),
			remember: 'true'
		});
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(1);
	});
});

/**
 * #1601: ONE RULE FOR BOTH DOORS. `/import` and `/import/columns` read the columns to ask about from
 * the same parse summary field, so a column one of them asks is asked by the other.
 */
describe('#1601: which unanswered column of codes is asked', () => {
	/**
	 * Item 1: line 1 switched to data turned `Ccy` into a value, which hid the column. Measured before
	 * the fix: two EUR rows stored from this USD file.
	 */
	it('a header line read as data does not hide the column', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('line-one-data');
		const asked = await postColumns(userId, headerless(HEADED_USD, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/** A title line above the header: two leading lines that hold no code, not one. */
	it('nor do a title line and a header line', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('title-line');
		const asked = await postColumns(userId, headerless(`Statement;;;\n${HEADED_USD}`, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/** The title line read as the headers: the real header line is then the first « data » line. */
	it.each([
		['one title line', 'Statement;Bank;2026;June\n'],
		['a second one holding a date', 'Statement;Bank;2026;June\nClosed on;2026-06-30;;today\n']
	])('nor does a header line under a title read as headers (%s)', async (tag, title) => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser(`title-as-header-${tag.length}`);
		const asked = await postColumns(userId, headed(`${title}${HEADED_USD}`, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/**
	 * `Amount (USD)` declares USD whichever answer line 1 gets, on line 1 or under a title line. The
	 * answer to line 1 used to erase it: two EUR rows stored.
	 */
	it.each([
		['line 1 as data', '', 'false'],
		['under a title line, line 1 as data', 'Statement;;\n', 'false'],
		['under a title line holding a year, line 1 as data', 'Statement;Bank;2026\n', 'false'],
		['under a title line, line 1 as headers', 'Statement;Bank;2026\n', 'true'],
		['line 1 as headers', '', 'true']
	])(
		'an amount header declaring USD is refused into EUR (%s)',
		async (tag, title, hasHeaderRow) => {
			expect.assertions(2);
			const { userId, eurId } = await seedUser(`amount-${tag.replace(/\W+/g, '-')}`);
			const text = `${title}date;label;Amount (USD)\n2026-06-01;CB A;-10.00\n2026-06-02;CB B;-20.00`;
			const refused = await postColumns(userId, headerless(text, eurId, { hasHeaderRow }));
			expect(await storedCurrencies(userId)).toEqual([]);
			expect(refused.data?.declaredCurrency).toBe('USD');
		}
	);

	/** The line is above the data, so what its cells hold does not matter: a code included. */
	it('nor does a title line that itself holds a code', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('title-code');
		const text = `Statement;June;2026;USD\n${HEADED_USD}`;
		const asked = await postColumns(userId, headerless(text, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/** A title code is not a row's code either: the column repeats the account's currency. */
	it('a title line holding another code asks nothing about a column of the account currency', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('title-other-code');
		const accepted = await postColumns(
			userId,
			headerless(`Statement;June;2026;USD\n${HEADED_EUR}`, eurId)
		);
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/** Every line is a transaction, so no note is « above the data » and the words rule it out. */
	it('notes whose last one spells a code are not asked about', async () => {
		expect.assertions(2);
		const { userId, usdId } = await seedUser('notes');
		const accepted = await postColumns(userId, headerless(NOTES_ENDING_IN_A_CODE, usdId));
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['USD', 'USD', 'USD']);
	});

	/** An amount cell among the data is one row's, never the file's: that row alone is refused. */
	it.each([
		['a row', 'true', '2026-06-03;Hotel;-45.00 (USD);EUR'],
		['a footer', 'true', ';;Total (all);'],
		['a row, line 1 as data', 'false', '2026-06-03;Hotel;-45.00 (USD);EUR'],
		['a footer, line 1 as data', 'false', ';;Total (all);']
	])('an amount cell naming a currency on %s declares nothing', async (tag, hasHeaderRow, line) => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser(`cell-${tag.replace(/\W+/g, '-')}`);
		const accepted = await postColumns(
			userId,
			headerless(`${HEADED_EUR}\n${line}`, eurId, { hasHeaderRow })
		);
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/** Two lines above the data name a currency: the header, nearest to the data, is the column's. */
	it.each(['true', 'false'])(
		'the amount header outranks a title line naming another currency (header row: %s)',
		async (hasHeaderRow) => {
			expect.assertions(2);
			const { userId, eurId } = await seedUser(`nearest-${hasHeaderRow}`);
			const refused = await postColumns(
				userId,
				headerless(TITLE_EUR_HEADER_USD, eurId, { hasHeaderRow })
			);
			expect(await storedCurrencies(userId)).toEqual([]);
			expect(refused.data?.declaredCurrency).toBe('USD');
		}
	);

	/** The name declares nothing once line 1 is data, so `currency` is asked like any other. */
	it('nor does a header line reading « currency »', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('line-one-named');
		const asked = await postColumns(
			userId,
			headerless(HEADED_USD.replace('Ccy', 'currency'), eurId)
		);
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/**
	 * Item 5: a column that only repeats the account's currency has one possible answer, which could
	 * not change a stored row. The third case separates « codes » from « cells »: `Ccy` on a line 1
	 * read as data is no code, so it is no other currency.
	 */
	it.each([
		['headed', () => headed(HEADED_EUR, '')],
		['headerless', () => headerless(HEADERLESS_EUR, '')],
		['header line read as data', () => headerless(HEADED_EUR, '')]
	])('a column repeating the account currency is not asked (%s)', async (tag, fields) => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser(`repeats-${tag.replaceAll(' ', '-')}`);
		const accepted = await postColumns(userId, { ...fields(), accountId: eurId });
		expect(accepted.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	/** One foreign code among the account's own is enough: every value is read, not the first. */
	it('a column mixing the account currency and another is asked', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('mixed');
		const asked = await postColumns(userId, headed(HEADED_EUR.replace(/EUR$/, 'USD'), eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 4 }));
	});

	/** The #1591 ruling, now at this door too: every row declares EUR, by a column or the amount. */
	it.each([
		['column', 'date;label;amount;currency;Original Currency', 'EUR;USD'],
		['amount', 'date;label;Amount (EUR);note;Original Currency', 'x1;USD']
	])(
		'a file declaring by its %s name is not asked about an extra column',
		async (tag, head, end) => {
			expect.assertions(2);
			const { userId, eurId } = await seedUser(`declares-${tag}`);
			const text = [head, `2026-06-01;CB A;-10.00;${end}`, `2026-06-02;CB B;-20.00;${end}`];
			const accepted = await postColumns(userId, headed(text.join('\n'), eurId));
			expect(accepted.status).toBeUndefined();
			expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
		}
	);

	/** A row whose `currency` is blank declares nothing, so its other code is still a question. */
	it('a row the named column leaves blank is still asked about', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('declares-part');
		const asked = await postColumns(userId, headed(PARTLY_DECLARED, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(asked.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 5 }));
	});
});

/**
 * #1263 and #1424: A FILE WHOSE EVERY ROW IS REFUSED FOR ONE REASON IS TOLD THAT REASON, in the
 * headline, not « No valid transactions to import ».
 */
describe('#1263 #1424: every row refused for one reason names it', () => {
	it('names the unsupported currency', async () => {
		expect.assertions(2);
		const { userId, eurId } = await seedUser('one-reason');
		const xyz = HEADED_USD.replace(/USD/g, 'XYZ').replace('Ccy', 'currency');
		const refused = await postColumns(userId, headed(xyz, eurId));
		expect(await storedCurrencies(userId)).toEqual([]);
		expect(refused.data?.error).toBe(
			m.import_error_every_row_refused({
				reason: refusalLabel({ code: 'unsupported-currency', currency: 'XYZ' })
			})
		);
	});

	/** Calibration: two different reasons keep the general sentence. */
	it('calibration: two reasons keep the general sentence', async () => {
		expect.assertions(1);
		const { userId, eurId } = await seedUser('two-reasons');
		const text = [
			'date;label;amount;currency',
			'2026-06-01;CB A;-10.00;XYZ',
			'nope;CB B;-20.00;EUR'
		].join('\n');
		const refused = await postColumns(userId, headed(text, eurId));
		expect(refused.data?.error).toBe(m.import_error_no_valid_transactions());
	});
});

/**
 * #1500 on `/import/columns`: a file declaring no currency is read at the chosen account's
 * exponent. Breaks: read in hundredths, « 12,30 » parses and the exact conversion into a yen
 * account fails the whole write, so the yen row beside it is lost too.
 */
describe('#1500 an undeclared file into a yen account, through the designation route', () => {
	it('keeps the whole-yen row and refuses the one with cents on its own row', async () => {
		const user = await prisma.user.create({
			data: { email: `c1500-cols-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		const yen = await resolveImportBucketAccount({
			userId: user.id,
			name: 'Compte yens',
			source: 'csv',
			denomination: { currency: 'JPY', exponent: 0 }
		});
		await postColumns(
			user.id,
			headerless(['2026-06-03;Ramen;-1200', '2026-06-04;Sushi;-12,30'].join('\n'), yen.accountId)
		);
		const rows = await prisma.transaction.findMany({
			where: { userId: user.id },
			select: { amountCents: true, exponent: true }
		});
		expect(rows.map((row) => [Number(row.amountCents), row.exponent])).toEqual([[1200, 0]]);
	});
});

/**
 * #1500 second contradiction pass F3: every cell has three decimals, so a parse in hundredths keeps
 * no row. The designation route used to judge the file on that parse, before the account resolved,
 * and answered « no valid transactions » for a file every row of which is a valid dinar amount.
 */
describe('#1500 an undeclared three-decimal file into a dinar account, through the designation route', () => {
	it('reads every row at the account exponent before judging the file empty', async () => {
		const user = await prisma.user.create({
			data: { email: `c1500-kwd-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		});
		const kwd = await resolveImportBucketAccount({
			userId: user.id,
			name: 'Compte dinars',
			source: 'csv',
			denomination: { currency: 'KWD', exponent: 3 }
		});
		await postColumns(
			user.id,
			headerless(['2026-06-03;Taxi;-12,500', '2026-06-04;Cafe;-0,750'].join('\n'), kwd.accountId)
		);
		const rows = await prisma.transaction.findMany({
			where: { userId: user.id },
			orderBy: { date: 'asc' },
			select: { amountCents: true, exponent: true }
		});
		expect(rows.map((row) => [Number(row.amountCents), row.exponent])).toEqual([
			[12500, 3],
			[750, 3]
		]);
	});
});

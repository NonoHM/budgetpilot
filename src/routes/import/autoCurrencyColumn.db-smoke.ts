import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { answerKeyFor } from '$lib/server/import/answerBinding';
import { createStatementAccount } from '$lib/server/accounts/service';
import * as m from '$lib/paraglide/messages';
import { MAISON_V3_HEADER } from '$lib/server/import/profiles/maison-v3';
import { actions as importActions } from './+page.server';
import { actions as columnsActions } from './columns/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1591: A RECOGNISED FILE WITH A CURRENCY COLUMN THE IMPORT DOES NOT READ BY NAME.
 *
 * `/import` imports a file the generic profile (or a remembered mapping) recognises without the
 * designation screen, so the detector that screen asks from (#1262) was never consulted: a `Ccy`
 * column reading USD on every row landed in a EUR account as two EUR rows, in silence. Measured
 * before the fix by this file's first test: status 200, two stored rows, both `EUR`.
 *
 * Now the file is sent to the designation screen with the Currency row prefilled, and nothing is
 * written. The calibration: the same column reading the account's own currency imports as before,
 * because the answer could not change a stored row and asking every month would cost the member a
 * question with one possible answer.
 *
 * db-smoke because the figure is stored rows.
 */

const GENERIC_CCY = (code: string) =>
	[
		'date;label;amount;Ccy',
		`2026-06-01;CB A;-10.00;${code}`,
		`2026-06-02;CB B;-20.00;${code}`
	].join('\n');
/** Headers no profile recognises, so only a remembered mapping reads them. */
const OPAQUE = (code: string) =>
	[
		'poste_1;poste_2;poste_3;Ccy',
		`2026-06-01;CB A;-10.00;${code}`,
		`2026-06-02;CB B;-20.00;${code}`
	].join('\n');

type ActionOutcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

function requestOf(path: string, userId: string, fields: Record<string, string | File>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return requestEvent({
		locals: { user: { id: userId } },
		request: new Request(`http://localhost${path}`, { method: 'POST', body }),
		// One address per user: the import limiter counts per address too.
		getClientAddress: () => `client-${userId}`
	});
}

async function postImport(userId: string, text: string) {
	const file = fileOf(text);
	const event = requestOf('/import', userId, {
		csvFile: file,
		answersFor: await answerKeyFor(file)
	});
	return (await importActions.default!(
		event as unknown as Parameters<NonNullable<typeof importActions.default>>[0]
	)) as ActionOutcome;
}

async function seedUser(tag: string) {
	const user = await prisma.user.create({
		data: { email: `auto-ccy-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const eur = await createStatementAccount({ userId: user.id, name: 'Compte courant' });
	return { userId: user.id, eurId: eur.id };
}

async function storedCurrencies(userId: string) {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		select: { currency: true },
		orderBy: { label: 'asc' }
	});
	return rows.map((row) => row.currency);
}

/** The Currency row the designation payload prefills, and the roles it carries. */
function designatedOf(outcome: ActionOutcome) {
	const designation = outcome.data?.designation as
		{ proposals: { designated: Record<string, number | null> } } | undefined;
	return designation?.proposals.designated;
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c3'.repeat(32);
});

describe('/import, a recognised file with an unnamed currency column (#1591)', () => {
	it('sends a USD `Ccy` column bound for a EUR account to the designation screen, writing nothing', async () => {
		const { userId } = await seedUser('usd');
		const outcome = await postImport(userId, GENERIC_CCY('USD'));

		expect(outcome.status).toBe(400);
		expect(outcome.data?.askCurrency).toBe(true);
		expect(outcome.data?.error).toBe(m.import_error_currency_column_unread({ count: 4 }));
		expect(designatedOf(outcome)?.currency).toBe(3);
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	it('calibration: the same column reading the account currency imports as before', async () => {
		const { userId } = await seedUser('eur');
		const outcome = await postImport(userId, GENERIC_CCY('EUR'));

		expect(outcome.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	it('asks under a remembered mapping too, prefilled with its roles and the currency', async () => {
		const { userId, eurId } = await seedUser('mapped');
		// Remembered from a statement whose fourth column held no codes, as before #1262.
		const saved = (await columnsActions.default!(
			requestOf('/import/columns', userId, {
				csvFile: fileOf(OPAQUE('note')),
				hasHeaderRow: 'true',
				dateIndex: '0',
				labelIndex: '1',
				amountIndex: '2',
				accountId: eurId
			}) as unknown as Parameters<NonNullable<typeof columnsActions.default>>[0]
		)) as ActionOutcome;
		expect(saved.status).toBeUndefined();
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(1);
		await prisma.transaction.deleteMany({ where: { userId } });

		const outcome = await postImport(userId, OPAQUE('USD'));

		expect(outcome.status).toBe(400);
		expect(outcome.data?.askCurrency).toBe(true);
		expect(designatedOf(outcome)).toEqual({
			date: 0,
			label: 1,
			amount: 2,
			category: null,
			currency: 3
		});
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	/** Row 2's `currency` is blank, so it declares nothing: before #1601 it was stored as EUR. */
	it('asks about a row the named currency column leaves blank', async () => {
		const { userId } = await seedUser('partly');
		const outcome = await postImport(
			userId,
			[
				'date;label;amount;currency;Ccy',
				'2026-06-01;CB A;-10.00;EUR;EUR',
				'2026-06-02;CB B;-20.00;;USD'
			].join('\n')
		);

		expect(outcome.data?.askCurrency).toBe(true);
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	/**
	 * Other rows declare by name, so choosing `Original Currency` would refuse the rows whose two
	 * columns differ: prefilled under « Confirm it », one press lost three rows of four.
	 */
	it('prefills nothing, and says « choose », when other rows declare by name', async () => {
		const { userId } = await seedUser('partly-named');
		const outcome = await postImport(
			userId,
			[
				'date;label;amount;currency;Original Currency',
				'2026-06-01;CB A;-10.00;EUR;USD',
				'2026-06-02;CB B;-20.00;EUR;USD',
				'2026-06-03;CB C;-30.00;;USD',
				'2026-06-04;CB D;-40.00;EUR;EUR'
			].join('\n')
		);

		expect(outcome.data?.askCurrency).toBe(true);
		expect(outcome.data?.error).toBe(m.import_columns_error_currency_unanswered({ count: 5 }));
		expect(designatedOf(outcome)).toMatchObject({ date: 0, label: 1, amount: 2, currency: null });
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	/** #1601: which lines are above the data is one fact, whichever door reads the file. */
	it.each(['2026-06-03;Hotel;-45.00 (USD);EUR', ';;Total (all);'])(
		'imports the other rows beside « %s », which declares nothing for them',
		async (line) => {
			const { userId } = await seedUser('amount-cell');
			const outcome = await postImport(userId, `${GENERIC_CCY('EUR')}\n${line}`);
			expect(outcome.status).toBeUndefined();
			expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
		}
	);

	it.each([
		['a title line holding a code', `Statement;June;2026;USD\n${GENERIC_CCY('USD')}`, 3],
		[
			'notes whose last one spells a code',
			['2026-06-01;A;-1.00;resto', '2026-06-02;B;-2.00;cadeau', '2026-06-03;C;-3.00;EUR'].join(
				'\n'
			),
			null
		],
		[
			'a title line and an amount header naming two currencies',
			'Statement;June;Compte (EUR)\ndate;label;Amount (USD)\n2026-06-01;A;-1.00\n2026-06-02;B;-2.00',
			null
		]
	])('offers the screen the same Currency row under both answers: %s', async (_, text, column) => {
		const { userId } = await seedUser('both-answers');
		const outcome = await postImport(userId, text);
		const designation = outcome.data?.designation as {
			otherHeaderRowFacts: { proposals: { designated: { currency: number | null } } };
		};
		expect(designatedOf(outcome)?.currency).toBe(column);
		expect(designation.otherHeaderRowFacts.proposals.designated.currency).toBe(column);
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	/**
	 * #1601 item 2: our own export names its account in `compte`, and an account may be called USD.
	 * Read as a currency column, the file went to the designation screen, which knows no split.
	 */
	it('imports a maison v3 export whose account is named USD, with its split', async () => {
		const { userId, eurId } = await seedUser('maison-v3');
		await prisma.account.update({ where: { id: eurId, userId }, data: { name: 'USD' } });
		const outcome = await postImport(
			userId,
			[
				MAISON_V3_HEADER,
				'2026-06-01;CB A;Courses;-6.00;expense;;csv;-10.00;1/2;Courses;USD',
				'2026-06-01;CB A;Maison;-4.00;expense;;csv;-10.00;2/2;Courses;USD'
			].join('\n')
		);

		expect(outcome.data?.askCurrency).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR']);
		expect(await prisma.transactionSplit.count({ where: { transaction: { userId } } })).toBe(2);
	});
});

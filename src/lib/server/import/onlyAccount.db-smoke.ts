import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveStatementAccount } from './sourceSignature';
import { isVerifiedIban } from './discriminant';
import { MAISON_V3_HEADER } from './profiles/maison-v3';
import type { ParsedCsvRow } from './types';

/**
 * #1370: the only account is filled in ONLY when every column of the file that carries a value is
 * one the app names (date, label, amount), and the member has held exactly one statement account.
 *
 * An allow-list on COLUMNS, and the reason is recorded on the issue: the first ruling read « no cell
 * of identifier grammar », and the contradiction pass found that the grammar, built to avoid false
 * positives on rank 1, misses masked, alphanumeric, punctuated and named account columns. Each of
 * those would have filed another account's statement into the only one behind a true hint.
 *
 * Against a real engine: the resolver reads the account and memory tables, scoped by `userId`.
 */

const createdUserIds: string[] = [];

async function freshUser(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `only-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

function account(
	userId: string,
	name: string,
	discriminant: string | null = null,
	archivedAt: Date | null = null
) {
	return prisma.account.create({
		data: { userId, name, currency: 'EUR', exponent: 2, source: 'csv', discriminant, archivedAt },
		select: { id: true, name: true, source: true, archivedAt: true, discriminant: true }
	});
}

const rows = (header: string[], ...data: string[][]): ParsedCsvRow[] => [
	{ cells: header, line: 1 },
	...data.map((cells, index) => ({ cells, line: index + 2 }))
];

/** Every column named by the app: the only state that fills in. */
const NAMED = rows(
	['date', 'label', 'amount'],
	['2026-08-01', 'CARD GROCER', '-32,10'],
	['2026-08-02', 'SALARY', '1850,00']
);

/** An extra column, whatever it holds. */
const withColumn = (header: string, ...cells: string[]) =>
	rows(
		['date', 'label', 'amount', header],
		...cells.map((cell, index) => [`2026-08-0${index + 1}`, `ROW ${index}`, '-1,00', cell])
	);

/** The issue's own case, with the published French example IBAN, on every row but one (#1252). */
const OTHER_IBAN = 'FR7630006000011234567890189';

const resolve = (
	userId: string,
	file: ParsedCsvRow[],
	accounts: Awaited<ReturnType<typeof account>>[]
) => resolveStatementAccount({ userId, rows: file, accounts, hasHeaderRow: true });

const ASKED = { rank: 3, kind: 'unknown', fileNamesAccount: false };

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

describe('#1370: the only account, filled in only when every column is one the app names', () => {
	it('fills in the only account for a file of date, label and amount', async () => {
		// SEPARATES: the one state that fills FROM « asked as today ».
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		expect(await resolve(userId, NAMED, [only])).toStrictEqual({
			rank: 3,
			kind: 'only',
			accountId: only.id
		});
	});

	it('fills in when the only extra column is empty, as a trailing delimiter leaves it', async () => {
		// SEPARATES: « a column carrying no value names nothing » FROM « any extra column asks ».
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		const trailing = rows(
			['date', 'label', 'amount', ''],
			['2026-08-01', 'CARD GROCER', '-32,10', ''],
			['2026-08-02', 'SALARY', '1850,00', ' ']
		);
		expect(await resolve(userId, trailing, [only])).toHaveProperty('kind', 'only');
	});

	it('asks when data rows run past the header with an account in the extra cell', async () => {
		// SEPARATES: « every cell read, whatever the row's width » FROM « the header's width only »,
		// which `importColumnCells` uses (narrow contradiction pass).
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		const wider = rows(
			['date', 'label', 'amount'],
			['2026-08-01', 'CARD GROCER', '-32,10', 'Livret A'],
			['2026-08-02', 'SALARY', '1850,00', 'Livret A']
		);
		expect(await resolve(userId, wider, [only])).toStrictEqual(ASKED);
	});

	it('asks when an empty column names an account in its header', async () => {
		// SEPARATES: « an empty column is exempt only with a blank header » FROM « any empty column ».
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		const headed = rows(
			['date', 'label', 'amount', OTHER_IBAN],
			['2026-08-01', 'CARD GROCER', '-32,10', ''],
			['2026-08-02', 'SALARY', '1850,00', '']
		);
		expect(await resolve(userId, headed, [only])).toStrictEqual(ASKED);
	});

	it('asks when the one statement account held is archived', async () => {
		// SEPARATES: « no live destination » FROM a fill-in into an account that cannot receive.
		const userId = await freshUser();
		await account(userId, 'Old savings', '9032', new Date('2026-01-01'));
		expect(await resolve(userId, NAMED, [])).toStrictEqual(ASKED);
	});

	it('the fixture IBAN is a verified one, so the sparse case is the case its name says', () => {
		expect(isVerifiedIban(OTHER_IBAN)).toBe(true);
	});

	it.each([
		['a sparse column with another IBAN', withColumn('account', OTHER_IBAN, '', OTHER_IBAN)],
		['a masked number', withColumn('account', '****9032', '****9032')],
		['an alphanumeric BBAN', withColumn('compte', '1234567A020', '1234567A020')],
		['a punctuated number', withColumn('account', '123-4567890-12', '123-4567890-12')],
		['an Excel-marked number', withColumn('account', "'00012345678", "'00012345678")],
		['an account named by name', withColumn('compte', 'Livret A', 'Livret A')],
		['a category column', withColumn('category', 'Food', 'Salary')]
	])('asks for a file with %s', async (_, file) => {
		// SEPARATES: « every column named » FROM « no cell of identifier grammar », the refuted
		// first rule: each of these but the IBAN passed that grammar as silent.
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		expect(await resolve(userId, file, [only])).toStrictEqual(ASKED);
	});

	it('asks for a Maison V3 export naming an account the member does not hold', async () => {
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		const header = MAISON_V3_HEADER.split(';');
		const line = (compte: string) => header.map((_, i) => (i === header.length - 1 ? compte : ''));
		const resolution = await resolve(userId, rows(header, line('Savings'), line('')), [only]);
		expect(resolution).not.toHaveProperty('kind', 'only');
	});

	it('asks for a headerless file, whose label column the app cannot name', async () => {
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		const headerless = NAMED.slice(1).map((row, index) => ({ ...row, line: index + 1 }));
		expect(
			await resolveStatementAccount({
				userId,
				rows: headerless,
				accounts: [only],
				hasHeaderRow: false
			})
		).toStrictEqual(ASKED);
	});

	it('asks when the member holds two destinations', async () => {
		const userId = await freshUser();
		const a = await account(userId, 'Current account', '4417');
		const b = await account(userId, 'Savings', '9032');
		expect(await resolve(userId, NAMED, [a, b])).toStrictEqual(ASKED);
	});

	it('asks when the member also holds an archived statement account', async () => {
		// SEPARATES: « the only account the member ever had » FROM « the only one still open »: a
		// statement of the archived account would land in the live one behind a true hint.
		const userId = await freshUser();
		const live = await account(userId, 'Current account', '4417');
		await account(userId, 'Old savings', '9032', new Date('2026-01-01'));
		expect(await resolve(userId, NAMED, [live])).toStrictEqual(ASKED);
	});

	it('counts only the caller’s own accounts', async () => {
		// SEPARATES: the count scoped by `userId` FROM a count over every member.
		const other = await freshUser();
		await account(other, 'Someone else', '1111');
		const userId = await freshUser();
		const only = await account(userId, 'Current account', '4417');
		expect(await resolve(userId, NAMED, [only])).toHaveProperty('kind', 'only');
	});
});

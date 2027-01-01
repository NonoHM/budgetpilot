import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { normalizeForMatch } from '$lib/domain/normalize';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { searchTransactions } from '$lib/server/search/search';
import { hasPendingSearchTexts, runSearchTextBackfill } from './searchTextBackfill';
import { foldForSearch } from './searchText';
import { resolveTransactionScope } from './scope';

/**
 * #1904: the engine finds the words of a search itself, in `Transaction.labelFolded`. Three engines
 * compare text in three ways, so each pair below is judged against the JavaScript rule the search has
 * always had, spelled out here and not imported from the code under test.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const provider = resolveDatabaseProvider(process.env);
const suffix = `${process.pid}-${Date.now()}`;

const LABELS = [
	'CB CARREFOUR MARKET 1234',
	'Café de la Gare',
	'CAFE\u0301 DECOMPOSED',
	'  padded with spaces  ',
	'\ttab before',
	'100% REMBOURSE',
	'100 euros',
	'PAY_PAL EUROPE',
	'PAYXPAL EUROPE',
	'C:\\TEMP',
	'C:/TEMP',
	'a*b?c[d]',
	'O\'BRIEN "quoted" -- ;',
	'Straße 12',
	'STRASSE 12',
	'œuvre',
	'oeuvre',
	'İSTANBUL',
	'ISTANBUL',
	'\u212Aelvin',
	'ſoft',
	'Оплата ЖКХ',
	'家賃 12月',
	'🎉 fête',
	'🎂 fête',
	'한국',
	'€ 12,50',
	`${'long '.repeat(300)}end`
];
const QUERIES = [
	'carrefour',
	'CARREFOUR market',
	'cafe',
	'CAFÉ',
	'gare',
	'padded',
	'spaces',
	'tab',
	'100%',
	'%',
	'_',
	'pay_pal',
	'\\',
	'c:\\t',
	'c:/t',
	'*',
	'?c[',
	"'",
	'"quoted" --',
	'ss',
	'ß',
	'oe',
	'œ',
	'istanbul',
	'kelvin',
	'soft',
	'ſ',
	'жкх',
	'家賃',
	'🎉',
	'한',
	'€',
	'\u0301',
	'long end',
	'nothing here'
];

let userId: string;
let otherId: string;
let categoryId: string;
let accountId: string;

async function member(name: string) {
	const user = await prisma.user.create({
		data: { email: `search-text-${name}-${suffix}@example.test`, passwordHash: 'hash' }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Search text', nameKey: `search-text-${name}-${suffix}` }
	});
	const account = await prisma.account.create({
		data: {
			userId: user.id,
			name: 'Search text',
			nameKey: `search-text-${name}-${suffix}`,
			source: 'manual',
			...DEFAULT_DENOMINATION
		}
	});
	return { userId: user.id, categoryId: category.id, accountId: account.id };
}

const row = (label: string, day: number, owner = { userId, categoryId, accountId }) => ({
	...owner,
	label,
	date: new Date(Date.UTC(2026, 0, 1 + day)),
	amountCents: -100,
	type: 'expense',
	source: 'manual',
	...DEFAULT_DENOMINATION
});

async function found(query: string): Promise<string[]> {
	const scope = await resolveTransactionScope(
		userId,
		new URL(`http://localhost/transactions?q=${encodeURIComponent(query)}`)
	);
	if (scope.kind !== 'sql') throw new Error(`expected the engine to search, got ${scope.kind}`);
	const rows = await prisma.transaction.findMany({
		where: scope.where,
		select: { label: true }
	});
	return rows.map(({ label }) => label).sort();
}

const expected = (query: string) =>
	LABELS.filter((label) => normalizeForMatch(label).includes(normalizeForMatch(query))).sort();

/** As a version from before the column, or a row it added after a rollback. */
const forget = () =>
	provider === 'mysql'
		? prisma.$executeRaw`UPDATE \`Transaction\` SET \`labelFolded\` = NULL WHERE \`userId\` = ${userId}`
		: prisma.$executeRaw`UPDATE "Transaction" SET "labelFolded" = NULL WHERE "userId" = ${userId}`;

beforeAll(async () => {
	({ userId, categoryId, accountId } = await member('a'));
	const other = await member('b');
	otherId = other.userId;
	// One by one and in bulk: the two ways a row comes in.
	const [first, ...rest] = LABELS;
	await prisma.transaction.create({ data: row(first, 0) });
	await prisma.transaction.createMany({ data: rest.map((label, index) => row(label, index + 1)) });
	await prisma.transaction.create({ data: row('CARREFOUR of someone else', 1, other) });
});

afterAll(async () => {
	for (const id of [userId, otherId]) {
		await prisma.transaction.deleteMany({ where: { userId: id } });
		await prisma.user.delete({ where: { id } });
	}
});

describe('a search the engine runs (#1904)', () => {
	it('has pairs that separate the rules', () => {
		// Without these, an engine that folds more or less than JavaScript would pass unseen.
		expect(expected('ss')).toEqual(['STRASSE 12']);
		expect(expected('_')).toEqual(['PAY_PAL EUROPE']);
		expect(expected('cafe')).toHaveLength(2);
	});

	it.each(QUERIES)('finds the rows JavaScript would for %j', async (query) => {
		expect(await found(query)).toEqual(expected(query));
	});

	it('gives the same rows once the text of older rows is filled in, twice over', async () => {
		await forget();
		expect(await hasPendingSearchTexts(prisma)).toBe(true);
		await runSearchTextBackfill({ prisma });
		expect(await hasPendingSearchTexts(prisma)).toBe(false);

		const rows = await prisma.transaction.findMany({
			where: { userId },
			select: { label: true, labelFolded: true }
		});
		expect(rows.map((r) => [r.label, r.labelFolded]).sort()).toEqual(
			LABELS.map((label) => [label, foldForSearch(label)]).sort()
		);
		expect(await runSearchTextBackfill({ prisma })).toBe(0);
	});

	it('fills a long history in parts, since a silent database is given up after a while (#2023)', async () => {
		await forget();
		const progress: number[] = [];
		await runSearchTextBackfill({
			prisma,
			plainBatch: 2,
			onProgress: (written) => progress.push(written)
		});

		expect(progress[0]).toBeLessThanOrEqual(2);
		expect(progress.at(-1)).toBeGreaterThan(2);
		expect(await hasPendingSearchTexts(prisma)).toBe(false);
	});

	it('follows a label written by an update, and leaves the text alone otherwise', async () => {
		const { id } = await prisma.transaction.create({ data: row('BEFORE', 40) });
		const text = async () =>
			(
				await prisma.transaction.findUniqueOrThrow({
					where: { id },
					select: { labelFolded: true }
				})
			).labelFolded;
		await prisma.transaction.update({ where: { id }, data: { label: 'AFTÉR' } });
		expect(await text()).toBe('after');
		await prisma.transaction.updateMany({ where: { id }, data: { label: { set: 'Again' } } });
		expect(await text()).toBe('again');
		await prisma.transaction.update({ where: { id }, data: { notes: 'x' } });
		expect(await text()).toBe('again');
		await prisma.$transaction(async (tx) => {
			await tx.transaction.update({ where: { id }, data: { label: 'IN A TRANSACTION' } });
		});
		expect(await text()).toBe('in a transaction');
		await prisma.$transaction([
			prisma.transaction.update({ where: { id }, data: { label: 'IN A BATCH' } })
		]);
		expect(await text()).toBe('in a batch');
		await prisma.transaction.delete({ where: { id } });
	});

	it('keeps another member out, on the page and in the search window', async () => {
		const url = new URL('http://localhost/search?q=carrefour');
		const { rows, more } = await searchTransactions(userId, url);
		expect(rows.map(({ label }) => label)).toEqual(['CB CARREFOUR MARKET 1234']);
		expect(more).toBe(false);
	});

	it('gives the newest rows first in the search window, and says when there are more', async () => {
		const { rows, more } = await searchTransactions(
			userId,
			new URL('http://localhost/search?q=st')
		);
		// Four rows have it, the oldest « Straße 12 ».
		expect(rows.map(({ label }) => label)).toEqual(['ISTANBUL', 'İSTANBUL', 'STRASSE 12']);
		expect(more).toBe(true);
	});
});

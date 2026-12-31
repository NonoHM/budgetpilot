import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readSheet } from 'read-excel-file/node';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { EXCEL_EXPORT_HEADERS } from '$lib/domain/excelExport';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET } from '../../../routes/transactions/export/+server';

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * The Excel export through its route, on a real engine: whose rows and whose account names reach the
 * file is the database's answer, and a fake would give the one the test expects.
 */

interface Member {
	id: string;
	account: string;
	yen: string;
}
let mine: Member;
let theirs: Member;

async function member(name: string): Promise<Member> {
	const { id } = await prisma.user.create({
		data: { email: `${name}-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	const account = (suffix: string, currency: string, exponent: number) =>
		prisma.account.create({
			data: { userId: id, name: `${name} ${suffix}`, source: 'csv', currency, exponent }
		});
	const [euros, yen] = [await account('euros', 'EUR', 2), await account('yen', 'JPY', 0)];
	const category = (label: string) =>
		prisma.category.create({ data: { userId: id, name: label, nameKey: computeNameKey(label) } });
	const [food, home] = [await category('Food'), await category('Home')];
	const [work, abroad] = [
		await prisma.tag.create({
			data: { userId: id, name: 'work', nameKey: 'work', colorToken: 'sky' }
		}),
		await prisma.tag.create({
			data: { userId: id, name: 'abroad', nameKey: 'abroad', colorToken: 'sky' }
		})
	];
	const row = { userId: id, source: 'csv', type: 'expense' };
	await prisma.transaction.create({
		data: {
			...row,
			accountId: euros.id,
			categoryId: food.id,
			date: new Date('2026-07-03T00:00:00.000Z'),
			label: `=${name} shop`,
			// Stored as a magnitude: the sign of the file comes from the type.
			amountCents: 1250n,
			currency: 'EUR',
			exponent: 2,
			notes: 'paid by card',
			tags: { create: [{ tagId: work.id }, { tagId: abroad.id }] }
		}
	});
	await prisma.transaction.create({
		data: {
			...row,
			accountId: euros.id,
			categoryId: food.id,
			date: new Date('2026-07-02T00:00:00.000Z'),
			label: `${name} split`,
			amountCents: -3000n,
			currency: 'EUR',
			exponent: 2,
			notes: 'two things',
			splits: {
				create: [
					{ categoryId: food.id, amountCents: -1000n, position: 0, note: 'bread' },
					{ categoryId: home.id, amountCents: -2000n, position: 1 }
				]
			}
		}
	});
	await prisma.transaction.create({
		data: {
			...row,
			accountId: yen.id,
			categoryId: home.id,
			date: new Date('2026-07-01T00:00:00.000Z'),
			label: `${name} hotel`,
			amountCents: -1200n,
			currency: 'JPY',
			exponent: 0
		}
	});
	return { id, account: euros.id, yen: yen.id };
}

async function linesOf(search = ''): Promise<unknown[][]> {
	const response = await GET(
		requestEvent({
			locals: { user: { id: mine.id } },
			url: new URL(`http://localhost/transactions/export?format=xlsx${search}`)
		}) as never
	);
	const [titles, ...lines] = await readSheet(Buffer.from(await response.arrayBuffer()));
	expect(titles).toEqual(EXCEL_EXPORT_HEADERS.en);
	return lines;
}

beforeAll(async () => {
	mine = await member('mine');
	theirs = await member('theirs');
});
afterEach(() => vi.restoreAllMocks());

const day = (date: string) => new Date(`2026-07-${date}T00:00:00.000Z`);

describe('the Excel export', () => {
	it('holds each line of the member: day, amount, account, tags, notes and part', async () => {
		expect(await linesOf()).toEqual([
			[
				day('03'),
				"'=mine shop",
				'Food',
				-12.5,
				'EUR',
				'Actual spending',
				'mine euros',
				'abroad, work',
				'paid by card',
				null
			],
			[
				day('02'),
				'mine split',
				'Food',
				-10,
				'EUR',
				'Actual spending',
				'mine euros',
				null,
				'bread\ntwo things',
				'1/2'
			],
			[
				day('02'),
				'mine split',
				'Home',
				-20,
				'EUR',
				'Actual spending',
				'mine euros',
				null,
				'two things',
				'2/2'
			],
			[
				day('01'),
				'mine hotel',
				'Home',
				-1200,
				'JPY',
				'Actual spending',
				'mine yen',
				null,
				null,
				null
			]
		]);
	});

	it('reads like the screen it came from', async () => {
		const labels = async (search: string) =>
			(await linesOf(search)).map((line) => [line[1], line[2], line[9]]);
		// One part of a split, still named as one of two.
		expect(await labels('&category=Home')).toEqual([
			['mine split', 'Home', '2/2'],
			['mine hotel', 'Home', null]
		]);
		expect(await labels(`&account=${mine.yen}`)).toEqual([['mine hotel', 'Home', null]]);
		// Matched by the database, then outside it, by the other branch of the read.
		expect(await labels('&q=hotel')).toEqual([['mine hotel', 'Home', null]]);
		expect(await labels('&q=hotel&qMode=regex')).toEqual([['mine hotel', 'Home', null]]);
	});

	it("gives nothing for another member's account", async () => {
		expect(await linesOf(`&account=${theirs.account}`)).toEqual([]);
	});
});

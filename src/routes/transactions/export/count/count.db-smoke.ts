import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { foldForSearch } from '$lib/server/transactions/searchText';
import { requestEvent } from '$lib/testing/requestEvent';
import { readSheet } from 'read-excel-file/node';
import { env } from '$env/dynamic/private';
import { GET as EXPORT } from '../+server';
import { GET } from './+server';

// db-smoke's `$env` is an empty stub: the limiter's keys need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/** The count the dialog shows before an export: this member's rows, whatever the address asks. */

async function memberWithRows(name: string, days: string[]) {
	const stamp = `${name}-${Date.now()}`;
	const user = await prisma.user.create({
		data: { email: `${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const account = await prisma.account.create({
		data: { userId: user.id, name: stamp, source: 'csv', currency: 'EUR', exponent: 2 }
	});
	const category = await prisma.category.create({
		data: { userId: user.id, name: 'Courses', nameKey: 'courses' }
	});
	for (const day of days) {
		await prisma.transaction.create({
			data: {
				userId: user.id,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(`${day}T00:00:00.000Z`),
				label: `Row ${day}`,
				amountCents: -1250n,
				currency: 'EUR',
				exponent: 2,
				type: 'expense',
				source: 'csv'
			}
		});
	}
	return { user: user.id, account: account.id };
}

let mine: { user: string; account: string };
let theirs: { user: string; account: string };

async function count(search: string): Promise<number> {
	const response = await GET(
		requestEvent({
			locals: { user: { id: mine.user } },
			url: new URL(`http://localhost/transactions/export/count${search}`)
		}) as never
	);
	return (await response.json()).count;
}

beforeAll(async () => {
	mine = await memberWithRows('count-mine', ['2026-06-30', '2026-07-01', '2026-07-31']);
	theirs = await memberWithRows('count-theirs', ['2026-07-01', '2026-07-02']);
});

describe('GET /transactions/export/count', () => {
	it('counts both ends of the period', async () => {
		expect(await count('?from=2026-07-01&to=2026-07-31')).toBe(2);
	});

	it("counts nothing for another member's account, and never their rows", async () => {
		expect([
			await count(''),
			await count(`?account=${mine.account}`),
			await count(`?account=${theirs.account}`)
		]).toEqual([3, 3, 0]);
	});
});

describe('the count and the file under a category filter (#1816)', () => {
	const ask = (handler: typeof GET | typeof EXPORT, userId: string, search: string) =>
		(handler as (event: never) => Promise<Response>)(
			requestEvent({
				locals: { user: { id: userId } },
				url: new URL(`http://localhost/transactions/export${search}`)
			}) as never
		);

	it('leave out a transaction filed there whose whole money is elsewhere', async () => {
		const { user, account } = await memberWithRows('count-split', []);
		const category = (name: string) =>
			prisma.category.create({ data: { userId: user, name, nameKey: computeNameKey(name) } });
		const [income, salary, savings] = [
			await category('Income'),
			await category('Salary'),
			await category('Savings')
		];
		const row = (label: string, parts: [string, bigint][]) =>
			prisma.transaction.create({
				data: {
					userId: user,
					accountId: account,
					categoryId: income.id,
					date: new Date('2026-07-01T00:00:00.000Z'),
					label,
					labelFolded: foldForSearch(label),
					amountCents: 3000n,
					currency: 'EUR',
					exponent: 2,
					type: 'income',
					source: 'csv',
					splits: {
						create: parts.map(([categoryId, amountCents], position) => ({
							categoryId,
							amountCents,
							position
						}))
					}
				}
			});
		await row('pay elsewhere', [
			[salary.id, 1000n],
			[savings.id, 2000n]
		]);
		const held = async (search: string) => {
			const { count, elsewhere } = await (await ask(GET, user, search)).json();
			const csv = (await (await ask(EXPORT, user, `${search}&format=csv`)).text()).split('\r\n');
			const sheet = await readSheet(
				Buffer.from(await (await ask(EXPORT, user, `${search}&format=xlsx`)).arrayBuffer())
			);
			const labels = (rows: unknown[]) =>
				['pay elsewhere', 'pay half', 'pay whole'].filter((label) =>
					rows.some((cells) => JSON.stringify(cells).includes(label))
				);
			return { count, elsewhere, csv: labels(csv), xlsx: labels(sheet) };
		};
		expect(await held('?category=Income')).toEqual({ count: 0, elsewhere: 1, csv: [], xlsx: [] });

		await row('pay half', [
			[income.id, 1000n],
			[savings.id, 2000n]
		]);
		await row('pay whole', []);
		const both = ['pay half', 'pay whole'];
		expect([
			await held('?category=Income'),
			await held('?category=Income&q=pay'),
			await held('?category=Income&q=pay&qMode=regex'),
			await held('?category=Savings'),
			await held('?q=pay')
		]).toEqual([
			{ count: 2, elsewhere: 1, csv: both, xlsx: both },
			{ count: 2, elsewhere: 1, csv: both, xlsx: both },
			{ count: null, elsewhere: 1, csv: both, xlsx: both },
			{ count: 2, elsewhere: 0, csv: ['pay elsewhere', 'pay half'], xlsx: ['pay elsewhere', 'pay half'] }, // prettier-ignore
			{ count: 3, elsewhere: 0, csv: ['pay elsewhere', ...both], xlsx: ['pay elsewhere', ...both] } // prettier-ignore
		]);
	});
});

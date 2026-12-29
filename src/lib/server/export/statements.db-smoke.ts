import { beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { readStatement } from '$lib/server/import/formats/statement';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET } from '../../../routes/transactions/export/+server';

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * OFX and QIF through their route, on a real engine: whose rows and whose accounts reach a file is
 * the database's answer, and a fake would give the one the test expects.
 */

interface Member {
	id: string;
	euros: string;
	yen: string;
}
let mine: Member;
let theirs: Member;

async function member(name: string): Promise<Member> {
	const { id } = await prisma.user.create({
		data: { email: `${name}-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	const category = (label: string) =>
		prisma.category.create({ data: { userId: id, name: label, nameKey: computeNameKey(label) } });
	const [food, home] = [await category('Food'), await category('Home')];
	const euros = await prisma.account.create({
		data: {
			userId: id,
			name: `${name} euros`,
			source: 'csv',
			currency: 'EUR',
			exponent: 2,
			discriminant: '4417',
			openingDate: new Date('2026-06-01'),
			openingBalanceCents: 0n,
			statementDate: new Date('2026-06-30'),
			statementBalanceCents: 123456n,
			syncedBalanceDate: new Date('2026-06-15'),
			syncedBalanceCents: 1n
		}
	});
	const yen = await prisma.account.create({
		data: { userId: id, name: `${name}/yen`, source: 'csv', currency: 'JPY', exponent: 0 }
	});
	const row = { userId: id, source: 'csv', type: 'expense', categoryId: home.id };
	const euro = { ...row, accountId: euros.id, currency: 'EUR', exponent: 2 };
	await prisma.transaction.create({
		data: {
			...euro,
			date: new Date('2026-07-03'),
			label: `${name} shop`,
			// Stored as a magnitude: the sign of the file comes from the type.
			amountCents: 1250n
		}
	});
	await prisma.transaction.create({
		data: {
			...euro,
			date: new Date('2026-07-02'),
			label: `${name} split`,
			amountCents: -3000n,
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
			...euro,
			currency: 'USD',
			date: new Date('2026-07-01'),
			label: `${name} abroad`,
			amountCents: -700n
		}
	});
	await prisma.transaction.create({
		data: {
			...row,
			accountId: yen.id,
			date: new Date('2026-07-01'),
			label: `${name} hotel`,
			amountCents: -1200n,
			currency: 'JPY',
			exponent: 0
		}
	});
	return { id, euros: euros.id, yen: yen.id };
}

const ask = async (query: string) =>
	(await GET(
		requestEvent({
			locals: { user: { id: mine.id } },
			url: new URL(`http://localhost/transactions/export?${query}`)
		}) as never
	)) as Response;

/** Every file of the answer by name, read by our own import: date, label, amount, currency. */
async function filesOf(format: 'ofx' | 'qif', query = ''): Promise<Record<string, string[][]>> {
	const answer = await ask(`format=${format}${query}`);
	const bytes = new Uint8Array(await answer.arrayBuffer());
	const read = (file: Uint8Array) =>
		readStatement(file, format)
			.slice(1)
			.map(({ cells }) => cells.slice(0, 4));
	if (answer.headers.get('content-type') !== 'application/zip') return { one: read(bytes) };
	return Object.fromEntries(
		Object.entries(unzipSync(bytes)).map(([name, file]) => [name, read(file)])
	);
}

beforeAll(async () => {
	mine = await member('mine');
	theirs = await member('theirs');
});

describe('the OFX and QIF exports', () => {
	it('give one OFX file per account and per currency, with whole transactions', async () => {
		expect(await filesOf('ofx')).toEqual({
			'mine euros.ofx': [
				['2026-07-03', 'mine shop', '-12.5', 'EUR'],
				['2026-07-02', 'mine split', '-30', 'EUR']
			],
			'mine euros USD.ofx': [['2026-07-01', 'mine abroad', '-7', 'USD']],
			'mine-yen.ofx': [['2026-07-01', 'mine hotel', '-1200', 'JPY']]
		});
	});

	it('give the same files in QIF', async () => {
		expect(await filesOf('qif')).toEqual({
			'mine euros.qif': [
				['07/03/2026', 'mine shop', '-12.50', ''],
				['07/02/2026', 'mine split', '-30.00', '']
			],
			'mine euros USD.qif': [['07/01/2026', 'mine abroad', '-7.00', '']],
			'mine-yen.qif': [['07/01/2026', 'mine hotel', '-1200', '']]
		});
	});

	it('are named as a zip when there are several files, and as the format when there is one', async () => {
		const named = async (query: string) => {
			const { headers } = await ask(query);
			return [headers.get('content-type'), headers.get('content-disposition')?.slice(-4, -1)];
		};
		expect(await named('format=ofx')).toEqual(['application/zip', 'zip']);
		expect(await named(`format=ofx&account=${mine.yen}`)).toEqual(['application/x-ofx', 'ofx']);
		expect(await named(`format=qif&account=${mine.yen}`)).toEqual([
			'application/x-qif; charset=utf-8',
			'qif'
		]);
	});

	it('keep a transaction whole when the category filter shows a part of it', async () => {
		const files = await filesOf('ofx', '&category=Food');
		expect(files).toEqual({ one: [['2026-07-02', 'mine split', '-30', 'EUR']] });
	});

	it('name an account the same way each time, and never by its number', async () => {
		const accounts = async () => {
			const files = unzipSync(new Uint8Array(await (await ask('format=ofx')).arrayBuffer()));
			return Object.values(files).map(
				(file) => /<ACCTID>(.*?)<\/ACCTID>/.exec(strFromU8(file))![1]
			);
		};
		const first = await accounts();
		expect(new Set(first).size).toBe(3);
		expect(first.join()).not.toContain('4417');
		expect(await accounts()).toEqual(first);
	});

	it('state the last balance the app was given, and none where it was given none', async () => {
		const balance = async (query: string) =>
			/<LEDGERBAL>.*<\/LEDGERBAL>/.exec(await (await ask(query)).text())?.[0];
		expect(await balance(`format=ofx&account=${mine.euros}&q=shop`)).toBe(
			'<LEDGERBAL><BALAMT>1234.56</BALAMT><DTASOF>20260630105900</DTASOF></LEDGERBAL>'
		);
		// The rows of that account in dollars: its balance is not in dollars.
		expect(await balance(`format=ofx&account=${mine.euros}&q=abroad`)).toBeUndefined();
		expect(await balance(`format=ofx&account=${mine.yen}`)).toBeUndefined();
	});

	it.each(['ofx', 'qif'])(
		"answer « nothing » for another member's account in %s",
		async (format) => {
			await expect(ask(`format=${format}&account=${theirs.euros}`)).rejects.toMatchObject({
				status: 404
			});
		}
	);
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { env } from '$env/dynamic/private';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { prisma } from '$lib/server/db';
import { logSensitiveRead } from '$lib/server/logging/data';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { removeReceiptFile, writeReceiptFile } from '$lib/server/receipts/storage';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET as count } from '../../../routes/transactions/export/count/+server';
import { GET } from '../../../routes/transactions/export/+server';

vi.mock(import('$lib/server/logging/data'), async (load) => ({
	...(await load()),
	logSensitiveRead: vi.fn()
}));

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * Receipts leaving with an export (#1724), through the routes, on a real engine and a real disk:
 * whose files reach the zip is the database's answer, and a fake would give the one expected.
 */

const previousDirectory = process.env.BP_RECEIPTS_DIR;
let directory: string;

interface Member {
	id: string;
	account: string;
	add(label: string, day: string, receipts: number | { sizeBytes: number }): Promise<string>;
}
let mine: Member;
let theirs: Member;
let shop: string;
let theirShop: string;

async function member(name: string): Promise<Member> {
	const { id } = await prisma.user.create({
		data: { email: `${name}-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	const { id: categoryId } = await prisma.category.create({
		data: { userId: id, name: 'Home', nameKey: computeNameKey('Home') }
	});
	const accountOf = (label: string) =>
		prisma.account.create({
			data: { userId: id, name: label, source: 'csv', currency: 'EUR', exponent: 2 }
		});
	const [first, second] = [await accountOf(`${name} one`), await accountOf(`${name} two`)];
	return {
		id,
		account: first.id,
		async add(label, day, receipts) {
			const transaction = await prisma.transaction.create({
				data: {
					userId: id,
					accountId: label.includes('two') ? second.id : first.id,
					categoryId,
					date: new Date(day),
					label,
					amountCents: 1250n,
					currency: 'EUR',
					exponent: 2,
					type: 'expense',
					source: 'csv'
				}
			});
			const files = typeof receipts === 'number' ? receipts : 1;
			for (let file = 1; file <= files; file++) {
				const fileId = crypto.randomUUID();
				const bytes = Buffer.from(`${name} ${label} ${file}`);
				await writeReceiptFile(id, fileId, bytes);
				await prisma.receipt.create({
					data: {
						userId: id,
						transactionId: transaction.id,
						fileId,
						fileName: `${file}.pdf`,
						format: file === 1 ? 'pdf' : 'jpeg',
						sizeBytes: typeof receipts === 'number' ? bytes.length : receipts.sizeBytes,
						sha256: fileId,
						createdAt: new Date(Date.UTC(2026, 7, 1, 0, file))
					}
				});
			}
			return transaction.id;
		}
	};
}

const event = (path: string, query: string, by: Member) =>
	requestEvent({
		locals: { user: { id: by.id } },
		url: new URL(`http://localhost/transactions/export${path}?${query}`)
	}) as never;

const ask = async (query: string, by = mine) => (await GET(event('', query, by))) as Response;

const available = async (query: string, by = mine) =>
	(await ((await count(event('/count', query, by))) as Response).json()) as {
		count: number | null;
		receipts: { count: number; photos: number; heic: number; bytes: number };
	};

async function zipOf(answer: Response): Promise<Record<string, string>> {
	const files = unzipSync(new Uint8Array(await answer.arrayBuffer()));
	return Object.fromEntries(
		Object.entries(files).map(([name, bytes]) => [name, name.endsWith('.xlsx') ? sheet(bytes) : strFromU8(bytes)]) // prettier-ignore
	);
}

/** The texts and figures of the only sheet, a line per row. */
function sheet(workbook: Uint8Array): string {
	const xml = strFromU8(unzipSync(workbook)['xl/worksheets/sheet1.xml']);
	return [...xml.matchAll(/<row .*?<\/row>/gs)]
		.map(([row]) =>
			[...row.matchAll(/<(?:t|v)[^>]*>(.*?)<\/(?:t|v)>/gs)].map(([, v]) => v).join('|')
		)
		.join('\n');
}

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'export-receipts-'));
	process.env.BP_RECEIPTS_DIR = directory;
	overwriteGetLocale(() => 'en');
	mine = await member('mine');
	theirs = await member('theirs');
	shop = await mine.add('Shop', '2026-07-03', 2);
	await mine.add('=Plain', '2026-07-02', 0);
	await mine.add('Café two', '2026-07-01', 1);
	theirShop = await theirs.add('Shop', '2026-07-03', 1);
});

afterAll(async () => {
	if (previousDirectory === undefined) delete process.env.BP_RECEIPTS_DIR;
	else process.env.BP_RECEIPTS_DIR = previousDirectory;
	await rm(directory, { recursive: true, force: true });
});

const day = new Date().toISOString().slice(0, 10);

describe('an export with its receipts', () => {
	it('is the usual file, the receipts by day and label, and an index', async () => {
		const answer = await ask('format=csv&receipts=1');
		expect(answer.headers.get('content-type')).toBe('application/zip');
		expect(answer.headers.get('content-disposition')).toBe(
			`attachment; filename="budgetpilot-transactions-${day}.zip"`
		);
		const { [`budgetpilot-transactions-${day}.csv`]: csv, ...others } = await zipOf(answer);
		expect(csv).toBe(await (await ask('format=csv')).text());
		expect(others).toEqual({
			'Receipts/2026-07-03 Shop.pdf': 'mine Shop 1',
			'Receipts/2026-07-03 Shop (2).jpg': 'mine Shop 2',
			'Receipts/2026-07-01 Café two.pdf': 'mine Café two 1',
			'Receipts.xlsx': [
				'Date|Label|Amount|Currency|Account|Receipt file',
				'46206|Shop|-12.50|EUR|mine one|2026-07-03 Shop.pdf',
				'46206|Shop|-12.50|EUR|mine one|2026-07-03 Shop (2).jpg',
				'46204|Café two|-12.50|EUR|mine two|2026-07-01 Café two.pdf'
			].join('\n')
		});
	});

	it('masks in the names and in the list what the PDF masks, and logs how many left', async () => {
		const sixth = await member('sixth');
		await sixth.add('CB*1234 Shop 12345678901', '2026-07-03', 1);
		const files = await zipOf(await ask('format=pdf&receipts=1', sixth));
		expect(Object.keys(files).slice(1)).toEqual([
			'Receipts/2026-07-03 CB-Shop 123….pdf',
			'Receipts.xlsx'
		]);
		expect(files['Receipts.xlsx']).toContain('CB****Shop 123…');
		expect(files['Receipts.xlsx']).not.toMatch(/1234\D|45678/);
		expect(vi.mocked(logSensitiveRead).mock.lastCall?.slice(2)).toEqual([1, 1]);
	});

	it('lists each photo under the name it takes once turned into a format, and leaves the files', async () => {
		const seventh = await member('seventh');
		const id = await seventh.add('Shop v1.2', '2026-07-03', 4);
		const rows = await prisma.receipt.findMany({
			where: { transactionId: id },
			orderBy: { createdAt: 'asc' }
		});
		for (const [index, format] of (['webp', 'jpeg', 'heic', 'pdf'] as const).entries())
			await prisma.receipt.update({ where: { id: rows[index].id }, data: { format } });
		expect((await available('', seventh)).receipts).toMatchObject({ count: 4, photos: 2, heic: 1 });

		const listOf = (files: Record<string, string>) =>
			files['Receipts.xlsx'].split('\n').slice(1).map((row) => row.split('|').at(-1)); // prettier-ignore
		const stored = ['.webp', ' (2).jpg', ' (3).heic', ' (4).pdf'].map((end) => `2026-07-03 Shop v1.2${end}`); // prettier-ignore
		for (const [query, list] of [
			['', stored],
			['&photos=png', stored],
			['&photos=jpeg', stored.with(0, '2026-07-03 Shop v1.2.jpg')],
			['&photos=webp', stored.with(1, '2026-07-03 Shop v1.2 (2).webp')]
		] as const) {
			const files = await zipOf(await ask(`format=csv&receipts=1${query}`, seventh));
			expect(listOf(files)).toEqual(list);
			// Under the name its content earns, whatever was asked.
			expect(Object.keys(files).slice(1, -1)).toEqual(stored.map((name) => `Receipts/${name}`));
		}
	});

	it('holds the files of a format that makes several, side by side', async () => {
		expect(Object.keys(await zipOf(await ask('format=qif&receipts=1')))).toEqual([
			'mine one.qif',
			'mine two.qif',
			'Receipts/2026-07-03 Shop.pdf',
			'Receipts/2026-07-03 Shop (2).jpg',
			'Receipts/2026-07-01 Café two.pdf',
			'Receipts.xlsx'
		]);
	});

	it('holds a file that is itself written as it leaves', async () => {
		const { [`budgetpilot-transactions-${day}.json`]: file, ...others } = await zipOf(
			await ask('format=json&receipts=1')
		);
		expect(JSON.parse(file).transactions.map(({ label }: { label: string }) => label)).toEqual([
			'Shop',
			'=Plain',
			'Café two'
		]);
		expect(Object.keys(others)).toHaveLength(4);
	});

	it('keeps the language of the request to the end', async () => {
		overwriteGetLocale(() => 'fr');
		const answer = await ask('format=csv&receipts=1&from=2026-07-01&to=2026-07-01');
		overwriteGetLocale(() => 'en');
		const files = await zipOf(answer);
		expect(Object.keys(files).slice(1)).toEqual([
			'Justificatifs/2026-07-01 Café two.pdf',
			'Justificatifs.xlsx'
		]);
		expect(files['Justificatifs.xlsx'].split('\n')[0]).toBe(
			'Date|Libellé|Montant|Devise|Compte|Fichier du justificatif'
		);
	});

	it.each([
		['the period', 'from=2026-07-01&to=2026-07-02', ['2026-07-01 Café two.pdf']],
		['the search', 'q=cafe', ['2026-07-01 Café two.pdf']],
		['a regex', 'q=^sh&qMode=regex', ['2026-07-03 Shop.pdf', '2026-07-03 Shop (2).jpg']]
	])('follows %s, and the count does too', async (_, query, expected) => {
		const names = Object.keys(await zipOf(await ask(`format=csv&receipts=1&${query}`)));
		expect(names.filter((name) => name.includes('/'))).toEqual(
			expected.map((name) => `Receipts/${name}`)
		);
		expect((await available(query)).receipts.count).toBe(expected.length);
	});

	it('stays the plain file when nobody asked, or when the rows have none', async () => {
		for (const query of ['', '&receipts=0', '&receipts=1&from=2026-07-02&to=2026-07-02'])
			expect((await ask(`format=csv${query}`)).headers.get('content-type')).toBe(
				'text/csv; charset=utf-8'
			);
	});

	it("never reaches another member's, by id or by account", async () => {
		expect((await available(`ids=${shop},${theirShop}`)).receipts.count).toBe(2);
		expect(await available(`ids=${theirShop}`)).toEqual({
			count: 0,
			elsewhere: 0,
			receipts: { count: 0, photos: 0, heic: 0, bytes: 0 }
		});
		expect((await available(`account=${theirs.account}`)).receipts.count).toBe(0);
		const files = await zipOf(await ask(`format=csv&receipts=1&ids=${shop},${theirShop}`));
		expect(Object.values(files).some((content) => content.includes('theirs'))).toBe(false);
		// The same address, asked by its owner: the file does exist.
		const own = await zipOf(await ask(`format=csv&receipts=1&ids=${theirShop}`, theirs));
		expect(own['Receipts/2026-07-03 Shop.pdf']).toBe('theirs Shop 1');
	});

	it('says which file is missing, counts only those that are here, and gives the rest', async () => {
		const third = await member('third');
		const id = await third.add('Shop', '2026-07-03', 2);
		const [gone] = await prisma.receipt.findMany({
			where: { transactionId: id },
			orderBy: { createdAt: 'asc' }
		});
		await prisma.receipt.create({
			data: { userId: third.id, transactionId: id, fileName: 'x.pdf', format: 'pdf', sizeBytes: 9, sha256: 'x' } // prettier-ignore
		});
		expect((await available('', third)).receipts.count).toBe(2);
		const answer = await ask('format=csv&receipts=1', third);
		// Deleted while the download is on its way.
		await removeReceiptFile(third.id, gone.fileId!);
		const files = await zipOf(answer);
		expect(Object.keys(files).slice(1)).toEqual([
			'Receipts/2026-07-03 Shop (2).jpg',
			'Receipts.xlsx'
		]);
		expect(files['Receipts.xlsx'].split('\n').map((row) => row.split('|').at(-1))).toEqual([
			'Receipt file',
			'File missing',
			'2026-07-03 Shop (2).jpg',
			'File missing'
		]);
		// Counted again, now that the disk has one less.
		expect((await available('', third)).receipts.count).toBe(1);
	});

	it('refuses past 1 GB, before the first byte, and says what to do', async () => {
		const fourth = await member('fourth');
		await fourth.add('Big', '2026-07-03', { sizeBytes: 600_000_000 });
		await fourth.add('Big', '2026-07-04', { sizeBytes: 424_000_000 });
		expect((await ask('format=csv&receipts=1', fourth)).status).toBe(200);
		await fourth.add('Drop', '2026-07-05', { sizeBytes: 1 });
		await expect(ask('format=csv&receipts=1', fourth)).rejects.toMatchObject({
			status: 413,
			body: { message: '1 GB of receipts at most. Shorten the period, or export without them.' }
		});
	});

	it('gives more transactions with a receipt than a query takes ids', async () => {
		const fifth = await member('fifth');
		const [{ id: categoryId }] = await prisma.category.findMany({ where: { userId: fifth.id } });
		const ids = Array.from({ length: 1200 }, () => crypto.randomUUID());
		await prisma.transaction.createMany({
			data: ids.map((id) => ({
				id,
				userId: fifth.id,
				accountId: fifth.account,
				categoryId,
				date: new Date('2026-07-03'),
				label: 'Same',
				amountCents: -1n,
				currency: 'EUR',
				exponent: 2,
				source: 'csv'
			}))
		});
		await prisma.receipt.createMany({
			data: ids.map((transactionId) => ({ userId: fifth.id, transactionId, fileId: transactionId, fileName: 'x.pdf', format: 'pdf' as const, sizeBytes: 1, sha256: 'x' })) // prettier-ignore
		});
		await Promise.all(ids.map((id) => writeReceiptFile(fifth.id, id, Buffer.from('x'))));
		expect((await available('', fifth)).receipts).toEqual({
			count: 1200,
			photos: 0,
			heic: 0,
			bytes: 1200
		});
		expect(Object.keys(await zipOf(await ask('format=csv&receipts=1', fifth)))).toHaveLength(1202);
	});
});

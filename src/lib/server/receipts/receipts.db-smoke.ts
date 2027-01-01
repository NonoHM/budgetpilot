import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanReceipt } from '$lib/domain/receipts/file';
import { jpeg, pdf, pdfNumber, PLANTED, png } from '$lib/domain/receipts/fixtures.testing';
import {
	MAX_PROPOSED,
	MAX_RECEIPTS_PER_MEMBER,
	MAX_RECEIPTS_PER_TRANSACTION
} from '$lib/domain/receipts/limits';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { archivedReceiptFiles } from './backup';
import { deleteImportBatch } from '$lib/server/import/deleteBatch';
import { flushReceiptRemovals, queueReceiptFiles, startReceiptRemovals } from './removals';
import {
	attachReceipt,
	keepReceipt,
	linkReceipt,
	listWaitingReceipts,
	waitingReceiptsPage,
	missingReceipts,
	deleteReceipt,
	listReceipts,
	readReceipt as openReceipt,
	returnReceiptFile,
	unlinkReceipt
} from './service';
import { proposeTransactions } from './proposals';

/**
 * Receipts on a real engine (#1459): who may reach one, what the limits refuse, and that a file and
 * its row always end together, whatever deleted the transaction and whatever interrupted it.
 *
 * See vitest.db.config.ts for how to run it.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly. It refuses to fall back to the ' +
			'default local SQLite file.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

process.env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

async function readReceipt(userId: string, id: string) {
	const receipt = await openReceipt(userId, id);
	if (!receipt) return null;
	const { file, ...said } = receipt;
	const bytes = file && Buffer.from(await new Response(file.stream).arrayBuffer());
	expect(bytes?.length).toBe(file?.size);
	return { ...said, bytes };
}

/** What another request does once an upload's bytes are on the disk and before its row is. */
const between = vi.hoisted(() => ({ run: async () => {} }));
vi.mock('./storage', async (importOriginal) => {
	const real = await importOriginal<typeof import('./storage')>();
	return {
		...real,
		writeReceiptFile: async (...args: Parameters<typeof real.writeReceiptFile>) => {
			await real.writeReceiptFile(...args);
			await between.run();
		}
	};
});

const HOUR_MS = 60 * 60 * 1000;
const root = mkdtempSync(join(tmpdir(), 'bp-receipts-'));
const users: string[] = [];
let alice = '';
let bob = '';

async function member(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `receipts-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	users.push(id);
	return id;
}

async function transaction(userId: string, importBatchId?: string): Promise<string> {
	const account = await prisma.account.create({
		data: { userId, name: `A ${crypto.randomUUID()}`, currency: 'EUR', exponent: 2 },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: `C ${crypto.randomUUID()}`, nameKey: crypto.randomUUID() },
		select: { id: true }
	});
	const { id } = await prisma.transaction.create({
		data: {
			userId,
			accountId: account.id,
			categoryId: category.id,
			importBatchId,
			date: new Date('2026-12-01T00:00:00.000Z'),
			label: 'Shoes',
			amountCents: -4200,
			currency: 'EUR',
			exponent: 2,
			source: 'csv'
		},
		select: { id: true }
	});
	return id;
}

const onDisk = (userId: string) =>
	existsSync(join(root, userId)) ? readdirSync(join(root, userId)).sort() : [];
const fileIdOf = async (id: string) =>
	(await prisma.receipt.findUniqueOrThrow({ where: { id }, select: { fileId: true } })).fileId;
const pending = (userId: string) => prisma.receiptFileRemoval.count({ where: { userId } });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function kept(userId: string, bytes = jpeg(), name = 'ticket.jpg'): Promise<string> {
	const result = await keepReceipt(userId, { name, bytes });
	if (!result.ok) throw new Error(`not kept: ${result.reason}`);
	return result.id;
}

async function attached(userId: string, transactionId: string, bytes = jpeg()): Promise<string> {
	const result = await attachReceipt(userId, transactionId, { name: 'ticket.jpg', bytes });
	if (!result.ok) throw new Error(`not attached: ${result.reason}`);
	return result.id;
}

beforeAll(async () => {
	vi.stubEnv('BP_RECEIPTS_DIR', root);
	alice = await member();
	bob = await member();
});

beforeEach(async () => {
	between.run = async () => {};
	vi.stubEnv('BP_RECEIPT_MAX_MB', '');
	vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '');
	mkdirSync(root, { recursive: true });
	await prisma.receiptFileRemoval.deleteMany({ where: { userId: { in: users } } });
	await prisma.receipt.deleteMany({ where: { userId: { in: users } } });
	await prisma.transaction.deleteMany({ where: { userId: { in: users } } });
	for (const userId of users) rmSync(join(root, userId), { recursive: true, force: true });
});

afterAll(async () => {
	await prisma.receiptFileRemoval.deleteMany({ where: { userId: { in: users } } });
	await prisma.transaction.deleteMany({ where: { userId: { in: users } } });
	await prisma.user.deleteMany({ where: { id: { in: users } } });
	rmSync(root, { recursive: true, force: true });
	vi.unstubAllEnvs();
	await prisma.$disconnect();
});

describe('attaching a receipt', () => {
	it('stores the cleaned bytes under a random name only the server account can read', async () => {
		const target = await transaction(alice);
		const id = await attached(alice, target);
		const fileId = await fileIdOf(id);
		const path = join(root, alice, fileId ?? '');
		const stored = readFileSync(path);

		expect({
			files: onDisk(alice),
			named: /^[0-9a-f]{32}$/.test(fileId ?? ''),
			gps: stored.includes(PLANTED),
			sentGps: Buffer.from(jpeg()).includes(PLANTED),
			modes: [statSync(path).mode & 0o777, statSync(join(root, alice)).mode & 0o777],
			pending: await pending(alice)
		}).toEqual({
			files: [fileId],
			named: true,
			gps: false,
			sentGps: true,
			modes: [0o600, 0o700],
			pending: 0
		});
		expect(await listReceipts(alice, target)).toEqual([
			{ id, fileName: 'ticket.jpg', format: 'jpeg', sizeBytes: stored.length, available: true }
		]);
		expect((await readReceipt(alice, id))?.bytes?.equals(stored)).toBe(true);
	});

	it('refuses what it cannot vouch for, and leaves nothing behind', async () => {
		const target = await transaction(alice);
		vi.stubEnv('BP_RECEIPT_MAX_MB', '1');
		const attempt = async (transactionId: string, bytes: Uint8Array) => {
			const result = await attachReceipt(alice, transactionId, { name: 'x.jpg', bytes });
			return result.ok ? 'stored' : result.reason;
		};
		const html = new TextEncoder().encode('<script>alert(1)</script>');
		const large = new Uint8Array(1_000_001);
		large.set(pdf());
		expect([
			await attempt(await transaction(bob), jpeg()),
			await attempt('no-such-transaction', jpeg()),
			await attempt(target, new Uint8Array()),
			await attempt(target, html),
			await attempt(target, jpeg().slice(0, 30)),
			await attempt(target, large)
		]).toEqual(['transaction', 'transaction', 'empty', 'format', 'damaged', 'too-large']);
		expect([
			onDisk(alice),
			onDisk(bob),
			await pending(alice),
			await prisma.receipt.count({ where: { userId: { in: users } } })
		]).toEqual([[], [], 0, 0]);
	});

	it('holds the count per transaction when uploads race for the last place', async () => {
		const target = await transaction(alice);
		for (let n = 1; n < MAX_RECEIPTS_PER_TRANSACTION; n++)
			await attached(alice, target, pdfNumber(n));
		const raced = await Promise.all(
			[jpeg(), pdf(), png()].map((bytes) => attachReceipt(alice, target, { name: 'a.jpg', bytes }))
		);
		expect({
			outcomes: raced.map((r) => (r.ok ? 'stored' : r.reason)).sort(),
			rows: await prisma.receipt.count({ where: { transactionId: target } }),
			files: onDisk(alice).length,
			pending: await pending(alice)
		}).toEqual({
			outcomes: ['stored', 'too-many', 'too-many'],
			rows: MAX_RECEIPTS_PER_TRANSACTION,
			files: MAX_RECEIPTS_PER_TRANSACTION,
			pending: 0
		});
	});

	it('takes the same file once on a transaction, attached or linked (#1789)', async () => {
		const [mine, another] = [await transaction(alice), await transaction(alice)];
		const first = await attached(alice, mine);
		const again = await attachReceipt(alice, mine, { name: 'copy.jpg', bytes: jpeg() });
		const waiting = await kept(alice);
		expect([again, await linkReceipt(alice, waiting, mine)]).toEqual([
			{ ok: false, reason: 'duplicate' },
			{ ok: false, reason: 'duplicate' }
		]);
		expect((await listReceipts(alice, mine)).map(({ id }) => id)).toEqual([first]);
		// One ticket can pay for two transactions, and a file lost from the disk can be sent again.
		await attached(alice, another);
		for (const file of onDisk(alice)) rmSync(join(root, alice, file));
		expect((await attachReceipt(alice, mine, { name: 'again.jpg', bytes: jpeg() })).ok).toBe(true);
		expect(await pending(alice)).toBe(0);
	});

	it("counts the member's own bytes and files, not another's", async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		const row = (userId: string, transactionId: string, sizeBytes: number, n = 0) => ({
			userId,
			transactionId,
			fileName: 'old.pdf',
			format: 'pdf' as const,
			sizeBytes,
			sha256: hash(new Uint8Array([n]))
		});
		const outcome = async (userId: string, target: string, bytes = jpeg()) => {
			const result = await attachReceipt(userId, target, { name: 'a.jpg', bytes });
			return result.ok ? 'stored' : result.reason;
		};
		const mine = await transaction(alice);
		await prisma.receipt.create({ data: row(bob, await transaction(bob), 1_000_000) });
		const besideBob = await outcome(alice, mine);
		await prisma.receipt.create({ data: row(alice, await transaction(alice), 1_000_000) });
		const overBytes = await outcome(alice, mine, pdf());

		await prisma.receipt.deleteMany({ where: { transaction: { userId: alice } } });
		const crowded = await transaction(alice);
		for (let at = 0; at < MAX_RECEIPTS_PER_MEMBER; at += 1000) {
			await prisma.receipt.createMany({
				data: Array.from({ length: 1000 }, (_, n) => row(alice, crowded, 1, n))
			});
		}
		expect([besideBob, overBytes, await outcome(alice, mine)]).toEqual(['stored', 'full', 'full']);
	});

	it('adds up more bytes than a 32-bit number holds', async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '3072');
		const target = await transaction(alice);
		await prisma.receipt.createMany({
			data: Array.from({ length: 160 }, () => ({
				userId: alice,
				transactionId: target,
				fileName: 'old.pdf',
				format: 'pdf' as const,
				sizeBytes: 20_000_000,
				sha256: hash(pdf())
			}))
		});
		expect(
			await attachReceipt(alice, await transaction(alice), { name: 'a.jpg', bytes: jpeg() })
		).toEqual({ ok: false, reason: 'full' });
	});

	it('never stores more than the limit, the end a cut picture is given included', async () => {
		vi.stubEnv('BP_RECEIPT_MAX_MB', '1');
		// Nothing to strip, no end marker, and exactly at the limit: closing it adds two bytes.
		const open = cleanReceipt(jpeg(), 'jpeg')!.slice(0, -2);
		const bytes = new Uint8Array(1_000_000).fill(0x12);
		bytes.set(open);
		expect(await attachReceipt(alice, await transaction(alice), { name: 'a.jpg', bytes })).toEqual({
			ok: false,
			reason: 'too-large'
		});
	});

	it('answers « storage » and keeps no row when the disk refuses the file', async () => {
		const target = await transaction(alice);
		writeFileSync(join(root, alice), 'a file where the directory should be');
		expect(await attachReceipt(alice, target, { name: 'a.jpg', bytes: jpeg() })).toEqual({
			ok: false,
			reason: 'storage'
		});
		expect(await prisma.receipt.count({ where: { transactionId: target } })).toBe(0);
	});
});

describe('one member and another', () => {
	it('neither reads, lists nor deletes a receipt that is not theirs', async () => {
		const target = await transaction(alice);
		const id = await attached(alice, target);
		expect([
			await readReceipt(bob, id),
			await listReceipts(bob, target),
			await deleteReceipt(bob, id),
			onDisk(alice).length,
			// The calibration: the same three calls answer the owner.
			(await readReceipt(alice, id))?.fileName,
			(await listReceipts(alice, target)).length,
			await deleteReceipt(alice, id),
			onDisk(alice)
		]).toEqual([null, [], false, 1, 'ticket.jpg', 1, true, []]);
	});
});

describe('a file leaves with its row', () => {
	it('with the import its transaction came from, and no other file', async () => {
		const batch = await prisma.importBatch.create({
			data: { userId: alice, rowCount: 1 },
			select: { id: true }
		});
		const kept = await attached(alice, await transaction(alice));
		await attached(alice, await transaction(alice, batch.id));
		expect(await deleteImportBatch(alice, batch.id)).toBe(1);
		expect([onDisk(alice), await pending(alice)]).toEqual([[await fileIdOf(kept)], 0]);
	});

	it('stays with a deletion that rolls back', async () => {
		const target = await transaction(alice);
		await attached(alice, target);
		await prisma
			.$transaction(async (tx) => {
				await queueReceiptFiles(tx, alice, { id: target });
				await tx.transaction.deleteMany({ where: { id: target, userId: alice } });
				throw new Error('rolled back');
			})
			.catch(() => {});
		await flushReceiptRemovals();
		expect([onDisk(alice).length, (await listReceipts(alice, target)).length]).toEqual([1, 1]);
	});

	it('is removed at the next start when the server stopped after the commit', async () => {
		const target = await transaction(alice);
		await attached(alice, target);
		await prisma.$transaction(async (tx) => {
			await queueReceiptFiles(tx, alice);
			await tx.transaction.deleteMany({ where: { userId: alice } });
		});
		const between = [onDisk(alice).length, await pending(alice)];
		await flushReceiptRemovals();
		expect([between, existsSync(join(root, alice)), await pending(alice)]).toEqual([
			[1, 1],
			false,
			0
		]);
	});

	it.each(['missing', 'empty', 'written to since'])(
		'keeps its order while the folder is %s, and removes the file once it is back',
		async (folder) => {
			const target = await transaction(alice);
			const id = await attached(alice, target);
			const elsewhere = mkdtempSync(join(tmpdir(), 'bp-receipts-empty-'));
			vi.stubEnv('BP_RECEIPTS_DIR', folder === 'missing' ? join(elsewhere, 'no') : elsewhere);
			if (folder === 'written to since') await attached(alice, target);
			await deleteReceipt(alice, id);
			const unmounted = await pending(alice);
			vi.stubEnv('BP_RECEIPTS_DIR', root);
			await flushReceiptRemovals();
			rmSync(elsewhere, { recursive: true });
			expect([unmounted, await pending(alice), onDisk(alice)]).toEqual([1, 0, []]);
		}
	);

	it('neither loses nor outlives a receipt given its file again while the folder was away', async () => {
		const target = await transaction(alice);
		const id = await attached(alice, target);
		const { bytes } = (await readReceipt(alice, id)) ?? {};
		const elsewhere = mkdtempSync(join(tmpdir(), 'bp-receipts-empty-'));
		vi.stubEnv('BP_RECEIPTS_DIR', elsewhere);
		const returned = await returnReceiptFile(alice, bytes ?? new Uint8Array());
		vi.stubEnv('BP_RECEIPTS_DIR', root);
		await flushReceiptRemovals();
		rmSync(elsewhere, { recursive: true });
		const back = (await readReceipt(alice, id))?.bytes?.equals(bytes!);
		await deleteReceipt(alice, id);
		expect([returned.ok, back, onDisk(alice)]).toEqual([true, true, []]);
	});

	it('is still ordered when an upload fails and its folder is out of reach', async () => {
		const target = await transaction(alice);
		between.run = async () => {
			await prisma.transaction.delete({ where: { id: target } });
			vi.stubEnv('BP_RECEIPTS_DIR', join(root, 'not-mounted'));
		};
		const result = await attachReceipt(alice, target, { name: 'a.pdf', bytes: pdf() });
		between.run = async () => {};
		const left = [onDisk(alice).length, await pending(alice)];
		vi.stubEnv('BP_RECEIPTS_DIR', root);
		await flushReceiptRemovals();
		expect([result.ok, left, onDisk(alice)]).toEqual([false, [1, 1], []]);
	});

	it('gives up on a file that has been missing for a month', async () => {
		const day = 24 * 60 * 60 * 1000;
		await prisma.receiptFileRemoval.createMany({
			data: [29, 31].map((days, index) => ({
				fileId: String(index).repeat(32),
				userId: alice,
				dueAt: new Date(Date.now() - days * day)
			}))
		});
		await flushReceiptRemovals();
		expect(await prisma.receiptFileRemoval.findMany({ where: { userId: alice }, select: { fileId: true } })).toEqual([{ fileId: '0'.repeat(32) }]); // prettier-ignore
	});

	it('leaves an upload in progress alone', async () => {
		mkdirSync(join(root, alice), { recursive: true });
		writeFileSync(join(root, alice, 'b'.repeat(32)), 'x');
		await prisma.receiptFileRemoval.create({
			data: { fileId: 'b'.repeat(32), userId: alice, dueAt: new Date(Date.now() + 60_000) }
		});
		await flushReceiptRemovals();
		expect([onDisk(alice).length, await pending(alice)]).toEqual([1, 1]);
	});

	it('goes within the hour after its wait, while the server runs (#1854)', async () => {
		mkdirSync(join(root, alice), { recursive: true });
		writeFileSync(join(root, alice, 'c'.repeat(32)), 'x');
		await prisma.receiptFileRemoval.create({
			data: { fileId: 'c'.repeat(32), userId: alice, dueAt: new Date(Date.now() + HOUR_MS) }
		});
		const left = async () => [onDisk(alice).length, await pending(alice)];
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
		try {
			startReceiptRemovals();
			await vi.advanceTimersByTimeAsync(HOUR_MS / 2);
			const waiting = await left();
			await vi.advanceTimersByTimeAsync(HOUR_MS / 2);
			await vi.waitFor(async () => expect([waiting, await left()]).toEqual([[1, 1], [0, 0]])); // prettier-ignore
		} finally {
			vi.useRealTimers();
		}
	});

	it('is not taken from an upload by a clean-up that runs before its row exists', async () => {
		between.run = flushReceiptRemovals;
		const id = await attached(alice, await transaction(alice));
		expect((await readReceipt(alice, id))?.bytes?.length).toBeGreaterThan(0);
	});

	it('ends the upload when it went first, on a server that slept through the wait', async () => {
		between.run = async () => {
			await prisma.receiptFileRemoval.updateMany({
				where: { userId: alice },
				data: { dueAt: new Date(0) }
			});
			await flushReceiptRemovals();
		};
		const target = await transaction(alice);
		expect([
			await attachReceipt(alice, target, { name: 'a.jpg', bytes: jpeg() }),
			await prisma.receipt.count({ where: { transactionId: target } }),
			onDisk(alice)
		]).toEqual([{ ok: false, reason: 'storage' }, 0, []]);
	});

	// A clean-up may have read the order already and be about to remove the file: recorded now, the
	// receipt would lose it a moment later.
	it.each([-1, 60_000])('ends the upload whose order is due in %i ms', async (wait) => {
		between.run = async () => {
			await prisma.receiptFileRemoval.updateMany({
				where: { userId: alice },
				data: { dueAt: new Date(Date.now() + wait) }
			});
		};
		const target = await transaction(alice);
		expect([
			await attachReceipt(alice, target, { name: 'a.jpg', bytes: jpeg() }),
			await prisma.receipt.count({ where: { transactionId: target } }),
			onDisk(alice)
		]).toEqual([{ ok: false, reason: 'storage' }, 0, []]);
	});

	it('never outlives a transaction deleted while the upload runs', async () => {
		const target = await transaction(alice);
		let upload: ReturnType<typeof attachReceipt> | undefined;
		await prisma.$transaction(async (tx) => {
			await queueReceiptFiles(tx, alice, { id: target });
			// Its files are noted, its row still stands: the one moment an upload could slip in.
			upload = attachReceipt(alice, target, { name: 'a.jpg', bytes: jpeg() });
			await new Promise((resolve) => setTimeout(resolve, 400));
			await tx.transaction.deleteMany({ where: { id: target, userId: alice } });
		});
		expect(await upload).toEqual({ ok: false, reason: 'transaction' });
		await flushReceiptRemovals();
		expect([onDisk(alice), await pending(alice)]).toEqual([[], 0]);
	});
});

describe('a receipt with no transaction yet', () => {
	const waitingIds = async (userId: string) =>
		(await listWaitingReceipts(userId, 50)).receipts.map(({ id }) => id);
	const outcome = async (result: ReturnType<typeof linkReceipt>) => {
		const answer = await result;
		return answer.ok ? 'linked' : answer.reason;
	};

	it('is stored like any other, and listed newest first with the day it was added', async () => {
		const first = await kept(alice);
		await prisma.receipt.update({
			where: { id: first },
			data: { createdAt: new Date('2026-12-01T10:00:00.000Z') }
		});
		const second = await kept(alice, pdf(), 'invoice.pdf');
		const { total, receipts } = await listWaitingReceipts(alice, 50);
		const stored = (await readReceipt(alice, first))?.bytes;
		expect({
			total,
			ids: receipts.map(({ id }) => id),
			old: receipts[1],
			gps: stored?.includes(PLANTED),
			files: onDisk(alice).length,
			pending: await pending(alice)
		}).toEqual({
			total: 2,
			ids: [second, first],
			old: {
				id: first,
				fileName: 'ticket.jpg',
				format: 'jpeg',
				sizeBytes: stored?.length,
				available: true,
				addedAt: new Date('2026-12-01T10:00:00.000Z')
			},
			gps: false,
			files: 2,
			pending: 0
		});
		const short = await listWaitingReceipts(alice, 1);
		expect([short.total, short.receipts.map(({ id }) => id)]).toEqual([2, [second]]);
	});

	it('is found by its name, whatever the case and the accents, a page at a time', async () => {
		const rows = Array.from({ length: 60 }, (_, i) => ({
			userId: alice,
			fileId: `page-${alice}-${i}`,
			fileName: i % 2 ? `Été ${i}.pdf` : `Garage_${i}.pdf`,
			format: 'pdf' as const,
			sizeBytes: 1,
			sha256: '0'.repeat(64),
			createdAt: new Date(Date.UTC(2026, 0, 1, 0, i))
		}));
		await prisma.receipt.createMany({ data: rows });
		await prisma.receipt.create({ data: { ...rows[1], userId: bob, fileId: `page-${bob}` } });
		const read = async (search: string, page: string | null) => {
			const { paging, receipts } = await waitingReceiptsPage(alice, search, page);
			return [paging.total, paging.page, receipts.length, receipts[0]?.fileName];
		};
		expect([
			await read('', null),
			await read('', '2'),
			await read('', '9'),
			await read('ete', null),
			await read('GARAGE_58', null),
			await read('garage%58', null)
		]).toEqual([
			[60, 1, 50, 'Été 59.pdf'],
			[60, 2, 10, 'Été 9.pdf'],
			[60, 2, 10, 'Été 9.pdf'],
			[30, 1, 30, 'Été 59.pdf'],
			[1, 1, 1, 'Garage_58.pdf'],
			[0, 1, 0, undefined]
		]);
	});

	it('is refused for the same reasons, and leaves nothing behind', async () => {
		vi.stubEnv('BP_RECEIPT_MAX_MB', '1');
		const attempt = async (bytes: Uint8Array) => {
			const result = await keepReceipt(alice, { name: 'x.jpg', bytes });
			return result.ok ? 'stored' : result.reason;
		};
		const large = new Uint8Array(1_000_001);
		large.set(pdf());
		expect([
			await attempt(new Uint8Array()),
			await attempt(new TextEncoder().encode('<script>alert(1)</script>')),
			await attempt(jpeg().slice(0, 30)),
			await attempt(large)
		]).toEqual(['empty', 'format', 'damaged', 'too-large']);
		expect([onDisk(alice), await pending(alice), await waitingIds(alice)]).toEqual([[], 0, []]);
	});

	it('takes the same room as an attached one, each way', async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		const id = await kept(alice);
		await prisma.receipt.update({ where: { id }, data: { sizeBytes: 1_000_000 } });
		const target = await transaction(alice);
		const attach = () => attachReceipt(alice, target, { name: 'a.pdf', bytes: pdf() });
		const besideWaiting = await attach();
		await linkReceipt(alice, id, target);
		expect([besideWaiting, await keepReceipt(alice, { name: 'a.pdf', bytes: pdf() })]).toEqual([
			{ ok: false, reason: 'full' },
			{ ok: false, reason: 'full' }
		]);
	});

	it('sent again after a cut is kept once, unless its file is gone', async () => {
		const id = await kept(alice);
		const again = await kept(alice);
		expect([again, onDisk(alice).length, await pending(alice)]).toEqual([id, 1, 0]);
		rmSync(join(root, alice), { recursive: true });
		const anew = await kept(alice);
		expect([anew === id, onDisk(alice).length]).toEqual([false, 1]);
		// Another member's, or one already on a transaction, is another receipt.
		await linkReceipt(alice, anew, await transaction(alice));
		expect([(await kept(bob)) === id, (await kept(alice)) === anew]).toEqual([false, false]);
	});

	it('goes to a transaction with its file, once', async () => {
		const [id, target, other] = [await kept(alice), await transaction(alice), await transaction(alice)]; // prettier-ignore
		const file = await fileIdOf(id);
		expect([
			await outcome(linkReceipt(alice, id, target)),
			// Sent twice: the first answer again.
			await outcome(linkReceipt(alice, id, target)),
			await outcome(linkReceipt(alice, id, other)),
			(await listReceipts(alice, target)).map((receipt) => receipt.id),
			await listReceipts(alice, other),
			await waitingIds(alice),
			await fileIdOf(id),
			onDisk(alice)
		]).toEqual(['linked', 'linked', 'gone', [id], [], [], file, [file]]);
	});

	it('keeps the id of its transaction as stored, whatever the case it was sent in', async () => {
		const [id, target] = [await kept(alice), await transaction(alice)];
		// Found on MariaDB alone, whose text comparison ignores case.
		await linkReceipt(alice, id, target.toUpperCase());
		await attachReceipt(alice, target.toUpperCase(), { name: 'b.jpg', bytes: jpeg() });
		const rows = await prisma.receipt.findMany({ where: { userId: alice } });
		expect(rows.filter((row) => ![null, target].includes(row.transactionId))).toEqual([]);
	});

	it('is neither seen, read, linked nor deleted by another member', async () => {
		const [id, theirs, mine] = [await kept(alice), await transaction(bob), await transaction(alice)]; // prettier-ignore
		expect([
			await waitingIds(bob),
			await readReceipt(bob, id),
			await outcome(linkReceipt(bob, id, theirs)),
			await outcome(linkReceipt(alice, id, theirs)),
			await outcome(linkReceipt(alice, id, 'no-such-transaction')),
			await deleteReceipt(bob, id),
			await waitingIds(alice),
			// The calibration: the same calls answer the owner.
			(await readReceipt(alice, id))?.fileName,
			await outcome(linkReceipt(alice, id, mine)),
			await deleteReceipt(alice, id),
			onDisk(alice)
		]).toEqual([[], null, 'gone', 'transaction', 'transaction', false, [id], 'ticket.jpg', 'linked', true, []]); // prettier-ignore
	});

	it('does not go past the limit of a transaction when links race for the last place', async () => {
		const target = await transaction(alice);
		for (let n = 1; n < MAX_RECEIPTS_PER_TRANSACTION; n++)
			await attached(alice, target, pdfNumber(n));
		const ids = [await kept(alice), await kept(alice, pdf()), await kept(alice, png())];
		const raced = await Promise.all(ids.map((id) => outcome(linkReceipt(alice, id, target))));
		expect([
			raced.sort(),
			await prisma.receipt.count({ where: { transactionId: target } }),
			(await waitingIds(alice)).length
		]).toEqual([['linked', 'too-many', 'too-many'], MAX_RECEIPTS_PER_TRANSACTION, 2]);
	});

	it('stays when transactions are deleted, and goes with its member', async () => {
		const id = await kept(alice);
		const target = await transaction(alice);
		await attached(alice, target);
		await prisma.$transaction(async (tx) => {
			await queueReceiptFiles(tx, alice, { id: target });
			await tx.transaction.deleteMany({ where: { id: target, userId: alice } });
		});
		await flushReceiptRemovals();
		expect([await waitingIds(alice), onDisk(alice)]).toEqual([[id], [await fileIdOf(id)]]);

		const carol = await member();
		await kept(carol);
		await prisma.$transaction(async (tx) => {
			await queueReceiptFiles(tx, carol);
			await tx.user.delete({ where: { id: carol } });
		});
		await flushReceiptRemovals();
		expect([await prisma.receipt.count({ where: { userId: carol } }), existsSync(join(root, carol))]).toEqual([0, false]); // prettier-ignore
	});

	it('comes back whole from a backup, on another member and where it was made', async () => {
		const id = await kept(alice, jpeg(), 'café.jpg');
		const addedAt = new Date('2026-12-05T09:30:00.000Z');
		await prisma.receipt.update({ where: { id }, data: { createdAt: addedAt } });
		await attached(alice, await transaction(alice), pdf());
		const parsed = parseBackupExport(JSON.parse(JSON.stringify(await buildBackupExport(alice))));
		if (!parsed.success) throw parsed.error;
		const files: { name: string; bytes: Uint8Array }[] = [];
		for await (const file of archivedReceiptFiles(alice, parsed.data.receipts)) files.push(file);
		expect(files.map(({ name }) => name)).toContain(`receipts/2026-12-05_café_${id}.jpg`);

		await restoreBackup(bob, parsed.data);
		const missing = await missingReceipts(bob);
		for (const { bytes } of files) await returnReceiptFile(bob, bytes);
		const [back] = (await listWaitingReceipts(bob, 50)).receipts;
		expect({
			missing: [missing.sizes.length, missing.transactionIds.length],
			total: (await listWaitingReceipts(bob, 50)).total,
			back: [back.fileName, back.available, back.addedAt],
			files: onDisk(bob).length
		}).toEqual({
			missing: [2, 1],
			total: 1,
			back: ['café.jpg', true, addedAt],
			files: 2
		});

		const before = onDisk(alice);
		// Added since the backup: replaced with the rest.
		await kept(alice, png());
		await restoreBackup(alice, parsed.data);
		await flushReceiptRemovals();
		expect([(await listWaitingReceipts(alice, 50)).total, onDisk(alice), await pending(alice)]).toEqual([1, before, 0]); // prettier-ignore
	});

	it('comes back however many wait, past the limit of a transaction', async () => {
		const count = MAX_RECEIPTS_PER_TRANSACTION + 1;
		await prisma.receipt.createMany({
			data: Array.from({ length: count }, (_, n) => ({
				userId: alice,
				fileName: `${n}.pdf`,
				format: 'pdf' as const,
				sizeBytes: 9,
				sha256: hash(new Uint8Array([n]))
			}))
		});
		await restoreBackup(alice, await buildBackupExport(alice));
		expect((await listWaitingReceipts(alice, 50)).total).toBe(count);
	});

	it('leaves the file of a member without one as the version before reads it', async () => {
		await attached(alice, await transaction(alice));
		const { receipts } = await buildBackupExport(alice);
		expect(Object.keys(receipts[0]).sort()).toEqual([
			'fileName',
			'format',
			'id',
			'sha256',
			'sizeBytes',
			'transactionId'
		]);
	});
});

describe('a receipt linked by mistake', () => {
	const outcome = async (result: ReturnType<typeof unlinkReceipt>) => {
		const answer = await result;
		return answer.ok ? 'waiting' : answer.reason;
	};

	it('waits again with its file, and changes nothing else', async () => {
		const [target, other] = [await transaction(alice), await transaction(alice)];
		const [id, stays] = [await attached(alice, target), await attached(alice, target, png())];
		const row = () => prisma.receipt.findUniqueOrThrow({ where: { id } });
		const [before, files] = [await row(), onDisk(alice)];
		expect([
			await outcome(unlinkReceipt(alice, id, target)),
			// Sent twice: the first answer again.
			await outcome(unlinkReceipt(alice, id, target)),
			(await listReceipts(alice, target)).map((receipt) => receipt.id)
		]).toEqual(['waiting', 'waiting', [stays]]);
		expect(await row()).toEqual({ ...before, transactionId: null });
		expect([onDisk(alice), await pending(alice)]).toEqual([files, 0]);

		// Late, from a screen that still shows it where it was: it stays where it went since.
		await linkReceipt(alice, id, other);
		expect(await outcome(unlinkReceipt(alice, id, target))).toBe('gone');
		expect((await row()).transactionId).toBe(other);
	});

	it('is let go by its member alone', async () => {
		const [target, theirs] = [await transaction(alice), await transaction(bob)];
		const id = await attached(alice, target);
		expect([
			await outcome(unlinkReceipt(bob, id, target)),
			await outcome(unlinkReceipt(bob, id, theirs)),
			await outcome(unlinkReceipt(alice, 'no-such-receipt', target)),
			(await listReceipts(alice, target)).length,
			await outcome(unlinkReceipt(alice, id, target))
		]).toEqual(['gone', 'gone', 'gone', 1, 'waiting']);
	});
});

describe('the transactions proposed for a receipt that waits', () => {
	const ADDED = new Date('2026-12-10T18:30:00.000Z');
	const day = (d: string) => new Date(`2026-12-${d}T00:00:00.000Z`);
	async function waitingReceipt(userId = alice) {
		const id = await kept(userId);
		await prisma.receipt.update({ where: { id }, data: { createdAt: ADDED } });
		return id;
	}
	/** What each transaction is here for, by its id: the name a member reads is cleaned. */
	const roles = new Map<string, string>();
	async function dated(role: string, data: Record<string, unknown>, userId = alice) {
		const id = await transaction(userId);
		await prisma.transaction.update({ where: { id }, data });
		roles.set(id, role);
		return id;
	}
	const proposed = async (receiptId: string, amount = '', userId = alice) => {
		const answer = await proposeTransactions(userId, receiptId, amount);
		return answer.ok ? answer.transactions.map(({ id }) => roles.get(id)) : answer.reason;
	};

	it('are those of the week around the day it was added, the closest first', async () => {
		const id = await waitingReceipt();
		await dated('two days after', { date: day('12') });
		await dated('a week before', { date: day('03') });
		await dated('eight days before', { date: day('02') });
		await dated('a week after', { date: day('17') });
		await dated('eight days after', { date: day('18') });
		await dated('the day before', { date: day('09') });
		// First, so that the order of the rows alone would put it last.
		await dated('same day', { date: day('10') });
		const sameDay = await dated('same day, has one', { date: day('10') });
		await attached(alice, sameDay, png());
		await dated('of another member', { date: day('10') }, bob);
		expect(await proposed(id)).toEqual([
			'same day',
			'same day, has one',
			'the day before',
			'two days after',
			'a week after',
			'a week before'
		]);
	});

	it('are those of the exact amount once it is typed, whatever their day, sign or currency', async () => {
		const id = await waitingReceipt();
		await dated('typed by hand', { amountCents: -5500, date: day('08') });
		await dated('imported', { amountCents: 5500, type: 'expense', date: day('09') });
		await dated('last year', { amountCents: -5500, date: new Date('2025-12-10T00:00:00.000Z') });
		await dated('yen', { amountCents: -55, currency: 'JPY', exponent: 0, date: day('11') });
		await dated('dinar', { amountCents: -55000, currency: 'KWD', exponent: 3, date: day('13') });
		await dated('one cent more', { amountCents: -5501, date: day('10') });
		await dated('55 cents', { amountCents: -55, date: day('10') });
		const all = ['yen', 'imported', 'typed by hand', 'dinar', 'last year'];
		expect(await proposed(id, '55')).toEqual(all);
		// Cents typed: no longer an amount in yen, which has none.
		const withCents = all.filter((role) => role !== 'yen');
		expect([await proposed(id, ' 55,00 '), await proposed(id, '-55.00')]).toEqual([withCents, withCents]); // prettier-ignore
		expect([await proposed(id, '55,01'), await proposed(id, '56')]).toEqual([
			['one cent more'],
			[]
		]);
		// No amount: looked for in the names, and found in none.
		for (const text of ['abc', '0', '5,5,5', '1e3', '9'.repeat(40), '1,23456']) {
			expect([text, await proposed(id, text)]).toEqual([text, []]);
		}
	});

	it('are not searched in decimals that no transaction of the member has', async () => {
		const id = await waitingReceipt();
		expect([await proposed(id, '1,250'), await proposed(id, '12')]).toEqual([[], []]);
		await dated('of another member', { amountCents: 1250, exponent: 3, currency: 'KWD' }, bob);
		await dated('mine', { amountCents: -125000 });
		expect([await proposed(id, '1,250'), await proposed(id, '1250')]).toEqual([[], ['mine']]);
		await dated('dinar', { amountCents: -1250, exponent: 3, currency: 'KWD' });
		expect(await proposed(id, '1,250')).toEqual(['dinar']);
	});

	it('are those of a name or of a day, whatever the day of the photo (#1990)', async () => {
		const id = await waitingReceipt();
		await dated('garage', { label: 'GARAGE DU PARC 55', date: new Date('2026-09-14T00:00:00Z') });
		await dated('same garage, before', { label: 'Garage du Parc', date: new Date('2025-03-02T00:00:00Z') }); // prettier-ignore
		await dated('same day', { label: 'Café', date: new Date('2026-09-14T00:00:00Z') });
		await dated('near the photo', { label: 'Shoes', date: day('10') });
		await dated('of another member', { label: 'Garage', date: new Date('2026-09-14T00:00:00Z') }, bob); // prettier-ignore
		const garages = ['garage', 'same garage, before'];
		for (const text of ['garage', ' GARAGE du pärc ']) expect(await proposed(id, text)).toEqual(garages); // prettier-ignore
		const ofThatDay = new Set(['garage', 'same day']);
		for (const text of ['14/09/2026', '14/9', '14.09.26', '14-09-2026', '14092026', '2026-09-14'])
			expect([text, new Set(await proposed(id, text))]).toEqual([text, ofThatDay]);
		await dated('of 12.05', { amountCents: -1205, date: day('01') });
		await dated('on 12 May', { amountCents: -900, date: new Date('2026-05-12T00:00:00Z') });
		expect([await proposed(id, '12.05'), await proposed(id, '12/05')]).toEqual([
			['of 12.05'],
			['on 12 May']
		]);
		await dated('over a thousand', { amountCents: -123456, date: day('02') });
		for (const text of ['1,234.56', '1.234,56', '1 234,56 €', '$1234.56'])
			expect([text, await proposed(id, text)]).toEqual([text, ['over a thousand']]);
		// Neither a pattern for the database, nor a day that is none, nor the figures of a name.
		for (const text of ['%', '_', '31/02/2026', '55'])
			expect([text, await proposed(id, text)]).toEqual([text, []]);
	});

	it('say what the member reads elsewhere, signed as an expense or an income', async () => {
		const id = await waitingReceipt();
		const imported = await dated('imported', {
			label: 'CAFE',
			amountCents: 420,
			type: 'expense',
			date: day('10')
		});
		const answer = await proposeTransactions(alice, id, '4.2');
		expect(answer).toEqual({
			ok: true,
			transactions: [
				{
					id: imported,
					date: '2026-12-10',
					label: 'Cafe',
					amountCents: -420,
					currency: 'EUR',
					exponent: 2,
					hasReceipt: false
				}
			]
		});
	});

	it('stop at a number that fits a window, the closest on both sides', async () => {
		const id = await waitingReceipt();
		for (let n = 0; n < MAX_PROPOSED; n++) {
			await dated(`before ${n}`, { amountCents: 700, date: new Date(Date.UTC(2026, 11, 9 - n)) });
			await dated(`after ${n}`, { amountCents: 700, date: new Date(Date.UTC(2026, 11, 11 + n)) });
		}
		const found = await proposed(id, '7');
		expect(found).toHaveLength(MAX_PROPOSED);
		expect(new Set(found)).toEqual(
			new Set(Array.from({ length: MAX_PROPOSED / 2 }, (_, n) => [`before ${n}`, `after ${n}`]).flat()) // prettier-ignore
		);
	});

	it("are asked for by the member's own waiting receipt alone", async () => {
		const id = await waitingReceipt();
		const target = await dated('Shoes', { date: day('10') });
		await dated('of the other', { date: day('10') }, bob);
		expect([await proposed(id, '', bob), await proposed('no-such-receipt'), await proposed(id)]).toEqual(['gone', 'gone', ['Shoes']]); // prettier-ignore
		await linkReceipt(alice, id, target);
		expect(await proposed(id)).toBe('gone');
	});
});

describe('a restored backup gets its files back', () => {
	const waiting = async (userId: string, bytes: Uint8Array) =>
		(
			await prisma.receipt.create({
				data: {
					userId,
					transactionId: await transaction(userId),
					fileName: 'warranty.png',
					format: 'png',
					sizeBytes: bytes.length,
					sha256: hash(bytes)
				},
				select: { id: true }
			})
		).id;

	it('by what the bytes are, among the receipts of this member that wait for one', async () => {
		const bytes = png();
		const mine = await waiting(alice, bytes);
		const missing = (await missingReceipts(alice)).sizes.length;
		const answers = [
			await returnReceiptFile(bob, bytes),
			await returnReceiptFile(alice, pdf()),
			await returnReceiptFile(alice, bytes),
			// Sent again after a cut: nothing is stored twice.
			await returnReceiptFile(alice, bytes)
		];
		const receipt = await readReceipt(alice, mine);
		const row = await prisma.receipt.findUniqueOrThrow({
			where: { id: mine },
			select: { sha256: true }
		});
		expect({
			missing,
			answers,
			left: (await missingReceipts(alice)).sizes.length,
			files: onDisk(alice).length,
			hashed: receipt?.bytes ? hash(receipt.bytes) === row.sha256 : null,
			gps: receipt?.bytes?.includes(PLANTED)
		}).toEqual({
			missing: 1,
			answers: [
				{ ok: false, reason: 'unexpected' },
				{ ok: false, reason: 'unexpected' },
				{ ok: true, id: mine },
				{ ok: true, id: mine }
			],
			left: 0,
			files: 1,
			hashed: true,
			gps: false
		});
	});

	it('up to this server’s place, whatever the ones still waiting will need', async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		const first = await waiting(alice, jpeg());
		await waiting(alice, pdf());
		await prisma.receipt.updateMany({
			where: { transaction: { userId: alice }, id: { not: first } },
			data: { sizeBytes: 5_000_000 }
		});
		expect(await returnReceiptFile(alice, jpeg())).toEqual({ ok: true, id: first });
	});

	it('at a size this server no longer takes from an upload', async () => {
		vi.stubEnv('BP_RECEIPT_MAX_MB', '1');
		const bytes = new Uint8Array(1_500_000).fill(0x20);
		bytes.set(pdf());
		bytes.set(new TextEncoder().encode('%%EOF'), bytes.length - 5);
		const id = await waiting(alice, bytes);
		expect(await returnReceiptFile(alice, bytes)).toEqual({ ok: true, id });
	});

	it('under a name that says what the bytes are', async () => {
		const id = await waiting(alice, jpeg());
		await returnReceiptFile(alice, jpeg());
		expect((await readReceipt(alice, id))?.fileName).toBe('warranty.jpg');
	});

	it('and a file lost from the disk is asked for again', async () => {
		const target = await transaction(alice);
		const id = await attached(alice, target);
		const { bytes } = (await readReceipt(alice, id)) ?? {};
		rmSync(join(root, alice), { recursive: true });
		// Its own size is not counted against it.
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		await prisma.receipt.update({ where: { id }, data: { sizeBytes: 1_000_000 } });
		const lost = [
			(await missingReceipts(alice)).sizes.length,
			(await listReceipts(alice, target))[0].available,
			(await readReceipt(alice, id))?.bytes
		];
		await returnReceiptFile(alice, bytes ?? new Uint8Array());
		expect([lost, (await missingReceipts(alice)).sizes.length, onDisk(alice).length]).toEqual([
			[1, false, null],
			0,
			1
		]);
	});

	it('and the files lost beside it take no room either', async () => {
		const target = await transaction(alice);
		const ids = [await attached(alice, target), await attached(alice, target, pdf())];
		const { bytes } = (await readReceipt(alice, ids[0])) ?? {};
		rmSync(join(root, alice), { recursive: true });
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		await prisma.receipt.updateMany({
			where: { id: { in: ids } },
			data: { sizeBytes: 1_000_000 }
		});
		expect(await missingReceipts(alice)).toEqual({
			sizes: [1_000_000, 1_000_000],
			transactionIds: [target]
		});
		expect((await returnReceiptFile(alice, bytes ?? new Uint8Array())).ok).toBe(true);
	});
});

describe('a backup and its receipts', () => {
	const archived = async (userId: string) => {
		const backup = parseBackupExport(JSON.parse(JSON.stringify(await buildBackupExport(userId))));
		if (!backup.success) throw backup.error;
		const files: { name: string; bytes: Uint8Array }[] = [];
		for await (const file of archivedReceiptFiles(userId, backup.data.receipts)) files.push(file);
		return { backup: backup.data, files };
	};
	const shown = (userId: string) =>
		prisma.receipt.findMany({
			where: { transaction: { userId } },
			orderBy: { fileName: 'asc' },
			select: {
				fileName: true,
				sizeBytes: true,
				sha256: true,
				transaction: { select: { label: true } }
			}
		});
	const plain = (rows: Awaited<ReturnType<typeof shown>>) =>
		rows.map((r) => [r.fileName, r.sizeBytes, r.sha256, r.transaction?.label]);

	it('moves to another member whole, and only that member can fill it', async () => {
		const target = await transaction(alice);
		await attached(alice, target);
		await attachReceipt(alice, target, { name: 'facture été.pdf', bytes: pdf() });
		const { backup, files } = await archived(alice);
		// A hand-edited file: the name is cleaned like an upload's.
		backup.receipts.find(({ format }) => format === 'jpeg')!.fileName = '../ticket\u202E.jpg';
		expect(files.map(({ name }) => name.replace(/_[a-z0-9]+\./, '_ID.')).sort()).toEqual([
			'receipts/2026-12-01_facture été_ID.pdf',
			'receipts/2026-12-01_ticket_ID.jpg'
		]);

		await restoreBackup(bob, backup);
		expect((await shown(bob)).map((r) => r.fileName)).toEqual(['facture été.pdf', 'ticket.jpg']);
		const waiting = (await missingReceipts(bob)).sizes.sort();
		const sent = [];
		for (const { bytes } of files) sent.push((await returnReceiptFile(bob, bytes)).ok);
		expect({
			waiting,
			sent,
			left: (await missingReceipts(bob)).sizes,
			same: plain(await shown(bob)),
			aliceFiles: onDisk(alice).length,
			bobFiles: onDisk(bob).length
		}).toEqual({
			waiting: files.map(({ bytes }) => bytes.length).sort(),
			sent: [true, true],
			left: [],
			same: plain(await shown(alice)),
			aliceFiles: 2,
			bobFiles: 2
		});
	});

	it('restored where it was made, keeps the files it lists and removes the others', async () => {
		const target = await transaction(alice);
		await attached(alice, target);
		// The same picture twice: two rows, two files.
		await attached(alice, await transaction(alice));
		const listed = onDisk(alice);
		const { backup } = await archived(alice);
		await attachReceipt(alice, target, { name: 'later.pdf', bytes: pdf() });
		const before = onDisk(alice).length;
		await restoreBackup(alice, backup);
		await flushReceiptRemovals();
		expect({
			before,
			files: onDisk(alice),
			missing: (await missingReceipts(alice)).sizes,
			names: (await shown(alice)).map((r) => r.fileName),
			pending: await pending(alice)
		}).toEqual({
			before: 3,
			files: listed,
			missing: [],
			names: ['ticket.jpg', 'ticket.jpg'],
			pending: 0
		});
	});

	it('refuses a receipt of a transaction the file does not hold, and too many on one', async () => {
		await attached(alice, await transaction(alice));
		const { backup } = await archived(alice);
		const [receipt] = backup.receipts;
		const reason = async (receipts: typeof backup.receipts) =>
			restoreBackup(alice, { ...backup, receipts }).then(
				() => 'restored',
				(caught) => (caught as { reason?: string }).reason
			);
		expect([
			await reason([{ ...receipt, transactionId: 'elsewhere' }]),
			await reason(Array.from({ length: 11 }, () => receipt)),
			onDisk(alice).length,
			await reason([receipt])
		]).toEqual(['unknown_receipt_transaction', 'receipt_count', 1, 'restored']);
	});
});

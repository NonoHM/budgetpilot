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
import { jpeg, pdf, PLANTED, png } from '$lib/domain/receipts/fixtures.testing';
import { MAX_RECEIPTS_PER_MEMBER, MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { archivedReceiptFiles } from './backup';
import { deleteImportBatch } from '$lib/server/import/deleteBatch';
import { flushReceiptRemovals, queueReceiptFiles } from './removals';
import {
	attachReceipt,
	missingReceipts,
	deleteReceipt,
	listReceipts,
	readReceipt as openReceipt,
	returnReceiptFile
} from './service';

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
			await prisma.receipt.count({ where: { transaction: { userId: { in: users } } } })
		]).toEqual([[], [], 0, 0]);
	});

	it('holds the count per transaction when uploads race for the last place', async () => {
		const target = await transaction(alice);
		for (let n = 1; n < MAX_RECEIPTS_PER_TRANSACTION; n++) await attached(alice, target);
		const raced = await Promise.all(
			[1, 2, 3].map(() => attachReceipt(alice, target, { name: 'a.jpg', bytes: jpeg() }))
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

	it("counts the member's own bytes and files, not another's", async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '1');
		const row = (transactionId: string, sizeBytes: number, n = 0) => ({
			transactionId,
			fileName: 'old.pdf',
			format: 'pdf' as const,
			sizeBytes,
			sha256: hash(new Uint8Array([n]))
		});
		const outcome = async (userId: string, target: string) => {
			const result = await attachReceipt(userId, target, { name: 'a.jpg', bytes: jpeg() });
			return result.ok ? 'stored' : result.reason;
		};
		const mine = await transaction(alice);
		await prisma.receipt.create({ data: row(await transaction(bob), 1_000_000) });
		const besideBob = await outcome(alice, mine);
		await prisma.receipt.create({ data: row(await transaction(alice), 1_000_000) });
		const overBytes = await outcome(alice, mine);

		await prisma.receipt.deleteMany({ where: { transaction: { userId: alice } } });
		const crowded = await transaction(alice);
		for (let at = 0; at < MAX_RECEIPTS_PER_MEMBER; at += 1000) {
			await prisma.receipt.createMany({
				data: Array.from({ length: 1000 }, (_, n) => row(crowded, 1, n))
			});
		}
		expect([besideBob, overBytes, await outcome(alice, mine)]).toEqual(['stored', 'full', 'full']);
	});

	it('adds up more bytes than a 32-bit number holds', async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '3072');
		const target = await transaction(alice);
		await prisma.receipt.createMany({
			data: Array.from({ length: 160 }, () => ({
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

describe('a restored backup gets its files back', () => {
	const waiting = async (userId: string, bytes: Uint8Array) =>
		(
			await prisma.receipt.create({
				data: {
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
		const ids = [await attached(alice, target), await attached(alice, target)];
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
		rows.map((r) => [r.fileName, r.sizeBytes, r.sha256, r.transaction.label]);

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

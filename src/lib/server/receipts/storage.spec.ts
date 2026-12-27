import { mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openReceiptFile, writeReceiptFile } from './storage';

/** The server's own open files, read where Linux lists them. */
const openUnder = (directory: string) =>
	readdirSync('/proc/self/fd').filter((fd) => {
		try {
			return readlinkSync(`/proc/self/fd/${fd}`).startsWith(directory);
		} catch {
			return false;
		}
	}).length;

describe('openReceiptFile', () => {
	const bytes = new Uint8Array(200_000).map((_, index) => index % 251);
	let root: string;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), 'receipts-'));
		vi.stubEnv('BP_RECEIPTS_DIR', root);
		await writeReceiptFile('user-a', 'file-a', bytes);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(root, { recursive: true });
	});

	it('gives the whole file, a block at a time', async () => {
		const file = await openReceiptFile('user-a', 'file-a');
		const blocks: Uint8Array[] = [];
		for await (const block of file!.stream) blocks.push(block);
		expect(file!.size).toBe(200_000);
		expect(Math.max(...blocks.map(({ length }) => length))).toBeLessThanOrEqual(65_536);
		expect(Buffer.concat(blocks).equals(bytes)).toBe(true);
	});

	it('is null for a file that is not there', async () => {
		expect(await openReceiptFile('user-a', 'file-b')).toBeNull();
	});

	it.runIf(process.platform === 'linux')('leaves no file open, whoever stops reading', async () => {
		const unread = await openReceiptFile('user-a', 'file-a');
		const left = await openReceiptFile('user-a', 'file-a');
		const reader = left!.stream.getReader();
		await reader.read();
		const during = openUnder(root);
		await reader.cancel();
		const after = openUnder(root);
		await new Response((await openReceiptFile('user-a', 'file-a'))!.stream).arrayBuffer();
		expect([unread!.size, during, after, openUnder(root)]).toEqual([200_000, 1, 0, 0]);
	});
});

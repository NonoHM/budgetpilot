import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { backupArchive } from '$lib/server/backup/archive';
import { isZip } from '$lib/zip/read';
import { BACKUP_JSON_NAME, readBackupArchive } from './archive';
import { ascii } from './fixtures.testing';

/** What the app writes (#1459), what a member's own tool makes of it, and what is no backup at all. */

const text = async (blob: Blob | null | undefined) => (blob ? await blob.text() : null);
const opened = async (blob: Blob) => {
	const archive = await readBackupArchive(blob);
	if (!archive) return null;
	return {
		json: await text(archive.json),
		receipts: await Promise.all(
			archive.receipts.map(async (r) => [r.size, await text(await r.read())])
		)
	};
};
async function* files(...entries: [string, Uint8Array][]) {
	for (const [name, bytes] of entries) yield { name, bytes };
}

describe('the backup archive', () => {
	it('comes back whole, a receipt holding a zip signature included', async () => {
		const nested = new Uint8Array([...ascii('%PDF PK'), 3, 4, ...ascii('PK'), 1, 2, 80, 75, 5, 6]);
		const stream = backupArchive(
			'{"a":1}',
			files(['receipts/é.pdf', nested], ['receipts/b.jpg', ascii('b')])
		);
		expect(await opened(await new Response(stream).blob())).toEqual({
			json: '{"a":1}',
			receipts: [
				[nested.length, new TextDecoder().decode(nested)],
				[1, 'b']
			]
		});
	});

	it('reads one file at a time, only when the download asks for it', async () => {
		let read = 0;
		async function* counted() {
			for (; read < 50;) {
				read++;
				yield { name: `receipts/${read}.jpg`, bytes: new Uint8Array(100_000) };
			}
		}
		const reader = backupArchive('{}', counted()).getReader();
		await reader.read();
		await new Promise((done) => setTimeout(done, 20));
		const early = read;
		await reader.cancel();
		expect(early).toBeLessThan(5);
	});

	it('passes on a failure to read instead of ending as if complete', async () => {
		async function* failing(): AsyncGenerator<{ name: string; bytes: Uint8Array }> {
			yield { name: 'receipts/a.jpg', bytes: ascii('a') };
			throw new Error('disk');
		}
		await expect(new Response(backupArchive('{}', failing())).blob()).rejects.toThrow();
	});

	it('is read after a computer unpacked it and compressed it again', async () => {
		const zipped = zipSync({
			'my backup': {
				[BACKUP_JSON_NAME]: ascii('{"compressed":true}'.repeat(50)),
				receipts: { 'a.pdf': ascii('receipt'.repeat(50)), '.DS_Store': ascii('x') }
			},
			__MACOSX: { receipts: { '._a.pdf': ascii('fork') } },
			'other.txt': ascii('not ours')
		});
		expect(await opened(new Blob([zipped]))).toEqual({
			json: '{"compressed":true}'.repeat(50),
			receipts: [[350, 'receipt'.repeat(50)]]
		});
	});

	it('refuses what is not one: no JSON, cut short, or not a zip', async () => {
		const whole = zipSync({ [BACKUP_JSON_NAME]: ascii('{}') });
		expect([
			await opened(new Blob([zipSync({ 'a.json': ascii('{}') })])),
			await opened(new Blob([whole.slice(0, -30)])),
			await opened(new Blob([ascii('{}')])),
			await opened(new Blob([])),
			(await opened(new Blob([whole])))?.json
		]).toEqual([null, null, null, null, '{}']);
	});

	it('stops at the size an entry states, whatever it unpacks to', async () => {
		const zipped = zipSync({
			[BACKUP_JSON_NAME]: ascii('{}'),
			receipts: { 'a.pdf': new Uint8Array(1_000_000) }
		});
		const view = new DataView(zipped.buffer);
		// The uncompressed size of the last central directory entry, rewritten to 10.
		for (let at = zipped.length - 22; at > 0; at--) {
			if (view.getUint32(at, true) === 0x02014b50) {
				view.setUint32(at + 24, 10, true);
				break;
			}
		}
		const archive = await readBackupArchive(new Blob([zipped]));
		await expect(archive?.receipts[0].read()).rejects.toThrow('size');
	});

	it('tells a zip from a JSON file by its first bytes', async () => {
		expect([
			await isZip(new Blob([zipSync({ a: ascii('a') })])),
			await isZip(new Blob(['{"PK":1}'])),
			await isZip(new Blob([]))
		]).toEqual([true, false, false]);
	});
});

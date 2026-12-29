import { describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { zipStream, type ArchiveFile } from './stream';

const files = [
	{ name: 'Été.txt', bytes: strToU8('one '.repeat(1000)) },
	{ name: 'b.txt', bytes: strToU8('two') }
];
const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
	new Uint8Array(
		await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer()
	);

describe('zipStream', () => {
	it.each([true, false])('gives back every file, compressed or not (%s)', async (compress) => {
		const bytes = await bytesOf(zipStream(files.map((file) => ({ ...file, compress }))));
		expect(
			Object.entries(unzipSync(bytes)).map(([name, content]) => [name, strFromU8(content)])
		).toEqual([
			['Été.txt', 'one '.repeat(1000)],
			['b.txt', 'two']
		]);
		expect(bytes.length < 4000).toBe(compress);
	});

	it('says in both headers of a file that its sizes follow it', async () => {
		const bytes = await bytesOf(zipStream(files));
		const view = new DataView(bytes.buffer);
		const flags: Record<number, number[]> = { 0x04034b50: [], 0x02014b50: [] };
		for (let at = 0; at < bytes.length - 10; at++) {
			const mark = view.getUint32(at, true);
			if (mark in flags)
				flags[mark].push(view.getUint16(at + (mark === 0x04034b50 ? 6 : 8), true) & 8);
		}
		expect(Object.values(flags)).toEqual([
			[8, 8],
			[8, 8]
		]);
	});

	it('takes a file as a stream, a block at a time, and closes it on a cancel', async () => {
		let read = 0;
		let closed = 0;
		const blocks = (count: number) =>
			new ReadableStream<Uint8Array>(
				{
					pull(controller) {
						if (read === count) return controller.close();
						read += 1;
						controller.enqueue(strToU8(`block ${read} `));
					},
					cancel: () => void (closed += 1)
				},
				{ highWaterMark: 0 }
			);
		for (const compress of [true, false]) {
			read = 0;
			const whole = await bytesOf(zipStream([{ name: 'a', bytes: blocks(3), compress }, files[1]]));
			expect(Object.values(unzipSync(whole)).map((content) => strFromU8(content))).toEqual([
				'block 1 block 2 block 3 ',
				'two'
			]);
		}

		read = 0;
		const reader = zipStream([{ name: 'a', bytes: blocks(1000) }]).getReader();
		await reader.read();
		await reader.read();
		expect(read).toBeLessThan(5);
		await reader.cancel();
		expect(closed).toBe(1);
	});

	it('opens no file once cancelled, even one that was being looked for', async () => {
		let find: ((file: ArchiveFile) => void) | undefined;
		let read = 0;
		let closed = 0;
		const late = new ReadableStream<Uint8Array>(
			{ pull: () => void (read += 1), cancel: () => void (closed += 1) },
			{ highWaterMark: 0 }
		);
		const reader = zipStream(
			(async function* () {
				yield files[0];
				yield await new Promise<ArchiveFile>((resolve) => (find = resolve));
			})()
		).getReader();
		const reading = (async () => {
			while (!(await reader.read()).done);
		})();
		const found = await vi.waitUntil(() => find);
		const cancelled = reader.cancel();
		found({ name: 'late', bytes: late });
		await Promise.all([cancelled, reading]);
		await new Promise((resolve) => setTimeout(resolve, 20));
		// A file opened here would have nobody left to close it: Node ends the process for that.
		expect([read, closed]).toEqual([0, 1]);
	});

	it('fails the download when a file cannot be read to its end', async () => {
		const broken = new ReadableStream<Uint8Array>({
			pull: () => Promise.reject(new Error('disk'))
		});
		await expect(bytesOf(zipStream([{ name: 'a', bytes: broken }]))).rejects.toThrow('disk');
	});

	it('asks for the next file only once the last has left, and for none after a cancel', async () => {
		let asked = 0;
		let closed = false;
		const reader = zipStream(
			(function* () {
				try {
					for (;;) {
						asked += 1;
						yield { name: `${asked}`, bytes: strToU8('x') };
					}
				} finally {
					closed = true;
				}
			})()
		).getReader();
		await reader.read();
		await reader.cancel();
		expect([asked, closed]).toEqual([1, true]);
	});
});

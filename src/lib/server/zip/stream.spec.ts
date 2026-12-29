import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { zipStream } from './stream';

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
		const bytes = await bytesOf(zipStream(files, { compress }));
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

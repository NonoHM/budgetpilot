import { crc32, deflateSync } from 'node:zlib';

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const ends = Buffer.alloc(8);
	ends.writeUInt32BE(data.length, 0);
	ends.writeUInt32BE(crc32(body), 4);
	return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
}

/** A PNG of one colour, or a broken one: every part can be given. */
export function png({
	width = 4,
	height = 2,
	color = [200, 30, 30, 255],
	pixels,
	header = {},
	headerTail = [],
	extra = []
}: {
	width?: number;
	height?: number;
	color?: number[];
	/** What is compressed in place of the picture. */
	pixels?: Uint8Array;
	header?: { depth?: number; type?: number; interlace?: number };
	/** Bytes the header holds after its own 13. */
	headerTail?: Uint8Array[];
	extra?: [type: string, data: Uint8Array][];
} = {}): Uint8Array<ArrayBuffer> {
	const row = [0, ...Array.from({ length: width }, () => color).flat()];
	const raw = pixels ?? Uint8Array.from(Array.from({ length: height }, () => row).flat());
	const ihdr = new Uint8Array(13);
	const view = new DataView(ihdr.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	ihdr.set([header.depth ?? 8, header.type ?? (color.length === 4 ? 6 : 2), 0, 0, header.interlace ?? 0], 8); // prettier-ignore
	return new Uint8Array(
		Buffer.concat([
			Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
			pngChunk('IHDR', Buffer.concat([ihdr, ...headerTail])),
			...extra.map(([type, data]) => pngChunk(type, data)),
			pngChunk('IDAT', deflateSync(raw)),
			pngChunk('IEND', new Uint8Array())
		])
	);
}

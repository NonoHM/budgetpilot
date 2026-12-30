import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { HIDDEN_AMOUNT } from './money/display';

// The two embedded fonts, read from the files that ship. The defect this exists for is silent: a
// character a font lacks is drawn from a fallback face, so U+202F, the space inside every French
// amount, came out at another width while the page looked fine. Fonts are written by
// scripts/fonts/build.py.
const dir = fileURLToPath(new URL('./assets/fonts/', import.meta.url));
const FONTS = ['bricolage-grotesque', 'stack-sans-text'];

const KNOWN_TAGS = 63; // flag value meaning « the tag follows as four bytes » (WOFF2 §4.1)
const CMAP = 0;
const GLYF = 10;
const LOCA = 11;

/** Code points of a WOFF2 file's format 4 and 12 cmap subtables. */
function codePoints(file: Buffer): Set<number> {
	if (file.toString('latin1', 0, 4) !== 'wOF2') throw new Error('not a WOFF2 file');
	let at = 48;
	const base128 = () => {
		let value = 0;
		for (;;) {
			const byte = file[at++];
			value = value * 128 + (byte & 127);
			if (byte < 128) return value;
		}
	};
	let offset = 0;
	let cmapAt = -1;
	for (let i = file.readUInt16BE(12); i > 0; i--) {
		const flags = file[at++];
		const tag = flags & 63;
		const custom = tag === KNOWN_TAGS ? file.toString('latin1', at, (at += 4)) : '';
		const version = flags >> 6;
		let length = base128();
		// glyf and loca are transformed at version 0, every other table at a non-zero version.
		if (tag === GLYF || tag === LOCA ? version === 0 : version !== 0) length = base128();
		if (tag === CMAP || custom === 'cmap') cmapAt = offset;
		offset += length;
	}
	const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
	const cmap = data.subarray(cmapAt);
	const points = new Set<number>();
	for (let i = 0; i < cmap.readUInt16BE(2); i++) {
		const table = cmap.subarray(cmap.readUInt32BE(8 + 8 * i));
		const format = table.readUInt16BE(0);
		if (format === 12) {
			for (let g = 0; g < table.readUInt32BE(12); g++) {
				const end = table.readUInt32BE(20 + 12 * g);
				for (let c = table.readUInt32BE(16 + 12 * g); c <= end; c++) points.add(c);
			}
		} else if (format === 4) {
			const size = table.readUInt16BE(6);
			for (let s = 0; s < size; s += 2) {
				const end = table.readUInt16BE(14 + s);
				for (let c = table.readUInt16BE(16 + size + s); c <= end; c++) points.add(c);
			}
		}
	}
	return points;
}

function strings(value: unknown): string[] {
	if (typeof value === 'string') return [value];
	return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
}

describe('embedded fonts', () => {
	// `Intl` writes these into amounts, dates and percentages; no catalogue holds them.
	const formatted = `0123456789\u202f\u00a0\u2212-+,.%€$£¥ /:${HIDDEN_AMOUNT}`;
	const catalogues = ['en', 'fr'].map((locale) =>
		strings(JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'))).join('')
	);

	it.each(FONTS)('%s draws every character of both catalogues, amounts and dates', (name) => {
		const points = codePoints(readFileSync(`${dir}${name}.woff2`));
		// Calibration: the reader sees a present letter and an absent one (a CJK ideograph).
		expect([points.has(0x41), points.has(0x4e00)]).toEqual([true, false]);

		const written = [...new Set(catalogues.join('') + formatted)].filter((c) => c >= ' ');
		expect(written.length).toBeGreaterThan(100);
		expect(written.filter((c) => !points.has(c.codePointAt(0)!))).toEqual([]);
	});

	it('ships each font with its licence, and no other font', () => {
		expect(readdirSync(dir).sort()).toEqual(FONTS.map((name) => `${name}.woff2`));
		for (const name of FONTS) {
			const licence = readFileSync(`static/fonts/${name}.OFL.txt`, 'utf8');
			expect(licence).toMatch(/^Copyright .+/);
			expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
		}
	});
});

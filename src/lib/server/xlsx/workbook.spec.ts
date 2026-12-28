import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { readSheet } from 'read-excel-file/node';
import { money } from '$lib/domain/money';
import { workbookStream, type Cell } from './workbook';

async function bytesOf(rows: Iterable<Cell[]>): Promise<Uint8Array> {
	const stream = workbookStream({
		name: 'Transactions',
		columns: [
			{ header: 'A', width: 12 },
			{ header: 'B', width: 12 }
		],
		rows
	});
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
const sheetOf = async (rows: Cell[][]) =>
	strFromU8(unzipSync(await bytesOf(rows))['xl/worksheets/sheet1.xml']);
const amount = (minorUnits: number, exponent: number): Cell => ({
	kind: 'amount',
	value: money(minorUnits, 'EUR', exponent)
});
const text = (value: string): Cell => ({ kind: 'text', value });
const readBack = async (rows: Cell[][]) =>
	(await readSheet(Buffer.from(await bytesOf(rows)))).slice(1);

describe('the workbook', () => {
	it('gives back typed cells: a day, an amount, a text, and nothing', async () => {
		const day = new Date('2026-07-01T00:00:00.000Z');
		expect(
			await readBack([
				[{ kind: 'day', value: day }, amount(-123450, 2)],
				[text('Café & <b> "x"'), null]
			])
		).toEqual([
			[day, -1234.5],
			['Café & <b> "x"', null]
		]);
	});

	// ASVS v5.0.0-1.2.10. The list is the requirement's own, plus a lead a reader discards.
	it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\0=1+1'])(
		'puts a quote before a text that starts as a formula: %j',
		async (value) => {
			const [[cell]] = await readBack([[text(value), null]]);
			expect(String(cell).startsWith("'")).toBe(true);
			expect(String(cell).slice(1)).toBe(value.replace('\0', ''));
		}
	);

	it('leaves a negative amount a number, and writes no formula', async () => {
		const xml = await sheetOf([[amount(-1230, 2), text('=1')]]);
		expect(xml).toContain('<v>-12.30</v>');
		expect(xml).not.toContain('<f');
	});

	it('keeps a text that looks like an escaped character as it was typed', async () => {
		// A reader turns _x003D_ into « = »: the lead the guard above looked for and did not see.
		expect(await sheetOf([[text('_x003D_1+1'), null]])).toContain('>_x005F_x003D_1+1</t>');
	});

	it('drops what XML cannot hold rather than writing a file nobody opens', async () => {
		expect(await readBack([[text('a\u0001b\uD800c\uFFFEd'), text('🙂')]])).toEqual([
			['ab\uFFFDcd', '🙂']
		]);
	});

	it('cuts a text at the length Excel accepts, never inside a character', async () => {
		const [[cell]] = await readBack([[text(`${'a'.repeat(32_766)}🙂`), null]]);
		expect(cell).toBe('a'.repeat(32_766));
	});

	it('writes a day Excel has no number for as text', async () => {
		expect(await readBack([[{ kind: 'day', value: new Date('1899-12-31') }, null]])).toEqual([
			['1899-12-31', null]
		]);
	});

	it('shows each amount with its own number of decimals', async () => {
		const parts = unzipSync(await bytesOf([[amount(1200, 0), amount(1250, 3)]]));
		const styles = strFromU8(parts['xl/styles.xml']);
		expect(styles).toContain('formatCode="#,##0"');
		expect(styles).toContain('formatCode="#,##0.000"');
	});

	// LibreOffice 24.2 refuses the file when the two headers of a part disagree on this bit.
	it('says in both headers of each part that its size follows it', async () => {
		const file = Buffer.from(await bytesOf([[text('x'), null]]));
		const flagsAt = (signature: string, offset: number) => {
			const flags: number[] = [];
			for (let at = -1; (at = file.indexOf(signature, at + 1, 'latin1')) >= 0;)
				flags.push(file.readUInt16LE(at + offset) & 8);
			return flags;
		};
		expect(flagsAt('PK\x03\x04', 6)).toEqual(new Array(6).fill(8));
		expect(flagsAt('PK\x01\x02', 8)).toEqual(new Array(6).fill(8));
	});

	it('freezes the titles and filters the whole table', async () => {
		const xml = await sheetOf([
			[text('x'), null],
			[text('y'), null]
		]);
		expect(xml).toContain('state="frozen"');
		expect(xml).toContain('<autoFilter ref="A1:B3"/>');
	});

	it('lets the server answer others while it writes', async () => {
		let turns = 0;
		const timer = setInterval(() => turns++, 0);
		const rows = function* () {
			for (let i = 0; i < 20_000; i++) yield [text(`Row ${i}`), text('x')];
		};
		const bytes = await bytesOf(rows());
		clearInterval(timer);
		expect(turns).toBeGreaterThan(5);
		expect(await readSheet(Buffer.from(bytes))).toHaveLength(20_001);
	});

	it('stops reading rows once the download is cancelled', async () => {
		let read = 0;
		let closed = false;
		const reader = workbookStream({
			name: 'T',
			columns: [{ header: 'A', width: 5 }],
			rows: (function* () {
				try {
					for (;;) yield [text(`Row ${read++} ${Math.random()}`)];
				} finally {
					closed = true;
				}
			})()
		}).getReader();
		while (read === 0) await reader.read();
		await reader.cancel();
		const after = read;
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect({ closed, more: read - after }).toEqual({ closed: true, more: 0 });
	});
});

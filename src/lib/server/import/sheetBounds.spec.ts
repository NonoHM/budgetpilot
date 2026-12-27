import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readImportFile } from './file';
import { CSV_MAX_COLUMNS_ENV } from './columnBounds';
import { CSV_RESOURCE_CEILING_MULTIPLE } from './resourceBounds';
import { XLSX_MAX_UNCOMPRESSED_ENV } from './zipBounds';

const parserCalls = vi.hoisted(() => ({ parts: [] as Buffer[] }));
vi.mock('read-excel-file/node', async (importOriginal) => {
	const real = await importOriginal<typeof import('read-excel-file/node')>();
	return {
		...real,
		readSheet: ((input: Buffer) => {
			parserCalls.parts.push(input);
			return real.readSheet(input);
		}) as typeof real.readSheet
	};
});

/**
 * The limits a sheet meets BEFORE it is laid out as a table. Both bounds are lowered through their
 * own settings, so every fixture here is a small file one step past its limit.
 */
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function workbook(sheets: string[], strings: string[] = [], extra: Record<string, string> = {}) {
	const parts: Record<string, string> = {
		'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets
			.map((_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
			.join('')}</sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `<Relationships>${sheets
			.map(
				(_, i) =>
					`<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
			)
			.join(
				''
			)}<Relationship Id="s" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
		'xl/sharedStrings.xml': `<sst xmlns="${MAIN}">${strings.map((s) => `<si>${s}</si>`).join('')}</sst>`,
		...extra
	};
	sheets.forEach((sheet, i) => {
		parts[`xl/worksheets/sheet${i + 1}.xml`] = sheet;
	});
	const zip = zipSync(
		Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)]))
	);
	return new File([zip as BlobPart], 'statement.xlsx');
}

const sheet = (cells: string, before = '') =>
	`<worksheet xmlns="${MAIN}">${before}<sheetData><row>${cells}</row></sheetData></worksheet>`;
const number = (at: string, value = 7) => `<c r="${at}"><v>${value}</v></c>`;
const shared = (at: string, index = 0) => `<c r="${at}" t="s"><v>${index}</v></c>`;

const saved = { ...process.env };
beforeEach(() => {
	parserCalls.parts.length = 0;
	process.env[CSV_MAX_COLUMNS_ENV] = '1';
	process.env[XLSX_MAX_UNCOMPRESSED_ENV] = '1';
});
afterEach(() => {
	process.env = { ...saved };
});

const TOO_FAR = { code: 'exceeds_resource_ceiling' };

describe('a sheet laid out past the resource ceiling is refused before it is laid out', () => {
	const area = (ref: string, cells = number('A1') + number('B1')) =>
		workbook([sheet(cells, `<dimension ref="${ref}"/>`)]);

	it('lays out an area up to the limit, empty cells included, and refuses one row more', async () => {
		expect(CSV_RESOURCE_CEILING_MULTIPLE).toBe(10);
		const read = await readImportFile(area('A1:J2000'));
		expect(read.rows.map((row) => row.cells)).toEqual([['7', '7']]);
		await expect(readImportFile(area('A1:J2001'))).rejects.toMatchObject(TOO_FAR);
	});

	it('reads a statement whose formatting runs far to the right of it', async () => {
		const read = await readImportFile(area('A1:XFD1'));
		expect(read.rows[0].cells).toEqual(['7', '7']);
	});

	it('uses the furthest cell when no area is declared', async () => {
		await expect(
			readImportFile(workbook([sheet(number('A1') + number('J2001'))]))
		).rejects.toMatchObject(TOO_FAR);
		expect(parserCalls.parts[0].includes('sheetData')).toBe(false);
	});

	it.each([
		['single quotes and spaces', `<c r = 'J2001'><v>7</v></c>`],
		['an encoded character', `<c r="&#74;2001"><v>7</v></c>`],
		['a prefixed tag', `<x:c xmlns:x="${MAIN}" r="J2001"><x:v>7</x:v></x:c>`],
		['a letter outside the alphabet', `<c r="AD\u{1F600}1"><v>7</v></c>`]
	])('reads the position the way the parser does: %s', async (_, cell) => {
		await expect(readImportFile(workbook([sheet(number('A1') + cell)]))).rejects.toMatchObject(
			TOO_FAR
		);
		// The ceiling after the parse can say the same thing, too late: the sheet must not get there.
		expect(parserCalls.parts[0].includes('sheetData')).toBe(false);
	});

	it('counts rows on their own, for a position that names no column', async () => {
		await expect(
			readImportFile(workbook([sheet(`<c r="1048577"><v>7</v></c>`)]))
		).rejects.toMatchObject(TOO_FAR);
	});

	it('ignores a cell outside the declared area, as the parser does', async () => {
		const read = await readImportFile(area('A1:B1', number('A1') + number('J2001')));
		expect(read.rows[0].cells).toEqual(['7']);
	});

	it('does not refuse a statement for a far cell on a sheet that is not read', async () => {
		const read = await readImportFile(
			workbook([sheet(number('A1') + number('B1')), sheet(number('J2001'))])
		);
		expect(read.rows[0].cells).toEqual(['7', '7']);
	});

	it('never hands the refused sheet to the parser', async () => {
		await expect(readImportFile(workbook([sheet(number('J2001'))]))).rejects.toMatchObject(TOO_FAR);
		expect(parserCalls.parts).toHaveLength(1);
		expect(parserCalls.parts[0].includes('sheetData')).toBe(false);
	});
});

describe('a sheet whose cells resolve to too much text is refused before they are resolved', () => {
	const row = (count: number, index = 0) =>
		Array.from({ length: count }, (_, i) => shared(`A${i + 1}`, index)).join('');

	it('reads up to the limit, and refuses past it', async () => {
		const text = `<t>${'a'.repeat(1_000)}</t>`;
		const read = await readImportFile(workbook([sheet(row(1_000))], [text]));
		expect(read.rows).toHaveLength(1_000);
		await expect(readImportFile(workbook([sheet(row(1_001))], [text]))).rejects.toMatchObject(
			TOO_FAR
		);
	});

	it('counts rich text, and the string each cell points at', async () => {
		const rich = `<r><t>${'a'.repeat(500)}</t></r><r><t>${'b'.repeat(500)}</t></r>`;
		await expect(
			readImportFile(workbook([sheet(row(1_001, 1))], ['<t>x</t>', rich]))
		).rejects.toMatchObject(TOO_FAR);
		const read = await readImportFile(workbook([sheet(row(1_001, 0))], ['<t>x</t>', rich]));
		expect(read.rows).toHaveLength(1_001);
	});
});

describe('a CSV pasted into the first column', () => {
	it('is held to the size of a CSV', async () => {
		const pasted = (lines: number) =>
			workbook([sheet(shared('A1'))], [`<t>${`a,b${'x'.repeat(96)}\n`.repeat(lines)}</t>`]);
		process.env[CSV_MAX_COLUMNS_ENV] = '512';
		expect((await readImportFile(pasted(2_000))).rows).toHaveLength(2_000);
		await expect(readImportFile(pasted(3_000))).rejects.toMatchObject(TOO_FAR);
	});
});

describe('a part that is not well-formed', () => {
	it('is refused once the parser has reported enough, rather than read to the end', async () => {
		const stray = `${sheet(number('A1'))}`.replace(
			'</worksheet>',
			`${'< '.repeat(10_100)}</worksheet>`
		);
		await expect(readImportFile(workbook([stray]))).rejects.toMatchObject({
			code: 'unreadable_workbook'
		});
		expect(parserCalls.parts[0].includes('sheetData')).toBe(false);
	});

	it('is refused for a tag name longer than any the format has', async () => {
		const tagged = (length: number) =>
			workbook([
				sheet(number('A1')).replace('</worksheet>', `<${'x'.repeat(length)}/></worksheet>`)
			]);
		await expect(readImportFile(tagged(200))).resolves.toBeDefined();
		await expect(readImportFile(tagged(201))).rejects.toMatchObject({
			code: 'unreadable_workbook'
		});
	});

	it('is still read when an application leaves its ampersands bare', async () => {
		const label = '<t>H&M</t>';
		const cells = Array.from({ length: 300 }, (_, i) => shared(`A${i + 1}`, i)).join('');
		const read = await readImportFile(workbook([sheet(cells)], Array(300).fill(label)));
		expect(read.rows).toHaveLength(300);
	});

	it('does not matter when the parser never reads it', async () => {
		const read = await readImportFile(
			workbook([sheet(number('A1') + number('B1'))], [], { 'docProps/app.xml': '<a><b></a>' })
		);
		expect(read.rows).toHaveLength(1);
	});
});

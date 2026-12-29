import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawnGlyphs, filledBoxes, pictures, readPdf } from '$lib/testing/pdf';
import { png } from '$lib/testing/png';
import { DEFAULT_PDF_STYLE, MAX_PDF_FOOTER, MAX_PDF_TITLE, PDF_FACES } from '$lib/pdf/style';
import {
	DRAWN_ASCENT,
	DRAWN_DESCENT,
	MAX_DRAWN_WIDTH,
	NEEDED,
	readDrawnFont
} from '$lib/pdf/drawnFont';
import { fontFromFiles } from '$lib/pdf/fontFile';
import { pdfReport, type PdfReport, type PdfTable } from './report';

const LOOK = { ...DEFAULT_PDF_STYLE, font: null };
const report = (over: Partial<PdfReport> = {}): PdfReport => ({
	title: 'Transactions',
	locale: 'fr',
	footer: 'BudgetPilot',
	missingGlyphs: 'Des caractères manquent.',
	summary: 'juillet 2026',
	figures: [{ label: 'Dépenses', value: '−12,50 €' }],
	notes: [],
	tables: [],
	look: { ...LOOK, logo: 'budgetpilot' },
	...over
});
const table = (rows: string[][]) => ({
	title: 'Détail',
	columns: [
		{ header: 'Libellé', share: 3 },
		{ header: 'Montant', share: 1, align: 'right' }
	] as PdfTable['columns'],
	rows
});

describe('pdfReport', () => {
	it('is tagged, titled and in the language of the member', async () => {
		const read = await readPdf(
			await pdfReport(report({ notes: ['Une note.'], tables: [table([['Marché', '−12,50 €']])] }))
		);
		expect(read).toMatchObject({ title: 'Transactions', language: 'fr', pages: 1 });
		expect(read.text).toEqual([
			'H1 Transactions',
			'P juillet 2026',
			'P Dépenses',
			'P −12,50 €',
			'P Une note.',
			'H2 Détail'
		]);
		expect(read.tables).toEqual([
			[
				['Libellé', 'Montant'],
				['Marché', '−12,50 €']
			]
		]);
		expect(read.artifacts.join(' ')).toContain('1 / 1');
	});

	// From a woff2, pdfkit wrote a file that read well and passed veraPDF, and printed no letter.
	it.each(PDF_FACES)('draws every letter in %s', async (face) => {
		const letters = 'Où ça ? Été, 0123456789 €';
		const fonts = await drawnGlyphs(
			await pdfReport(
				report({
					title: letters,
					figures: [{ label: letters, value: letters }],
					look: { ...LOOK, logo: null, face, titleFace: face }
				})
			)
		);
		// The titles of the monospaced face are its bold.
		expect(fonts).toHaveLength(face === 'mono' ? 2 : 3);
		// The space is the one blank.
		for (const { drawn, blank } of fonts) expect([drawn > 15, blank]).toEqual([true, 1]);
	});

	it('repeats the titles on every page for the eye, and says them once to a screen reader', async () => {
		const rows = Array.from({ length: 120 }, (_, i) => [`ligne ${i}`, `${i} €`]);
		const read = await readPdf(await pdfReport(report({ tables: [table(rows)] })));
		expect(read.pages).toBeGreaterThan(2);
		expect(read.tables).toEqual([[['Libellé', 'Montant'], ...rows]]);
		expect(read.artifacts.filter((text) => text === 'Libellé')).toHaveLength(read.pages - 1);
		expect(read.artifacts).toContain(`${read.pages} / ${read.pages}`);
	});

	it('keeps a long label whole, over several lines, on one page', async () => {
		const long = 'VIREMENT SEPA RECU '.repeat(10).trim();
		const unbroken = 'X'.repeat(190);
		const rows = Array.from({ length: 40 }, () => [long, '1 €']);
		const read = await readPdf(
			await pdfReport(report({ tables: [table([...rows, [unbroken, '2 €']])] }))
		);
		expect(read.tables[0].slice(1, 41)).toEqual(rows);
		expect(read.tables[0][41][0].replaceAll(' ', '')).toBe(unbroken);
	});

	// A restored backup takes labels of 2,000 characters.
	it('cuts a cell that would not fit a page, and keeps its page numbers', async () => {
		const narrow = table([
			['1 €', 'W'.repeat(2000)],
			['2 €', 'après']
		]);
		narrow.columns = [
			{ header: 'Montant', share: 9, align: 'right' },
			{ header: 'Libellé', share: 1, align: 'right' }
		];
		const rows = [...narrow.rows, ...narrow.rows, ...narrow.rows, ...narrow.rows];
		const read = await readPdf(await pdfReport(report({ tables: [{ ...narrow, rows }] })));
		expect(read.tables[0][1][1].replaceAll(' ', '')).toBe(`${'W'.repeat(199)}…`);
		expect(read.artifacts.filter((text) => /^\d+ \/ \d+$/.test(text))).toEqual(
			Array.from({ length: read.pages }, (_, index) => `${index + 1} / ${read.pages}`)
		);
	});

	it('prints « ? » for what the font cannot draw, and says so only then', async () => {
		const read = await readPdf(
			await pdfReport(
				report({
					tables: [
						table([
							['Кафе\u0000 Zoé\u202e 🍞', '1 €'],
							['e\u0301te\u2009a\tb', '2 €']
						])
					]
				})
			)
		);
		expect(read.tables[0].slice(1)).toEqual([
			['? Zoé ?', '1 €'],
			['éte a b', '2 €']
		]);
		expect(read.text).toContain('P Des caractères manquent.');
		expect((await readPdf(await pdfReport(report()))).text).not.toContain(
			'P Des caractères manquent.'
		);
	});

	it('names every page after the first for the eye, since one may be printed alone', async () => {
		const rows = Array.from({ length: 120 }, (_, i) => [`ligne ${i}`, `${i} €`]);
		const read = await readPdf(await pdfReport(report({ tables: [table(rows)] })));
		expect(read.artifacts.filter((text) => text === 'Transactions')).toHaveLength(read.pages - 1);
		expect(read.artifacts.filter((text) => text === 'juillet 2026')).toHaveLength(read.pages - 1);
		expect(read.text.filter((text) => /Transactions|juillet/.test(text))).toHaveLength(2);
		expect(read.unmarked).toEqual([]);
	});

	it('draws a bar in proportion, that a screen reader skips and no text runs into', async () => {
		const bars = {
			...table([]),
			columns: [
				{ header: 'Catégorie', share: 1, bars: true },
				{ header: 'Montant', share: 1, align: 'right' }
			] as PdfTable['columns'],
			rows: [
				[{ text: 'Logement et charges de la résidence principale', bar: 1 }, '-100 €'],
				[{ text: 'Courses', bar: 0.25 }, '-25 €'],
				[{ text: 'Salaire', bar: 0 }, '+100 €']
			]
		};
		const file = await pdfReport(report({ tables: [bars] }));
		const drawn = (await filledBoxes(file, '#a3e635'))[0]
			// The logo has its own scale.
			.filter(([, top]) => top > 100);
		expect(drawn).toHaveLength(2);
		const [whole, quarter] = drawn.map(([left, , right]) => right - left);
		expect(quarter / whole).toBeCloseTo(0.25, 1);
		const half = 42 + (595.28 - 84 - 10) / 4;
		expect(drawn.every(([left]) => Math.abs(left - half) < 0.2)).toBe(true);
		expect((await readPdf(file)).tables[0][2]).toEqual(['Courses', '-25 €']);
	});

	it('makes room for a long list of filters, and cuts one that would not fit the page', async () => {
		const summary = (length: number) => 'un filtre '.repeat(length / 10).trim();
		const heads = await Promise.all(
			[10, 390, 20_000].map(async (length) => {
				const file = await pdfReport(report({ summary: summary(length) }));
				const [[, , , bottom]] = (await filledBoxes(file, '#09090b'))[0];
				const { pages, text } = await readPdf(file);
				return { bottom, pages, summary: text[1].slice(2) };
			})
		);
		expect(heads[0].bottom).toBe(214);
		expect(heads[1].bottom).toBeGreaterThan(214);
		expect(heads[1].summary).toBe(summary(390));
		expect(heads[2].summary).toMatch(/…$/);
		expect(heads.map(({ pages }) => pages)).toEqual([1, 1, 1]);
	});

	it('draws the ground, the drawing and the colour asked for, and changes no word', async () => {
		const look = { ...LOOK, logo: null, accent: '#8b5cf6' };
		const plain = await pdfReport(report({ look: { ...look, ground: 'paper', motif: 'none' } }));
		const full = await pdfReport(report({ look }));
		expect((await filledBoxes(plain, '#09090b'))[0]).toEqual([]);
		expect((await filledBoxes(full, '#09090b'))[0]).toHaveLength(1);
		// The faces of the ribbon, each in one flat color: three go down, three come back up.
		const faces = async (file: Uint8Array) => [
			(await filledBoxes(file, '#fafafa'))[0].length,
			(await filledBoxes(file, '#8b5cf6'))[0].length
		];
		expect([await faces(full), await faces(plain)]).toEqual([
			[3, 3],
			[0, 0]
		]);
		const [a, b] = await Promise.all([full, plain].map((file) => readPdf(file)));
		expect(a).toEqual(b);
	});

	it('draws a logo of one’s own whole, in its box, on a white plate over a dark head', async () => {
		const draw = async (width: number, height: number, ground: 'ink' | 'paper') => {
			const logo = png({ width, height });
			const file = await pdfReport(report({ look: { ...LOOK, ground, logo } }));
			return {
				pictures: await pictures(file),
				plates: (await filledBoxes(file, '#fafafa'))[0].filter(([left]) => left === 42)
			};
		};
		const wide = await draw(400, 20, 'ink');
		expect(wide.pictures).toEqual([{ width: 168, height: 8.4 }]);
		expect(wide.plates).toHaveLength(1);
		const tall = await draw(20, 400, 'paper');
		expect(tall.pictures).toEqual([{ width: 2.2, height: 44 }]);
		expect(tall.plates).toHaveLength(0);
	});

	it('sets the titles in a face of their own', async () => {
		const names = async (over: object) => {
			const look = { ...LOOK, logo: null, ...over };
			const file = Buffer.from(await pdfReport(report({ look }))).toString('latin1');
			return [
				...new Set([...file.matchAll(/\/BaseFont \/[A-Z]+\+(\w+)/g)].map(([, name]) => name))
			];
		};
		const mixed = await names({ face: 'mono', titleFace: 'serif' });
		expect(mixed.filter((name) => name.startsWith('SourceSerif'))).toHaveLength(1);
		expect(mixed.filter((name) => name.startsWith('IBMPlexMono'))).toHaveLength(1);
	});

	it('draws the head in the colour, its lines in the relief, and one that stands out', async () => {
		const look = { ...LOOK, logo: 'budgetpilot', accent: '#8b5cf6' } as const;
		const file = await pdfReport(report({ look: { ...look, ground: 'accent', motif: 'relief' } }));
		// The panel, and the bar of nothing else: this file has no table.
		expect((await filledBoxes(file, '#8b5cf6'))[0]).toHaveLength(1);
		// Our own logo has the colour of its ribbon to lose there: it stands on its plate.
		expect((await filledBoxes(file, '#fafafa'))[0]).toHaveLength(1);
	});

	it('draws a logo at the size asked for, bare when its plate is off', async () => {
		const logo = png({ width: 400, height: 400 });
		const draw = async (over: object) => {
			const file = await pdfReport(report({ look: { ...LOOK, logo, ...over } }));
			const plates = (await filledBoxes(file, '#fafafa'))[0].filter(([left]) => left === 42);
			return [(await pictures(file))[0].height, plates.length];
		};
		expect(await draw({ logoSize: 'small' })).toEqual([28, 1]);
		expect(await draw({ logoSize: 'large' })).toEqual([64, 1]);
		expect(await draw({ logoPlate: false })).toEqual([44, 0]);
	});

	// A title or a footer of one's own: the widest letter, as many times as the form takes.
	it('keeps the page number and the filters beside the longest title and footer', async () => {
		const rows = Array.from({ length: 120 }, (_, i) => [`ligne ${i}`, `${i} €`]);
		const read = await readPdf(
			await pdfReport(
				report({
					title: 'W'.repeat(MAX_PDF_TITLE),
					footer: 'W'.repeat(MAX_PDF_FOOTER),
					tables: [table(rows)]
				})
			)
		);
		expect(read.text[0].replaceAll(' ', '')).toBe(`H1${'W'.repeat(MAX_PDF_TITLE)}`);
		expect(read.tables).toEqual([[['Libellé', 'Montant'], ...rows]]);
		const after = read.pages - 1;
		expect(read.artifacts.filter((text) => text === 'juillet 2026')).toHaveLength(after);
		expect(read.artifacts.filter((text) => /^W{20,}…$/.test(text))).toHaveLength(
			after + read.pages
		);
		expect(read.artifacts).toContain(`${read.pages} / ${read.pages}`);
	});

	it('draws in a font a member brought, amounts included', async () => {
		const given = await fontFromFiles([
			new File([readFileSync('src/lib/assets/fonts/stack-sans-text.woff2')], 'x.woff2')
		]);
		const font = readDrawnFont(given as Uint8Array);
		const letters = 'Où ça ? Été, 0123456789 €';
		const file = await pdfReport(
			report({
				title: letters,
				figures: [{ label: letters, value: letters }],
				look: { ...LOOK, logo: null, face: 'own', titleFace: 'own', font }
			})
		);
		const fonts = await drawnGlyphs(file);
		expect(fonts.length).toBeGreaterThan(1);
		for (const { drawn, blank } of fonts) expect([drawn > 15, blank]).toEqual([true, 1]);
		expect((await readPdf(file)).text[0]).toBe(`H1 ${letters}`);
		expect(Buffer.from(file).toString('latin1')).toContain('+MemberFont-Regular');
	});

	// The widest and tallest letters the door lets in, in every text at its longest.
	it('keeps its pages in order whatever the font', async () => {
		const regular = NEEDED.map((code) => ({ code, width: MAX_DRAWN_WIDTH, outlines: [] }));
		const font = { ascent: DRAWN_ASCENT.max, descent: DRAWN_DESCENT.max, regular, bold: null };
		const rows = Array.from({ length: 30 }, () => ['W '.repeat(100), '1 000,00 €']);
		const read = await readPdf(
			await pdfReport(
				report({
					title: 'W'.repeat(MAX_PDF_TITLE),
					summary: 'W'.repeat(400),
					footer: 'W'.repeat(MAX_PDF_FOOTER),
					look: { ...LOOK, logo: null, face: 'own', titleFace: 'own', font },
					tables: [table(rows)]
				})
			)
		);
		expect(read.tables[0]).toHaveLength(31);
		// So wide apart that a reader takes them for three texts.
		const said = read.artifacts.join(' ');
		expect(said.match(/\d+ \/ \d+/g)).toEqual(
			Array.from({ length: read.pages }, (_, index) => `${index + 1} / ${read.pages}`)
		);
		// The font has no « … »: a cut text must not ask it for one.
		expect(said).toMatch(/W\.\.\./);
		expect(said).not.toContain('\0');
		expect(read.tables[0][0][0]).toBe('Libelle');
	});

	// pdfkit looked for the end of each line letter by letter, over a word laid out again each time.
	it('takes no longer for a font whose letters have no width', async () => {
		const timeWith = async (narrow: number, wide: number) => {
			const regular = NEEDED.map((code) => ({
				code,
				width: code === 0x61 ? narrow : code === 0x62 ? wide : 1000,
				outlines: []
			}));
			const font = { ascent: 1800, descent: 500, regular, bold: null };
			const look = { ...LOOK, logo: null, face: 'own', titleFace: 'own', font } as const;
			const rows = Array.from({ length: 300 }, (_, i) => [
				`${i}${'a'.repeat(160)}${'b'.repeat(30)}`,
				'1 €'
			]);
			const from = performance.now();
			await pdfReport(report({ look, tables: [table(rows)] }));
			return performance.now() - from;
		};
		await timeWith(1000, 1000);
		const [plain, hostile] = [await timeWith(1000, 1000), await timeWith(0, MAX_DRAWN_WIDTH)];
		expect(hostile).toBeLessThan(plain * 4);
	});

	it('cuts a cell of short words that would not fit a page, in the widest font', async () => {
		const regular = NEEDED.map((code) => ({ code, width: MAX_DRAWN_WIDTH, outlines: [] }));
		const font = { ascent: DRAWN_ASCENT.max, descent: DRAWN_DESCENT.max, regular, bold: null };
		const rows = Array.from({ length: 5 }, () => ['1 €', 'aa '.repeat(66)]);
		const narrow = table(rows);
		narrow.columns = [
			{ header: 'M', share: 9, align: 'right' },
			{ header: 'L', share: 1 }
		];
		const look = { ...LOOK, logo: null, face: 'own', titleFace: 'own', font } as const;
		const read = await readPdf(await pdfReport(report({ look, tables: [narrow] })));
		expect(read.tables[0]).toHaveLength(6);
		expect(read.tables[0][5][1].match(/aa/g)).toHaveLength(39);
	});

	it('leaves the server to others while it draws', async () => {
		const rows = Array.from({ length: 2000 }, (_, i) => [`ligne ${i}`, '1 €']);
		let turns = 0;
		const ticking = setInterval(() => turns++, 0);
		await pdfReport(report({ tables: [table(rows)] }));
		clearInterval(ticking);
		expect(turns).toBeGreaterThan(5);
	});
});

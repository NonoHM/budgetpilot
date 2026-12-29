import { describe, expect, it } from 'vitest';
import { drawnGlyphs, readPdf } from '$lib/testing/pdf';
import { pdfReport, type PdfReport, type PdfTable } from './report';

const report = (over: Partial<PdfReport> = {}): PdfReport => ({
	title: 'Transactions',
	locale: 'fr',
	footer: 'BudgetPilot',
	missingGlyphs: 'Des caractères manquent.',
	summary: 'juillet 2026',
	figures: [{ label: 'Dépenses', value: '−12,50 €' }],
	notes: [],
	tables: [],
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
	it('draws every letter, whatever the face', async () => {
		const letters = 'Où ça ? Été, 0123456789 €';
		const fonts = await drawnGlyphs(
			await pdfReport(report({ title: letters, figures: [{ label: letters, value: letters }] }))
		);
		expect(fonts).toHaveLength(3);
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

	it('leaves the server to others while it draws', async () => {
		const rows = Array.from({ length: 2000 }, (_, i) => [`ligne ${i}`, '1 €']);
		let turns = 0;
		const ticking = setInterval(() => turns++, 0);
		await pdfReport(report({ tables: [table(rows)] }));
		clearInterval(ticking);
		expect(turns).toBeGreaterThan(5);
	});
});

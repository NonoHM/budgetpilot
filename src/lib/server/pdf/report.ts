import PDFDocument from 'pdfkit';
import {
	accentShaded,
	HEAD_COLORS,
	LOGO_BOX,
	type PdfFace,
	type PdfGround,
	type PdfMotif
} from '$lib/pdf/style';
import { HEAD_HEIGHT, MOTIF_LEFT, PLAIN_HEAD_HEIGHT, RIBBON, weave } from '$lib/pdf/motif';
import { truncateText } from '$lib/server/transactions/anonymize';
import { BRAND_LOGO } from './brand';
import { logoSize } from './logo';
import { readFace, USES, type Use } from './faces';
import { printable } from './printable';

/**
 * A title, its figures and its tables as a PDF for paper and for screen readers: PDF/UA-1, so every
 * text is tagged or marked as decoration, and the fonts are inside (DESIGN.md, « On paper »).
 *
 * Laid out twice: once to count the pages, then to draw them, so each is packed as soon as it is full
 * (pdfkit's own page buffer took 250 MB more). Built whole before it is sent, so nothing is held for
 * whoever downloads slowly. Its memory grows with the rows: the caller bounds them and goes through
 * `oneAtATime`.
 */
export interface PdfReport {
	title: string;
	locale: string;
	/** Under the title: what the file holds. */
	summary: string;
	figures: readonly { label: string; value: string; tone?: Tone }[];
	/** What the figures did not count, and the like. */
	notes: readonly string[];
	/** The note added when a character could not be drawn. */
	missingGlyphs: string;
	tables: readonly PdfTable[];
	/** On every page, before its number. */
	footer: string;
	look: {
		face: PdfFace;
		ground: PdfGround;
		motif: PdfMotif;
		accent: string;
		/** Null for none, or a PNG that went through `cleanLogo`. */
		logo: Uint8Array | 'budgetpilot' | null;
	};
}

export interface PdfTable {
	title: string;
	columns: readonly {
		header: string;
		/** Its part of the width, against the other columns'. */
		share: number;
		align?: 'right';
		/** Keeps the right half of the column for the bars of its cells. */
		bars?: boolean;
		/** Names the row for a screen reader. */
		names?: boolean;
	}[];
	rows: readonly (readonly PdfCell[])[];
}

/** `bar`: its part of the whole, from 0 to 1, drawn after the text for the eye alone. */
export type PdfCell = string | { text: string; tone?: Tone; bar?: number };
/** Money in, as on screen (DESIGN.md, the Money Rule). */
type Tone = 'income';

const MARGIN = 42;
const LOGO_TOP = 40;
const FOOTER = 24;
const CELL_GAP = 10;
const ROW_PADDING = 4.5;
const BODY = 8.5;
/**
 * Characters of a cell, past which it is cut with « … ». No bank label comes near it, a restored
 * backup may hold 2,000: a row taller than a page breaks the page numbers, and pdfkit's time and
 * memory grow with the square of an unbroken word (ASVS v5.0.0-15.2.2).
 */
const MAX_CELL = 200;
/** The same for the filters in force: a search, a category, an account and a tag, each with a name. */
const MAX_SUMMARY = 400;
/** Rows drawn between two turns of the event loop. */
const ROWS_PER_TURN = 50;

// The screen's own steps, as the hex a PDF takes: zinc-950, zinc-600, zinc-300, emerald-700.
const INK = '#09090b';
const MUTED = '#52525b';
const RULE = '#d4d4d8';
const INCOME = '#047857';

export async function pdfReport(given: PdfReport): Promise<Uint8Array<ArrayBuffer>> {
	const report = drawable(given);
	const { ground, motif, accent, logo } = report.look;
	const head = HEAD_COLORS[ground];
	const fonts = await readFace(report.look.face);
	const doc = new PDFDocument({
		size: 'A4',
		margin: MARGIN,
		pdfVersion: '1.7',
		// Its types only know the PDF/A subsets.
		subset: 'PDF/UA' as PDFKit.Mixins.PDFSubsets,
		tagged: true,
		lang: report.locale,
		displayTitle: true,
		// None of the fonts pdfkit reads from its own folder.
		font: '',
		info: { Title: report.title, Creator: 'BudgetPilot' }
	});
	const chunks: Uint8Array[] = [];
	const written = new Promise<void>((resolve, reject) => {
		doc.on('data', (chunk: Uint8Array) => chunks.push(chunk));
		doc.on('end', resolve);
		doc.on('error', reject);
	});
	for (const use of USES) doc.registerFont(use, fonts[use]);

	const width = doc.page.width - 2 * MARGIN;
	const bottom = doc.page.height - MARGIN - FOOTER;
	const root = doc.struct('Document');
	doc.addStructure(root);
	let y = MARGIN;
	let page = 1;
	/** Unknown while the first pass counts them; nothing is drawn until then. */
	let pages = 0;
	/** Of every row, from the first pass: measuring is the costly part. */
	const heights = report.tables.map((): number[] => []);

	/** `scope` says which cells a title is for; the types of pdfkit do not know it. */
	const tagged = (
		tag: string,
		draw: () => unknown,
		options: PDFKit.Mixins.StructureElementOptions & { scope?: 'Column' | 'Row' } = {}
	) => doc.struct(tag, options, draw);
	const pen = (font: Use, size: number, color = INK) =>
		(pages ? doc.fillColor(color) : doc).font(font).fontSize(size);
	/** Drawn for the eye alone. */
	const decoration = (draw: () => void) => {
		doc.markContent('Artifact', { type: 'Layout' });
		draw();
		doc.endMarkedContent();
	};
	const footer = () => {
		// It stands in the margin, where pdfkit would start another page.
		doc.page.margins.bottom = 0;
		pen('text', 8, MUTED);
		decoration(() => {
			const at = doc.page.height - MARGIN - 8;
			doc.text(report.footer, MARGIN, at, { lineBreak: false });
			doc.text(`${page} / ${pages}`, MARGIN, at, { width, align: 'right' });
		});
	};
	const nextPage = () => {
		if (pages) {
			footer();
			doc.addPage();
		}
		page++;
		if (pages) decoration(runningHead);
		y = MARGIN + 24;
	};
	const block = (tag: 'H1' | 'H2' | 'P', text: string, gap: number) => {
		const height = doc.heightOfString(text, { width });
		if (y + height > bottom) nextPage();
		if (pages) root.add(tagged(tag, () => doc.text(text, MARGIN, y, { width })));
		y += height + gap;
	};

	await compose();
	pages = page;
	page = 1;
	y = MARGIN;
	await compose();
	footer();
	root.end();
	doc.end();
	await written;
	return new Uint8Array(await new Blob(chunks as Uint8Array<ArrayBuffer>[]).arrayBuffer());

	async function compose() {
		drawHead();

		if (pages)
			report.figures.forEach(({ label, value, tone }, index) => {
				const x = MARGIN + (index * width) / report.figures.length;
				const across = width / report.figures.length - CELL_GAP;
				root.add(tagged('P', () => pen('text', 9, MUTED).text(label, x, y, { width: across })));
				root.add(
					tagged('P', () => {
						// The Whole Figure Rule: the size gives way, never the digits.
						pen('strong', 18, tone ? INCOME : INK);
						const size = Math.max(9, Math.min(18, (18 * across) / doc.widthOfString(value)));
						doc.fontSize(size).text(value, x, y + 13, { width: across });
					})
				);
			});
		if (report.figures.length > 0) y += 42;
		pen('text', 9, MUTED);
		for (const note of report.notes) block('P', note, 3);

		for (const [index, table] of report.tables.entries()) await drawTable(table, heights[index]);
	}

	/** The first page's head, edge to edge: whose file it is, what it holds, and the drawing. */
	function drawHead() {
		const across = motif === 'none' ? width : MOTIF_LEFT - MARGIN - 14;
		// On white with no drawing, nothing says where the head ends: it is as tall as its text.
		const plain = ground === 'paper' && motif === 'none';
		const at = 104;
		pen('title', 34, head.ink);
		const size = Math.max(20, Math.min(34, (34 * across) / doc.widthOfString(report.title)));
		doc.fontSize(size);
		const titleHeight = doc.heightOfString(report.title, { width: across });
		doc.font('text').fontSize(10.5);
		const summaryHeight = doc.heightOfString(report.summary, { width: across });
		const height = Math.max(
			plain ? PLAIN_HEAD_HEIGHT : HEAD_HEIGHT,
			at + titleHeight + 6 + summaryHeight + (plain ? 8 : 34)
		);
		if (pages) {
			decoration(() => drawGround(height));
			pen('title', size, head.ink);
			root.add(tagged('H1', () => doc.text(report.title, MARGIN, at, { width: across })));
			pen('text', 10.5, head.muted);
			root.add(
				tagged('P', () => doc.text(report.summary, MARGIN, at + titleHeight + 6, { width: across }))
			);
		}
		y = height + 26;
	}

	/** On the pages after the first, which may be printed or sent alone. */
	function runningHead() {
		pen('strong', 8, INK).text(report.title, MARGIN, 30, { lineBreak: false });
		const from = MARGIN + doc.widthOfString(report.title) + 8;
		pen('text', 8, MUTED).text(report.summary, from, 30, {
			width: MARGIN + width - from,
			height: 10,
			ellipsis: true
		});
		doc.rect(0, 0, doc.page.width, 6).fill(ground === 'ink' ? INK : RULE);
		doc.rect(MARGIN, 0, 36, 6).fill(accent);
	}

	function drawGround(height: number) {
		doc.save().rect(0, 0, doc.page.width, height).clip();
		doc.rect(0, 0, doc.page.width, height).fill(head.ground);
		if (motif !== 'none')
			doc.path(weave(height)).lineWidth(0.7).lineCap('round').stroke(head.faint);
		for (const { d, side, left, right } of motif === 'ribbon' ? RIBBON : []) {
			const [lit, shaded] =
				side === 'back' ? [accent, accentShaded(accent)] : [head.ink, head.shaded];
			// Opaque: a transparent shadow is a picture for some printers.
			const fold = doc.linearGradient(left, 0, (left + right) / 2, 0);
			doc.path(d).fill(fold.stop(0, shaded).stop(1, lit));
		}
		doc.restore();
		if (logo === 'budgetpilot') drawBrand();
		else if (logo) drawOwnLogo(logo);
	}

	function drawBrand() {
		const { height, paths } = BRAND_LOGO[ground];
		const scale = 22 / height;
		for (const { d, fill, x, y: down, scale: own } of paths)
			doc
				.save()
				.translate(MARGIN + x * scale, LOGO_TOP + down * scale)
				.scale(own * scale)
				.path(d)
				.fill(fill)
				.restore();
	}

	/** On a dark head it stands on a white plate: most logos are drawn for white paper. */
	function drawOwnLogo(png: Uint8Array) {
		const size = logoSize(png);
		const scale = Math.min(LOGO_BOX.width / size.width, LOGO_BOX.height / size.height);
		const [across, tall] = [size.width * scale, size.height * scale];
		const pad = ground === 'ink' ? 8 : 0;
		const top = LOGO_TOP - 12;
		if (pad) doc.roundedRect(MARGIN, top, across + 2 * pad, tall + 2 * pad, 8).fill(head.ink);
		doc.image(Buffer.from(png), MARGIN + pad, top + pad, { width: across, height: tall });
	}

	async function drawTable({ title, columns, rows }: PdfTable, measured: number[]) {
		const shares = columns.reduce((sum, { share }) => sum + share, 0);
		const room = width - CELL_GAP * (columns.length - 1);
		let from = MARGIN;
		const boxes = columns.map(({ share, align, bars }) => {
			const across = (room * share) / shares;
			const text = bars ? across / 2 : across;
			const box = { x: from, width: text, align, bars: { x: from + text, width: across - text } };
			from += across + CELL_GAP;
			return box;
		});
		// No font `features` here or in `cell`: pdfkit then lays every word out again, ten times slower.
		const heightOf = (texts: readonly string[]) => {
			const line = doc.currentLineHeight(true);
			const tallest = texts.map((text, index) =>
				// Measured in full only when it does not fit: most cells do, and this is the costly part.
				doc.widthOfString(text) <= boxes[index].width
					? line
					: doc.heightOfString(text, boxes[index])
			);
			return Math.max(...tallest) + 2 * ROW_PADDING;
		};
		const cell = (text: string, index: number) => {
			const box = boxes[index];
			doc.text(text, box.x, y + ROW_PADDING, { width: box.width, align: box.align });
		};
		const drawBar = (part: number, { bars }: (typeof boxes)[number], height: number) =>
			decoration(() =>
				doc.rect(bars.x, y + height / 2 - 3, Math.max(1.5, bars.width * part), 6).fill(accent)
			);
		const rule = (color: string) =>
			pages &&
			decoration(() =>
				doc
					.lineWidth(0.5)
					.strokeColor(color)
					.moveTo(MARGIN, y)
					.lineTo(MARGIN + width, y)
					.stroke()
			);
		const headers = columns.map(({ header }) => header);
		const titles = (draw: () => void) => {
			pen('strong', BODY, MUTED);
			const height = heightOf(headers);
			if (pages) draw();
			y += height;
			rule(MUTED);
			pen('text', BODY);
		};

		y += 22;
		pen('title', 14);
		// A title never stays alone at the foot of a page.
		if (y + 80 > bottom) nextPage();
		block('H2', title, 4);
		const element = pages ? doc.struct('Table') : null;
		if (element) root.add(element);
		titles(() => {
			const row = doc.struct('TR');
			element?.add(row);
			headers.forEach((header, index) =>
				row.add(tagged('TH', () => cell(header, index), { scope: 'Column' }))
			);
			row.end();
		});

		for (const [number, cells] of rows.entries()) {
			const texts = cells.map((value) => (typeof value === 'string' ? value : value.text));
			const height = (measured[number] ??= heightOf(texts));
			if (y + height > bottom) {
				nextPage();
				titles(() => decoration(() => headers.forEach(cell)));
			}
			if (element) {
				const row = doc.struct('TR');
				element.add(row);
				cells.forEach((value, index) => {
					const draw = () => {
						doc.fillColor(typeof value !== 'string' && value.tone ? INCOME : INK);
						cell(texts[index], index);
					};
					row.add(columns[index].names ? tagged('TH', draw, { scope: 'Row' }) : tagged('TD', draw));
				});
				row.end();
				cells.forEach((value, index) => {
					if (typeof value !== 'string' && value.bar) drawBar(value.bar, boxes[index], height);
				});
			}
			y += height;
			rule(RULE);
			// pdfkit keeps the layout of every word it has met, up to 1 MB a row when none comes back.
			if (number % 500 === 499)
				(doc as unknown as { _font: { layoutCache?: object } })._font.layoutCache =
					Object.create(null);
			if (number % ROWS_PER_TURN === ROWS_PER_TURN - 1)
				await new Promise((resolve) => setImmediate(resolve));
		}
		element?.end();
	}
}

/** The report with every text the fonts can draw, and the note when one of them lost something. */
function drawable(report: PdfReport): PdfReport {
	let whole = true;
	const text = (value: string) => {
		const drawn = printable(value, report.look.face);
		whole &&= drawn.whole;
		return drawn.text;
	};
	const drawn = {
		...report,
		title: text(report.title),
		summary: text(truncateText(report.summary, MAX_SUMMARY)),
		footer: text(report.footer),
		figures: report.figures.map((figure) => ({
			...figure,
			label: text(figure.label),
			value: text(figure.value)
		})),
		notes: report.notes.map(text),
		tables: report.tables.map((table) => ({
			title: text(table.title),
			columns: table.columns.map((column) => ({ ...column, header: text(column.header) })),
			rows: table.rows.map((row) =>
				row.map((cell) =>
					typeof cell === 'string'
						? text(truncateText(cell, MAX_CELL))
						: { ...cell, text: text(cell.text) }
				)
			)
		}))
	};
	return whole ? drawn : { ...drawn, notes: [...drawn.notes, report.missingGlyphs] };
}

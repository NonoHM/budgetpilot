import PDFDocument from 'pdfkit';
import { charactersOf, USES, type Use } from '$lib/pdf/characters';
import { ellipsisIn, printable } from '$lib/pdf/printable';
import { headColors, placeLogo, titleSize, type PdfLook } from '$lib/pdf/style';
import {
	HEAD_HEIGHT,
	MOTIF_LEFT,
	PLAIN_HEAD_HEIGHT,
	RELIEF,
	RELIEF_MARK,
	RIBBON,
	weave
} from '$lib/pdf/motif';
import { truncateText } from '$lib/server/transactions/anonymize';
import { BRAND_LOGO } from './brand';
import { logoSize } from './logo';
import { readFaces } from './faces';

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
	look: PdfLook;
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
const FOOTER = 24;
const CELL_GAP = 10;
const ROW_PADDING = 4.5;
const BODY = 8.5;
/**
 * Characters of a cell, past which it is cut with « … ». No bank label comes near it, a restored
 * backup may hold 2,000 (ASVS v5.0.0-15.2.2).
 */
const MAX_CELL = 200;
/** The same for its lines, in a wide font: a row taller than a page breaks the page numbers. */
const MAX_CELL_LINES = 40;
/** The same for the filters in force: a search, a category, an account and a tag, each with a name. */
const MAX_SUMMARY = 400;
/** Rows drawn between two turns of the event loop. */
const ROWS_PER_TURN = 50;

// The screen's own steps, as the hex a PDF takes: zinc-950, zinc-600, zinc-300, emerald-700.
const INK = '#09090b';
const MUTED = '#52525b';
const RULE = '#d4d4d8';
const PLATE = '#fafafa';
const INCOME = '#047857';

export async function pdfReport(given: PdfReport): Promise<Uint8Array<ArrayBuffer>> {
	const report = drawable(given);
	const { ground, motif, accent, logo } = report.look;
	const head = headColors(ground, accent);
	const ellipsis = ellipsisIn(...USES.map((use) => charactersOf(report.look, use)));
	const place = placeLogo(report.look, shapeOf(logo));
	const fonts = await readFaces(report.look);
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
	for (const use of USES) doc.registerFont(use, Buffer.from(fonts[use]));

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
			// Room for « 1000 / 1000 » after it: a footer of one's own may be long.
			doc.text(report.footer, MARGIN, at, { width: width - 64, height: 8, ellipsis });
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

	/**
	 * A cell cut into lines, after a space or a hyphen, inside a word only when it is wider than the
	 * cell. Not by pdfkit, which looks for that place by laying the word out again letter by letter:
	 * a font of one's own with letters of no width made it minutes (ASVS v5.0.0-15.2.2).
	 */
	function linesOf(text: string, room: number): string[] {
		if (doc.widthOfString(text) <= room) return [text];
		const lines: string[] = [];
		let line = '';
		let used = 0;
		const add = (part: string, across: number) => {
			// The space at the end of a line takes no room.
			if (line && used + across > room && used + doc.widthOfString(part.trimEnd()) > room) {
				lines.push(line);
				[line, used] = ['', 0];
			}
			line += part;
			used += across;
		};
		for (const word of text.split(/(?<=[\s-])(?=[^\s-])/)) {
			const across = doc.widthOfString(word);
			if (doc.widthOfString(word.trimEnd()) <= room) add(word, across);
			else for (const letter of word) add(letter, doc.widthOfString(letter));
		}
		if (line) lines.push(line);
		if (lines.length <= MAX_CELL_LINES) return lines;
		return [...lines.slice(0, MAX_CELL_LINES - 1), ellipsis];
	}

	/** The first page's head, edge to edge: whose file it is, what it holds, and the drawing. */
	function drawHead() {
		const across = motif === 'none' ? width : MOTIF_LEFT - MARGIN - 14;
		// On white with no drawing, nothing says where the head ends: it is as tall as its text.
		const plain = ground === 'paper' && motif === 'none';
		const at = place.titleTop;
		pen('title', 34, head.ink);
		const size = titleSize(doc.widthOfString(report.title), across);
		doc.fontSize(size);
		// Whatever the font, the head leaves room on its page.
		const title = { width: across, height: 200, ellipsis };
		const summary = { width: across, height: 260, ellipsis };
		const titleHeight = Math.min(title.height, doc.heightOfString(report.title, title));
		doc.font('text').fontSize(10.5);
		const summaryHeight = Math.min(summary.height, doc.heightOfString(report.summary, summary));
		const height = Math.max(
			plain ? PLAIN_HEAD_HEIGHT : HEAD_HEIGHT,
			at + titleHeight + 6 + summaryHeight + (plain ? 8 : 34)
		);
		if (pages) {
			decoration(() => drawGround(height));
			pen('title', size, head.ink);
			root.add(tagged('H1', () => doc.text(report.title, MARGIN, at, title)));
			pen('text', 10.5, head.muted);
			root.add(tagged('P', () => doc.text(report.summary, MARGIN, at + titleHeight + 6, summary)));
		}
		y = height + 26;
	}

	/** On the pages after the first, which may be printed or sent alone. */
	function runningHead() {
		pen('strong', 8, INK);
		// A title of one's own may be long, and what the file holds keeps its place after it.
		const across = Math.min(width * 0.6, doc.widthOfString(report.title) + 1);
		doc.text(report.title, MARGIN, 30, { width: across, height: 8, ellipsis });
		const from = MARGIN + across + 8;
		pen('text', 8, MUTED).text(report.summary, from, 30, {
			width: MARGIN + width - from,
			height: 10,
			ellipsis
		});
		doc.rect(0, 0, doc.page.width, 6).fill(ground === 'paper' ? RULE : head.ground);
		doc.rect(MARGIN, 0, 36, 6).fill(head.mark);
	}

	function drawGround(height: number) {
		doc.save().rect(0, 0, doc.page.width, height).clip();
		doc.rect(0, 0, doc.page.width, height).fill(head.ground);
		if (motif === 'relief') {
			doc.lineWidth(0.8).lineCap('round');
			for (const line of RELIEF) doc.path(line).stroke(head.faint);
			doc.lineWidth(1.6).path(RELIEF[RELIEF_MARK]).stroke(head.mark);
		} else if (motif !== 'none')
			doc.path(weave(height)).lineWidth(0.7).lineCap('round').stroke(head.faint);
		for (const { d, side, left, right } of motif === 'ribbon' ? RIBBON : []) {
			const [lit, shaded] = head[side];
			// Opaque: a transparent shadow is a picture for some printers.
			const fold = doc.linearGradient(left, 0, (left + right) / 2, 0);
			doc.path(d).fill(fold.stop(0, shaded).stop(1, lit));
		}
		doc.restore();
		const { logo: box, plate } = place;
		if (!logo || !box) return;
		if (plate) doc.roundedRect(plate.x, plate.y, plate.width, plate.height, 8).fill(PLATE);
		if (logo !== 'budgetpilot') {
			doc.image(Buffer.from(logo), box.x, box.y, { width: box.width, height: box.height });
			return;
		}
		const { height: tall, paths } = BRAND_LOGO[plate || ground === 'paper' ? 'paper' : 'ink'];
		const scale = box.height / tall;
		for (const { d, fill, x, y: down, scale: own } of paths)
			doc
				.save()
				.translate(box.x + x * scale, box.y + down * scale)
				.scale(own * scale)
				.path(d)
				.fill(fill)
				.restore();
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
			const most = Math.max(
				...texts.map((text, index) => linesOf(text, boxes[index].width).length)
			);
			return most * doc.currentLineHeight(true) + 2 * ROW_PADDING;
		};
		const cell = (text: string, index: number) => {
			const box = boxes[index];
			linesOf(text, box.width).forEach((line, number) => {
				const aside = box.align === 'right' ? box.width - doc.widthOfString(line.trimEnd()) : 0;
				const down = number * doc.currentLineHeight(true);
				doc.text(line, box.x + aside, y + ROW_PADDING + down, { lineBreak: false });
			});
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

const shapeOf = (logo: PdfLook['logo']) =>
	logo === 'budgetpilot'
		? { ...BRAND_LOGO.ink, ours: true }
		: logo && { ...logoSize(logo), ours: false };

/** The report with every text the fonts can draw, and the note when one of them lost something. */
function drawable(report: PdfReport): PdfReport {
	let whole = true;
	const drawnIn =
		(...uses: Use[]) =>
		(value: string) => {
			const drawn = printable(value, ...uses.map((use) => charactersOf(report.look, use)));
			whole &&= drawn.whole;
			return drawn.text;
		};
	const text = drawnIn('text');
	const heading = drawnIn('title');
	const drawn = {
		...report,
		// At the top of the next pages, it is in the face of the rest.
		title: drawnIn('strong', 'title')(report.title),
		summary: text(truncateText(report.summary, MAX_SUMMARY)),
		footer: text(report.footer),
		figures: report.figures.map((figure) => ({
			...figure,
			label: text(figure.label),
			value: text(figure.value)
		})),
		notes: report.notes.map(text),
		tables: report.tables.map((table) => ({
			title: heading(table.title),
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

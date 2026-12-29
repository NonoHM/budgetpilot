import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';

/** A PDF as assistive technology meets it: its tagged content in reading order, never the drawing. */
export interface ReadPdf {
	title: unknown;
	language: unknown;
	pages: number;
	/** Headings and paragraphs, with their tag: « H1 Transactions ». */
	text: string[];
	/** Rows of cells. The titles of a column are in its first row, once. */
	tables: string[][][];
	/** What is drawn outside the tags, which a screen reader skips: page numbers, repeated titles. */
	artifacts: string[];
	/** Neither tagged nor marked as decoration: PDF/UA-1 allows none. */
	unmarked: string[];
}

interface Node {
	role?: string;
	type?: string;
	id?: string;
	children?: Node[];
}
type Item = { type?: string; id?: string; str?: string; hasEOL?: boolean };

export async function readPdf(file: Uint8Array): Promise<ReadPdf> {
	const document = await getDocumentProxy(new Uint8Array(file));
	const { info } = (await document.getMetadata()) as { info: Record<string, unknown> };
	const read: ReadPdf = {
		title: info.Title,
		language: info.Language,
		pages: document.numPages,
		text: [],
		tables: [],
		artifacts: [],
		unmarked: []
	};
	for (let number = 1; number <= document.numPages; number++) {
		const page = await document.getPage(number);
		const { items } = await page.getTextContent({ includeMarkedContent: true });
		const drawn = new Map<string, string>();
		const open: (string | null)[] = [];
		for (const item of items as Item[]) {
			if (item.type?.startsWith('beginMarkedContent')) open.push(item.id ?? null);
			else if (item.type === 'endMarkedContent') open.pop();
			else if (item.str !== undefined) {
				const id = open.findLast((entry) => entry !== null);
				if (id) drawn.set(id, (drawn.get(id) ?? '') + item.str + (item.hasEOL ? ' ' : ''));
				else if (item.str.trim()) read[open.length ? 'artifacts' : 'unmarked'].push(item.str);
			}
		}
		const textOf = (node: Node): string =>
			node.type === 'content'
				? (drawn.get(node.id ?? '') ?? '')
				: (node.children ?? []).map(textOf).join('');
		// A table cut by a page comes back once per page.
		let continued = number > 1;
		const visit = (node: Node) => {
			const { role = '', children = [] } = node;
			if (/^(H\d|P)$/.test(role)) read.text.push(`${role} ${plain(textOf(node))}`);
			else if (role === 'Table') {
				if (!continued) read.tables.push([]);
				// A page also names the rows of the others, with nothing in them.
				const here = rowsOf(node).filter((cells) => cells.some(holdsContent));
				read.tables.at(-1)?.push(...here.map((cells) => cells.map((c) => plain(textOf(c)))));
			} else children.forEach(visit);
			if (role && role !== 'Document' && role !== 'Root') continued = false;
		};
		const tree = (await page.getStructTree()) as Node | null;
		if (tree) visit(tree);
	}
	return read;
}

const rowsOf = (node: Node): Node[][] =>
	node.role === 'TR' ? [node.children ?? []] : (node.children ?? []).flatMap(rowsOf);

const holdsContent = (node: Node): boolean =>
	node.type === 'content' || (node.children ?? []).some(holdsContent);

/** The spaces `Intl` writes are of several kinds, and a wrapped line ends with one. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Per embedded font, how many of the characters used have an outline and how many are blank: the
 * text of a file reads well for a machine even when nothing of it shows on paper.
 */
export async function drawnGlyphs(file: Uint8Array): Promise<{ drawn: number; blank: number }[]> {
	const document = await getDocumentProxy(new Uint8Array(file), { disableFontFace: true });
	const fonts = new Map<string, Map<string, boolean>>();
	for (let number = 1; number <= document.numPages; number++) {
		const page = await document.getPage(number);
		await page.getOperatorList();
		for (const [id, glyph] of page.commonObjs as Iterable<[string, { path?: ArrayLike<number> }]>) {
			const [font, character] = id.split('_path_');
			if (character === undefined) continue;
			if (!fonts.has(font)) fonts.set(font, new Map());
			fonts.get(font)!.set(character, Boolean(glyph.path?.length));
		}
	}
	return [...fonts.values()].map((glyphs) => {
		const drawn = [...glyphs.values()].filter(Boolean).length;
		return { drawn, blank: glyphs.size - drawn };
	});
}

/** The boxes filled with a colour, page by page, as [left, top, right, bottom] in points. */
export async function filledBoxes(file: Uint8Array, color: string): Promise<number[][][]> {
	const document = await getDocumentProxy(new Uint8Array(file));
	const { OPS } = await getResolvedPDFJS();
	const pages: number[][][] = [];
	for (let number = 1; number <= document.numPages; number++) {
		const page = await document.getPage(number);
		const { fnArray, argsArray } = await page.getOperatorList();
		let fill = '';
		const boxes: number[][] = [];
		fnArray.forEach((operation, index) => {
			const given = argsArray[index];
			if (operation === OPS.setFillRGBColor) fill = String(given[0]);
			else if (operation === OPS.setFillColorN) fill = '';
			else if (operation === OPS.constructPath && given[0] === OPS.fill && fill === color)
				boxes.push(Array.from(given[2] as ArrayLike<number>, (at) => Math.round(at * 10) / 10));
		});
		pages.push(boxes);
	}
	return pages;
}

/** The shapes filled with a gradient: the faces of the ribbon at the head of a file. */
export async function filledFolds(file: Uint8Array): Promise<number> {
	const { fnArray, argsArray, OPS } = await firstPage(file);
	let gradient = false;
	return fnArray.filter((operation, index) => {
		if (operation === OPS.setFillColorN) gradient = true;
		else if (operation === OPS.setFillRGBColor) gradient = false;
		return gradient && operation === OPS.constructPath && argsArray[index][0] === OPS.fill;
	}).length;
}

/** The size on the page of each picture of the first page, in points. */
export async function pictures(file: Uint8Array): Promise<{ width: number; height: number }[]> {
	const { fnArray, argsArray, OPS } = await firstPage(file);
	return fnArray.flatMap((operation, index) => {
		if (operation !== OPS.paintImageXObject) return [];
		const at = fnArray.lastIndexOf(OPS.transform, index);
		const [width, , , height] = argsArray[at] as number[];
		const size = (value: number) => Math.round(Math.abs(value) * 10) / 10;
		return [{ width: size(width), height: size(height) }];
	});
}

async function firstPage(file: Uint8Array) {
	const document = await getDocumentProxy(new Uint8Array(file));
	const { OPS } = await getResolvedPDFJS();
	return { ...(await (await document.getPage(1)).getOperatorList()), OPS };
}

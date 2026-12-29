import { getDocumentProxy } from 'unpdf';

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
		artifacts: []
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
				else if (item.str.trim()) read.artifacts.push(item.str);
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

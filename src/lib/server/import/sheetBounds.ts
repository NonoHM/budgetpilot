import { DOMParser, type Element } from '@xmldom/xmldom';
import { strFromU8 } from 'fflate';
import { exceedsSheetArea } from './resourceBounds';

/**
 * What a workbook's sheets would cost to lay out as a table, checked before the parser does it.
 *
 * `measureZipExpansion` bounds the XML. It does not bound the table that XML describes:
 * `read-excel-file` sizes it from the positions written in the sheet, and a string stored once is
 * repeated by every cell that points at it. Both are therefore limited here (ASVS v5.0.0-15.2.2),
 * on the same document the parser reads: same decoder, same XML parser, same choice of elements, so
 * no spelling of a position means one thing here and another there.
 *
 * A part over a limit is TAKEN OUT rather than refused on the spot. Which sheet is read is the
 * parser's decision, made from the workbook's own relations, and it is not copied here: a sheet
 * nobody reads costs nothing, and the one that is read is then missing, which is a refusal.
 */
export interface BoundedParts {
	parts: Record<string, Uint8Array>;
	/** A sheet was taken out for its size, so a parser that finds one missing met this limit. */
	oversized: boolean;
}

/**
 * The parser reports each oddity it reads past, such as a bare « & », and a report costs far more
 * than a character. An application that never escapes one can still give a report per row.
 */
const MAX_XML_REPORTS = 10_000;

/** A tag name longer than any the format has. The parser's own cost grows with the square of it. */
const OVERLONG_TAG = /<[^\s<>/!?][^\s<>/]{200}/;

interface SheetCost {
	name: string;
	columns: number;
	rows: number;
	/** The index in the shared strings each text cell points at. */
	strings: number[];
}

/** @param maxText characters the cells of one sheet may resolve to, all together. */
export function withoutOversizedSheets(
	source: Record<string, Uint8Array>,
	maxText: number
): BoundedParts {
	const parts = { ...source };
	const sheets: SheetCost[] = [];
	// By index, the longest of any part that holds strings: a workbook has one.
	const stringLengths: number[] = [];

	for (const name of Object.keys(parts)) {
		// The only parts the parser decodes (its `filterZipArchiveEntry`).
		if (!name.endsWith('.xml') && !name.endsWith('.xml.rels')) continue;
		const root = parseOrNull(parts[name]);
		if (!root) {
			delete parts[name];
			continue;
		}
		const sheetData = firstChild(root, 'sheetData');
		if (sheetData) sheets.push(costOf(name, root, sheetData));
		let index = 0;
		for (const string of childrenNamed(root, 'si')) {
			stringLengths[index] = Math.max(stringLengths[index] ?? 0, string.textContent?.length ?? 0);
			index += 1;
		}
	}

	let oversized = false;
	for (const { name, columns, rows, strings } of sheets) {
		let text = 0;
		for (const index of strings) text += stringLengths[index] ?? 0;
		if (text > maxText || exceedsSheetArea({ columns, rows })) {
			delete parts[name];
			oversized = true;
		}
	}
	return { parts, oversized };
}

function parseOrNull(part: Uint8Array): Element | null {
	const text = strFromU8(part);
	if (OVERLONG_TAG.test(text)) return null;
	let reports = 0;
	try {
		return new DOMParser({
			onError: () => {
				reports += 1;
				if (reports > MAX_XML_REPORTS) throw new Error('too many reports');
			}
		}).parseFromString(text, 'text/xml').documentElement;
	} catch {
		return null;
	}
}

/** The area the parser lays out: the declared one when there is one, else the furthest cell. */
function costOf(name: string, root: Element, sheetData: Element): SheetCost {
	const cost: SheetCost = { name, columns: 0, rows: 0, strings: [] };
	const reach = (position: string) => {
		const { column, row } = parsePosition(position);
		if (column > cost.columns) cost.columns = column;
		if (row > cost.rows) cost.rows = row;
	};

	const declared = firstChild(root, 'dimension')?.getAttribute('ref');
	if (declared) declared.split(':').forEach(reach);

	for (const row of childrenNamed(sheetData, 'row')) {
		for (const cell of childrenNamed(row, 'c')) {
			if (!declared) reach(cell.getAttribute('r') ?? '');
			if (cell.getAttribute('t') === 's') {
				cost.strings.push(Number(firstChild(cell, 'v')?.textContent));
			}
		}
	}
	return cost;
}

/** « AB12 » as numbers, with the parser's own arithmetic (its `parseCellCoordinates`). */
function parsePosition(position: string): { column: number; row: number } {
	const [letters, digits] = position.split(/(\d+)/);
	let column = 0;
	// By UTF-16 unit, as the parser does: `for...of` would read some characters as one.
	for (const letter of letters.trim().split('')) column = column * 26 + ALPHABET.indexOf(letter);
	return { column, row: Number(digits) };
}

/** Starts with a space nothing matches, so « A » is 1. */
const ALPHABET = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function firstChild(parent: Element, name: string): Element | null {
	for (const child of childrenNamed(parent, name)) return child;
	return null;
}

function* childrenNamed(parent: Element, name: string): Generator<Element> {
	for (let node = parent.firstChild; node; node = node.nextSibling) {
		if (node.nodeType !== 1) continue;
		const tag = (node as Element).tagName;
		if (tag.slice(tag.lastIndexOf(':') + 1) === name) yield node as Element;
	}
}

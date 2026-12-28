import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { toDecimalString, type Money } from '$lib/domain/money';
import { guardFormulaLead } from '$lib/server/csv/formulaGuard';

/**
 * One sheet of typed cells as an .xlsx (ECMA-376), written while it downloads.
 *
 * Written here rather than by `write-excel-file`: its Node build brings 38 packages for a zip we
 * already make with fflate, and holds the server for the whole write (#1721 has the figures).
 *
 * No kind of cell can hold a formula, and every text goes through the guard, so a caller cannot
 * forget either (ASVS v5.0.0-1.2.10).
 */
export type Cell =
	| { kind: 'text'; value: string }
	/** A calendar day, at midnight UTC as the database holds it. */
	| { kind: 'day'; value: Date }
	| { kind: 'amount'; value: Money }
	| null;

export interface Sheet {
	name: string;
	columns: readonly { header: string; width: number }[];
	rows: Iterable<readonly Cell[]>;
}

/** Rows written between two turns of the event loop. */
const ROWS_PER_TURN = 500;

export function workbookStream({ name, columns, rows }: Sheet): ReadableStream<Uint8Array> {
	const source = rows[Symbol.iterator]();
	const styles = new Styles();
	let written = 0;
	let sent = false;
	let cancelled = false;
	let zip: Zip;
	let sheet: ZipDeflate;

	const openPart = (path: string) => {
		const part = new ZipDeflate(path);
		// Bit 3, « the sizes follow the data » (fflate shifts this field by one). fflate sets it in the
		// header before the part and not in the one at the end, and LibreOffice refuses the file. Its type
		// only lists the compression bits.
		Object.assign(part, { flag: 4 });
		zip.add(part);
		return part;
	};
	const addPart = (path: string, content: string) => {
		const part = openPart(path);
		part.push(strToU8(content), true);
	};
	const rowXml = (cells: readonly string[]) => {
		written += 1;
		return `<row r="${written}">${cells.join('')}</row>`;
	};
	const cellXml = (cell: Cell, column: number) => {
		const at = `${columnName(column)}${written + 1}`;
		if (!cell) return '';
		// The decimal string rather than a division: no amount goes through a float here.
		if (cell.kind === 'amount')
			return `<c r="${at}" s="${styles.amount(cell.value.exponent)}"><v>${toDecimalString(cell.value)}</v></c>`;
		if (cell.kind === 'text') return textXml(at, cell.value);
		const serial = daySerial(cell.value);
		return serial === null
			? textXml(at, cell.value.toISOString().slice(0, 10))
			: `<c r="${at}" s="${DAY_STYLE}"><v>${serial}</v></c>`;
	};

	const writeRows = () => {
		let xml = '';
		for (let count = 0; count < ROWS_PER_TURN; count++) {
			const next = source.next();
			if (next.done) {
				const table = `A1:${columnName(columns.length - 1)}${written}`;
				sheet.push(strToU8(`${xml}</sheetData><autoFilter ref="${table}"/></worksheet>`), true);
				addPart('xl/styles.xml', styles.xml());
				addPart('xl/workbook.xml', workbookXml(name, table));
				zip.end();
				return;
			}
			xml += rowXml(next.value.map(cellXml));
		}
		sheet.push(strToU8(xml));
	};

	return new ReadableStream<Uint8Array>({
		start(controller) {
			zip = new Zip((failure, chunk, final) => {
				if (failure) return controller.error(failure);
				if (chunk.length > 0) {
					controller.enqueue(chunk);
					sent = true;
				}
				if (final) controller.close();
			});
			addPart('[Content_Types].xml', CONTENT_TYPES);
			addPart('_rels/.rels', ROOT_RELATIONS);
			addPart('xl/_rels/workbook.xml.rels', WORKBOOK_RELATIONS);
			sheet = openPart('xl/worksheets/sheet1.xml');
			const widths = columns.map(
				({ width }, index) =>
					`<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
			);
			const titles = columns.map(({ header }, index) =>
				textXml(`${columnName(index)}1`, header, HEADER_STYLE)
			);
			sheet.push(
				strToU8(
					`${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0">` +
						'<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
						`</sheetView></sheetViews><cols>${widths.join('')}</cols><sheetData>${rowXml(titles)}`
				)
			);
		},
		async pull() {
			sent = false;
			// Until a chunk leaves: a `pull` that sends nothing is never called again, and the
			// compressor keeps what it is given until it has enough of it.
			while (!sent) {
				// Without a wait here, nothing else the server has to do gets its turn.
				await new Promise((resolve) => setImmediate(resolve));
				if (cancelled) return;
				writeRows();
			}
		},
		cancel() {
			cancelled = true;
			source.return?.();
		}
	});
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const CONTENT_TYPES =
	`${XML}<Types xmlns="${PACKAGE}/content-types">` +
	'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
	'<Default Extension="xml" ContentType="application/xml"/>' +
	`<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>` +
	`<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/>` +
	`<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`;
const ROOT_RELATIONS =
	`${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
	`<Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
const WORKBOOK_RELATIONS =
	`${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
	`<Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/>` +
	`<Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`;

/** The hidden name is what Excel itself saves beside a filter. */
const workbookXml = (name: string, table: string) =>
	`${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>` +
	`<sheet name="${escapeXml(name)}" sheetId="1" r:id="rId1"/></sheets><definedNames>` +
	'<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">' +
	`'${escapeXml(name)}'!${table.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` +
	'</definedNames></workbook>';

const HEADER_STYLE = 1;
const DAY_STYLE = 2;
/** The built-in short date: each reader's own order of day and month. */
const SHORT_DATE = 14;
/** Below 164, formats are Excel's own. */
const FIRST_OWN_FORMAT = 164;

/** The cell styles, one more for each number of decimals met. */
class Styles {
	private decimals: number[] = [];

	amount(decimals: number): number {
		let index = this.decimals.indexOf(decimals);
		if (index < 0) index = this.decimals.push(decimals) - 1;
		return DAY_STYLE + 1 + index;
	}

	xml(): string {
		const formats = this.decimals.map(
			(decimals, index) =>
				`<numFmt numFmtId="${FIRST_OWN_FORMAT + index}" formatCode="#,##0${
					decimals > 0 ? `.${'0'.repeat(decimals)}` : ''
				}"/>`
		);
		const cells = [
			'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
			'<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
			...[SHORT_DATE, ...this.decimals.map((_, index) => FIRST_OWN_FORMAT + index)].map(
				(format) =>
					`<xf numFmtId="${format}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
			)
		];
		return (
			`${XML}<styleSheet xmlns="${MAIN}">` +
			(formats.length > 0
				? `<numFmts count="${formats.length}">${formats.join('')}</numFmts>`
				: '') +
			'<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
			'<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
			'<fills count="2"><fill><patternFill patternType="none"/></fill>' +
			'<fill><patternFill patternType="gray125"/></fill></fills>' +
			'<borders count="1"><border/></borders>' +
			'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
			`<cellXfs count="${cells.length}">${cells.join('')}</cellXfs>` +
			'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
		);
	}
}

/** The most characters Excel takes in a cell. Past it, it calls the whole file damaged. */
const MAX_CELL_CHARACTERS = 32_767;

/** What XML 1.0 cannot hold, even escaped. A lone surrogate becomes U+FFFD once in UTF-8. */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** `_x003D_` in a cell means « = »: its first `_` is escaped so that the text means itself. */
const LOOKS_ESCAPED = /_(?=x[0-9A-Fa-f]{4}_)/g;

function textXml(at: string, value: string, style?: number): string {
	const text = guardFormulaLead(value.replace(NOT_XML, ''))
		.slice(0, MAX_CELL_CHARACTERS)
		// The cut may have left half of a character.
		.replace(/[\ud800-\udbff]$/, '');
	if (!text) return '';
	return (
		`<c r="${at}"${style ? ` s="${style}"` : ''} t="inlineStr"><is>` +
		`<t xml:space="preserve">${escapeXml(text.replace(LOOKS_ESCAPED, '_x005F_'))}</t></is></c>`
	);
}

const escapeXml = (value: string) =>
	value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/\r/g, '&#13;');

/** « A » for 0. A sheet here has a dozen columns, never past « Z ». */
const columnName = (index: number) => String.fromCharCode(65 + index);

/** 1 January 1970 as Excel counts days. */
const UNIX_EPOCH = 25_569;
/** 1 March 1900. Before it, Excel counts a 29 February 1900 that never was. */
const FIRST_SAFE_DAY = 61;

function daySerial(day: Date): number | null {
	const serial = Math.floor(day.getTime() / 86_400_000) + UNIX_EPOCH;
	return serial >= FIRST_SAFE_DAY ? serial : null;
}

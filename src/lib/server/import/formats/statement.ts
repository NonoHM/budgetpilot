import { withoutFractionZeros } from '$lib/domain/money';
import type { ParsedCsvRow } from '../types';
import { readOfx } from './ofx';
import { readQif } from './qif';
import { readCamt053 } from './camt';

/**
 * #300: OFX/QFX, QIF and CAMT.053 are turned into the TABLE a CSV would have been, and nothing else.
 *
 * Everything after this point is the CSV pipeline unchanged: the `generic` profile resolves the
 * header below through its aliases, the date order is decided over the whole column, amounts are
 * read as a CSV cell is, names are sanitised, a declared currency the import cannot read is refused
 * on its row and a file declaring two is refused whole (#1454), the account column feeds the
 * discriminant, and deduplication is the stored fingerprint.
 * A parser here therefore never refuses a VALUE: a date or amount it cannot read is passed through
 * as written, so the pipeline refuses that row and counts it rather than the row silently vanishing.
 * It refuses only what makes the whole FILE unreadable.
 */
export type StatementFormat = 'ofx' | 'qif' | 'camt053';

export interface StatementEntry {
	date: string;
	label: string;
	amount: string;
	/** ISO 4217 code the file declares for this entry, or '' when it declares none (QIF). */
	currency: string;
	/** The holder's account identifier, or '' when the file names none. */
	account: string;
}

/**
 * An OFX or CAMT amount is a machine decimal: one separator, never a grouping (OFX 2.2 section
 * 3.2.9.1 allows a comma or a dot; CAMT is `xs:decimal`). Its trailing zeros change no value, so
 * they are dropped (#1500): « 1500.00 » yen reads at exponent 0, and « 1.250 » dinars reaches the
 * pipeline as « 1.25 », which no thousands grouping could write. Anything else passes as written.
 */
export function machineDecimal(value: string): string {
	const amount = value.trim();
	return /^[+-]?\d+[.,]\d+$/.test(amount) ? withoutFractionZeros(amount) : value;
}

export type StatementRefusalCode = 'unreadable_statement' | 'several_accounts' | 'empty';

/** Carries a CODE and a fixed sentence only: no text from the file ever reaches a refusal. */
export class StatementRefusal extends Error {
	constructor(readonly code: StatementRefusalCode) {
		super(`Statement refused: ${code}`);
		this.name = 'StatementRefusal';
	}
}

/** The header `generic` resolves through `REQUIRED_COLUMN_ALIASES` and `CURRENCY_COLUMNS`. */
export const STATEMENT_HEADER = ['date', 'label', 'amount', 'currency', 'account'] as const;

const EXTENSIONS: Record<string, StatementFormat> = {
	ofx: 'ofx',
	qfx: 'ofx',
	qif: 'qif',
	xml: 'camt053'
};

export function statementFormatOfName(fileName: string): StatementFormat | null {
	const extension = /\.([a-z0-9]+)$/.exec(fileName.toLowerCase())?.[1];
	return (extension && EXTENSIONS[extension]) || null;
}

/**
 * Bytes to text. Valid UTF-8 is read as UTF-8; anything else as Windows-1252. That is not a guess:
 * bytes that fail UTF-8 are proven not to be UTF-8, and Windows-1252 is the only single-byte reading
 * that yields text for every byte French banks write (ISO-8859-1 agrees with it on every printable
 * character and maps 0x80-0x9F to control characters, which no statement carries). It is also what
 * an OFX 1.x header declares as `CHARSET:1252`.
 */
function decode(bytes: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

/** Which format the CONTENT is, read from its first characters (ASVS 5.2.2: content, not name). */
export function sniffStatementFormat(text: string): StatementFormat | null {
	const head = text.slice(0, 4096).trimStart();
	if (/^OFXHEADER\s*:/i.test(head) || /<OFX>/i.test(head)) return 'ofx';
	if (/^!(Type|Account|Option)\b/i.test(head)) return 'qif';
	if (head.startsWith('<')) return 'camt053';
	return null;
}

const READERS: Record<StatementFormat, (text: string) => StatementEntry[]> = {
	ofx: readOfx,
	qif: readQif,
	camt053: readCamt053
};

/**
 * Reads a statement whose NAME claims `format`, refusing when the content is another format.
 * @throws StatementRefusal
 */
export function readStatement(bytes: Uint8Array, format: StatementFormat): ParsedCsvRow[] {
	const text = decode(bytes);
	if (sniffStatementFormat(text) !== format) throw new StatementRefusal('unreadable_statement');
	// Deny by default: no statement format here needs a DTD, so none is handed to a parser. This is
	// the XXE and entity-expansion control (ASVS 1.5.1), ahead of the parser's own behaviour.
	if (/<!(DOCTYPE|ENTITY)/i.test(text)) throw new StatementRefusal('unreadable_statement');

	const entries = READERS[format](text);
	if (new Set(entries.map((entry) => entry.account)).size > 1)
		throw new StatementRefusal('several_accounts');
	if (entries.length === 0) throw new StatementRefusal('empty');

	return [
		{ cells: [...STATEMENT_HEADER], line: 1 },
		...entries.map((entry, index) => ({
			// Line numbers count TRANSACTIONS, as in the table a CSV of this file would be: a
			// structured file has no line a reader could match a transaction to (OFX 2 and CAMT are
			// often a single line).
			line: index + 2,
			cells: [entry.date, entry.label, entry.amount, entry.currency, entry.account]
		}))
	];
}

/** One space between words, and the distinct non-empty parts in order. */
export function joinLabel(parts: string[]): string {
	const kept: string[] = [];
	for (const part of parts) {
		const clean = part.replace(/\s+/g, ' ').trim();
		if (clean && !kept.includes(clean)) kept.push(clean);
	}
	return kept.join(' ');
}

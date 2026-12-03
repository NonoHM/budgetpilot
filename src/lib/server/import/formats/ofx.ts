import { joinLabel, StatementRefusal, type StatementEntry } from './statement';

/**
 * OFX 1.x (SGML, leaf elements unclosed) and OFX 2.x (XML) read by ONE scanner, without an XML
 * parser and without eval. Aggregates (`STMTRS`, `STMTTRN`, ...) are closed in both versions, so
 * they are found by their open and close tags; a leaf is the text after its open tag up to the next
 * `<`, which is right in both versions.
 *
 * Every search is `indexOf` from a moving offset, never a regular expression spanning an aggregate:
 * a lazy pattern over a missing close tag rescans to the end of the file once per open tag, which is
 * quadratic on a 256 kB upload made of open tags.
 */
export function readOfx(text: string): StatementEntry[] {
	// Tag names are case-insensitive in practice. Upper-casing a-z only keeps every offset valid,
	// which `toUpperCase()` does not (it turns one `ß` into `SS`).
	const upper = text.replace(/[a-z]+/g, (letters) => letters.toUpperCase());
	const leaf = (range: Range, tag: string) => leafValue(text, upper, range, tag);

	const statements = [
		...blocks(upper, 'STMTRS', { start: 0, end: upper.length }),
		...blocks(upper, 'CCSTMTRS', { start: 0, end: upper.length })
	];
	// An OFX file with no bank or card statement (an investment statement, a sign-on reply) holds
	// nothing this import can read.
	if (statements.length === 0) throw new StatementRefusal('unreadable_statement');

	const entries: StatementEntry[] = [];
	for (const statement of statements) {
		const currency = leaf(statement, 'CURDEF');
		const account = leaf(statement, 'ACCTID');
		for (const transaction of blocks(upper, 'STMTTRN', statement)) {
			// OFX 2.2 section 5.2: inside <CURRENCY> the amounts are in CURSYM, not CURDEF.
			// <ORIGCURRENCY> means they were already converted to CURDEF, so it changes nothing here.
			const override = blocks(upper, 'CURRENCY', transaction)[0];
			const posted = leaf(transaction, 'DTPOSTED');
			const date = /^(\d{4})(\d{2})(\d{2})/.exec(posted);
			entries.push({
				date: date ? `${date[1]}-${date[2]}-${date[3]}` : posted,
				label: joinLabel([leaf(transaction, 'NAME'), leaf(transaction, 'MEMO')]),
				amount: leaf(transaction, 'TRNAMT'),
				currency: override ? leaf(override, 'CURSYM') : currency,
				account
			});
		}
	}
	return entries;
}

interface Range {
	start: number;
	end: number;
}

/** Every `<TAG>...</TAG>` inside `within`. An aggregate opened and never closed is a truncated file. */
function blocks(upper: string, tag: string, within: Range): Range[] {
	const open = `<${tag}>`;
	const close = `</${tag}>`;
	const found: Range[] = [];
	let from = within.start;
	for (;;) {
		const start = upper.indexOf(open, from);
		if (start < 0 || start >= within.end) return found;
		const end = upper.indexOf(close, start + open.length);
		if (end < 0 || end + close.length > within.end) throw new StatementRefusal('unreadable_statement');
		found.push({ start: start + open.length, end });
		from = end + close.length;
	}
}

function leafValue(text: string, upper: string, range: Range, tag: string): string {
	const open = `<${tag}>`;
	const start = upper.indexOf(open, range.start);
	if (start < 0 || start >= range.end) return '';
	const valueStart = start + open.length;
	const next = upper.indexOf('<', valueStart);
	return decodeEntities(text.slice(valueStart, next < 0 || next > range.end ? range.end : next)).trim();
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The five XML entities and numeric character references; anything else stays as written. */
function decodeEntities(value: string): string {
	return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/gi, (whole, name: string) => {
		if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
		const point = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
		const valid = point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff);
		return valid ? String.fromCodePoint(point) : whole;
	});
}

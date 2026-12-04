import { joinLabel, machineDecimal, StatementRefusal, type StatementEntry } from './statement';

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
				amount: machineDecimal(leaf(transaction, 'TRNAMT')),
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

/**
 * Every `<TAG>...</TAG>` inside `within`. An aggregate opened and never closed is a truncated file.
 * Searches a slice of `within` only, so a tag absent from one transaction is not looked for in the
 * rest of the file: unbounded, that is one scan of the file per transaction.
 */
function blocks(upper: string, tag: string, within: Range): Range[] {
	const local = upper.slice(within.start, within.end);
	const open = `<${tag}>`;
	const close = `</${tag}>`;
	const found: Range[] = [];
	let from = 0;
	for (;;) {
		const start = local.indexOf(open, from);
		if (start < 0) return found;
		const end = local.indexOf(close, start + open.length);
		const next = local.indexOf(open, start + open.length);
		// Unclosed, or a second one opening before this one closes: the two would merge into one.
		if (end < 0 || (next >= 0 && next < end)) throw new StatementRefusal('unreadable_statement');
		found.push({ start: within.start + start + open.length, end: within.start + end });
		from = end + close.length;
	}
}

function leafValue(text: string, upper: string, range: Range, tag: string): string {
	const local = upper.slice(range.start, range.end);
	const open = `<${tag}>`;
	const start = local.indexOf(open);
	if (start < 0) return '';
	const valueStart = start + open.length;
	const next = local.indexOf('<', valueStart);
	const valueEnd = next < 0 ? local.length : next;
	return decodeEntities(text.slice(range.start + valueStart, range.start + valueEnd)).trim();
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The five XML entities and numeric character references; anything else stays as written. */
function decodeEntities(value: string): string {
	return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/gi, (whole, name: string) => {
		if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
		const point =
			name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
		const valid = point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff);
		return valid ? String.fromCodePoint(point) : whole;
	});
}

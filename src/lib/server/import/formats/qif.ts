import { joinLabel, StatementRefusal, type StatementEntry } from './statement';

/** The `!Type:` sections that hold cash transactions. `Invst` holds trades, refused below. */
const CASH_TYPES = new Set(['bank', 'cash', 'ccard', 'oth a', 'oth l']);

/**
 * QIF: one field per line, its first character the field code, `^` ending a record.
 *
 * Read: D date, T (or U) amount, P payee, M memo. Ignored: everything else, including split lines
 * (`S`, `E`, `$`), whose amounts sum to T, and category lists (`!Type:Cat`, `!Type:Class`).
 * The DATE ORDER is not decided here: QIF writes `03/11/2026` for either reading, and the pipeline
 * decides the order from the whole column or asks, exactly as for a CSV.
 */
export function readQif(text: string): StatementEntry[] {
	const entries: StatementEntry[] = [];
	let section = '';
	let accounts = 0;
	let record: Record<string, string> = Object.create(null);

	const end = () => {
		if (section === 'account') accounts += Object.keys(record).length > 0 ? 1 : 0;
		else if (CASH_TYPES.has(section) && (record.D || record.T || record.U))
			entries.push({
				date: qifDate(record.D ?? ''),
				label: joinLabel([record.P ?? '', record.M ?? '']),
				amount: qifAmount(record.T ?? record.U ?? ''),
				currency: '',
				account: ''
			});
		record = Object.create(null);
	};

	for (const line of text.split(/\r?\n|\r/)) {
		if (line.startsWith('!')) {
			end();
			const header = line.slice(1).trim().toLowerCase();
			if (header === 'account') section = 'account';
			else if (header.startsWith('type:')) section = header.slice(5).trim();
			else if (header.startsWith('option') || header.startsWith('clear')) continue;
			if (section === 'invst') throw new StatementRefusal('unreadable_statement');
			continue;
		}
		if (line.startsWith('^')) {
			end();
			continue;
		}
		const code = line[0];
		// First occurrence wins: a split's own lines never reuse D, T, U, P or M.
		if (code && !(code in record)) record[code] = line.slice(1);
	}
	end();

	if (accounts > 1) throw new StatementRefusal('several_accounts');
	return entries;
}

/**
 * `1/ 2'26` and `01/02/2026` to `01/02/2026`. The apostrophe is Quicken's mark for a year in the
 * 2000s. Any other shape (a two-digit year after a slash, whose century nothing states) is passed
 * through as written, and the pipeline refuses that row.
 */
function qifDate(raw: string): string {
	const value = raw.replace(/\s+/g, '');
	const match = /^(\d{1,2})[/.-](\d{1,2})(?:'(\d{2})|[/.-](\d{4}))$/.exec(value);
	if (!match) return raw.trim();
	const year = match[4] ?? `20${match[3]}`;
	return `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${year}`;
}

/**
 * Quicken writes `1,500.00`. Grouping is removed only when BOTH separators are present, which proves
 * which one is the decimal; `1,500` alone is passed through, and the pipeline decides the file's
 * decimal separator from the whole column, as for a CSV.
 */
function qifAmount(raw: string): string {
	const value = raw.trim();
	if (/^[-+]?\d{1,3}(,\d{3})+\.\d+$/.test(value)) return value.replace(/,/g, '');
	if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(value)) return value.replace(/\./g, '');
	return value;
}

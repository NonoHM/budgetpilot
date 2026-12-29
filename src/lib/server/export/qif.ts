import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { money, toDecimalString } from '$lib/domain/money';
import type { Locale } from '$lib/paraglide/runtime';
import { anonymizeDetailText, maskGroupedNumbers } from '$lib/server/transactions/anonymize';
import { exportLinesOf } from '$lib/server/transactions/exportLines';
import { signedCents, statementWriter, type Statement } from './statements';

/**
 * QIF: one field per line, `^` after each transaction.
 *
 * The first line is the type, with no `!Account` before it: Actual Budget refuses the file otherwise,
 * and the account's name is the one of the file. Written in UTF-8.
 */
function qif({ rows }: Statement, locale: Locale): string {
	const monthFirst = locale === 'en';
	const lines = ['!Type:Bank'];
	const add = (code: string, value: string) => {
		const text = oneLine(value);
		if (text) lines.push(code + text);
	};
	for (const row of rows) {
		const [year, month, day] = row.date.toISOString().slice(0, 10).split('-');
		const amount = (cents: number) => toDecimalString(money(cents, row.currency, row.exponent));
		// Natures are not in the file, and no filter cuts a transaction here.
		const parts = exportLinesOf(row, new Map(), null);
		lines.push(`D${monthFirst ? `${month}/${day}` : `${day}/${month}`}/${year}`);
		lines.push(`T${amount(signedCents(row))}`);
		add('P', row.label);
		// As in the Excel file: masked, and left out where an import repeated the label there.
		if (row.notes !== row.label)
			add('M', anonymizeDetailText(maskGroupedNumbers(row.notes ?? ''), Infinity));
		add('L', category(parts[0].allocation.category));
		if (parts.length > 1)
			for (const { allocation, amountCents, index } of parts) {
				// Even with no category: this is the line that opens a part.
				lines.push(`S${category(allocation.category)}`);
				add('E', row.splits[index]?.note ?? '');
				lines.push(`$${amount(amountCents)}`);
			}
		lines.push('^');
	}
	return `${lines.join('\n')}\n`;
}

export const writeQif = statementWriter('qif', qif);

/** A line break would start another field, or end the transaction. */
const oneLine = (value: string) => value.replace(/[\p{Cc}\s]+/gu, ' ').trim();

/**
 * `:` opens a subcategory, `/` a class, and `[ ]` names an account, which the other app would credit
 * with a transfer. None of them means that in a name typed here.
 */
function category(name: string): string {
	if (name === UNCLASSIFIED_CATEGORY) return '';
	return oneLine(name.replace(/[:/]/g, '-').replace(/\[/g, '(').replace(/\]/g, ')'));
}

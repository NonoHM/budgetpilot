import type { Locale } from '$lib/paraglide/runtime';

/**
 * The first line of an Excel export, by language.
 *
 * Constants rather than catalogue messages, because the import recognises its own workbook by them
 * (`isExcelExport`): a file exported today must still be recognised once a title is reworded. To
 * change one, keep the old line in a list `isExcelExport` reads too.
 */
export const EXCEL_EXPORT_HEADERS = {
	en: [
		'Date',
		'Label',
		'Category',
		'Amount',
		'Currency',
		'Nature',
		'Account',
		'Tags',
		'Notes',
		'Part'
	],
	fr: [
		'Date',
		'Libellé',
		'Catégorie',
		'Montant',
		'Devise',
		'Nature',
		'Compte',
		'Étiquettes',
		'Notes',
		'Part'
	]
} as const satisfies Record<Locale, readonly string[]>;

/** The first line of the list that goes with the receipts of an export, by language. As above. */
export const RECEIPT_LIST_HEADERS = {
	en: ['Date', 'Label', 'Amount', 'Currency', 'Account', 'Receipt file'],
	fr: ['Date', 'Libellé', 'Montant', 'Devise', 'Compte', 'Fichier du justificatif']
} as const satisfies Record<Locale, readonly string[]>;

/**
 * Whether these titles are those of a workbook this app exported, for reading and not for import. Columns the member added after them change
 * nothing. Accents count for « something here »: saved as CSV by Excel on Windows, the file is not
 * UTF-8 and each of them arrives damaged.
 */
export function isExcelExport(titles: readonly string[]): boolean {
	const read = titles.map(plain);
	return [EXCEL_EXPORT_HEADERS, RECEIPT_LIST_HEADERS]
		.flatMap(Object.values<readonly string[]>)
		.some((header) => header.every((title, index) => read[index] === plain(title)));
}

const plain = (title: string) => title.trim().replace(/[^ -~]+/g, '?');

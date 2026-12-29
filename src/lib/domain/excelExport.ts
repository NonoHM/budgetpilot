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

/**
 * Whether these titles are those of an Excel export. Columns the member added after them change
 * nothing. Accents count for « something here »: saved as CSV by Excel on Windows, the file is not
 * UTF-8 and each of them arrives damaged.
 */
export function isExcelExport(titles: readonly string[]): boolean {
	const read = titles.map(plain);
	return Object.values(EXCEL_EXPORT_HEADERS).some((header) =>
		header.every((title, index) => read[index] === plain(title))
	);
}

const plain = (title: string) => title.trim().replace(/[^ -~]+/g, '?');

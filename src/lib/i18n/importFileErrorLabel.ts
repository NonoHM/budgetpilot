import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { ImportFileError } from '$lib/server/import/file';
import { fileSizeText } from './fileSize';

/** The size is rounded up and the limit down, so a file just over never reads as equal to it. */
export function statementTooLarge(size: number, max: number): string {
	const step = max < 1_000_000 ? 1000 : 100_000;
	const text = (bytes: number) => fileSizeText(bytes * step, getLocale());
	return m.import_error_too_large({
		size: text(Math.ceil(size / step)),
		max: text(Math.floor(max / step))
	});
}

/**
 * The only place a refused upload becomes language, for BOTH import routes.
 *
 * `/import` kept this mapping privately and `/import/columns` had none: it answered « Le fichier de
 * relevé est vide. » for every code, so an unreadable workbook was reported there as empty (#595).
 * One function both call is what stops the two screens disagreeing about one file.
 *
 * No `default` arm, as in `refusalLabel.ts`: a code added to `IMPORT_FILE_ERROR_CODES` without a
 * sentence here fails to compile.
 */
export function importFileErrorLabel(err: ImportFileError): string {
	switch (err.code) {
		case 'too_large':
			return statementTooLarge(err.params?.size ?? 0, err.params?.max ?? 0);
		case 'expands_too_far':
			// Megabytes rather than bytes: the figures here are in the millions, and the number the
			// user can act on is "how much bigger than allowed", not the exact byte count.
			return m.import_error_expands_too_far({
				size: Math.ceil((err.params?.size ?? 0) / 1_000_000),
				max: Math.floor((err.params?.max ?? 0) / 1_000_000)
			});
		case 'bad_extension':
			return m.import_error_bad_extension();
		case 'unreadable_workbook':
			return m.import_error_unreadable_workbook();
		case 'unreadable_statement':
			return m.import_error_unreadable_statement();
		case 'several_accounts':
			return m.import_error_several_accounts();
		case 'excel_export':
			return m.import_error_excel_export();
		case 'empty':
			return m.import_error_empty_file();
		case 'exceeds_resource_ceiling':
			return m.import_error_too_spread_out();
	}
}

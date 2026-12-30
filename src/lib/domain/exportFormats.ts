import { browserCookie } from './browserCookie';

/**
 * The formats a member can export transactions in, in the order the dialog lists them. The first is
 * the one selected before a choice has been made.
 *
 * To add one: its id here, its words in `components/export/formatText.ts`, its writer in
 * `server/export/formats.ts`. The type of the two others refuses a format left half added.
 */
export const EXPORT_FORMATS = ['xlsx', 'pdf', 'csv', 'ofx', 'qif', 'json'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * Folded in the dialog, since few members need them. Each holds whole transactions, never the part
 * of a split that a category filter kept.
 */
export const RARE_FORMATS = ['ofx', 'qif', 'json'] as const satisfies readonly ExportFormat[];

export const isRareFormat = (format: ExportFormat) => RARE_FORMATS.some((one) => one === format);

/** The rare formats another finance app reads as a bank statement: one file per account. */
export const STATEMENT_FORMATS = [
	'ofx',
	'qif'
] as const satisfies readonly (typeof RARE_FORMATS)[number][];

export const isStatementFormat = (format: ExportFormat) =>
	STATEMENT_FORMATS.some((one) => one === format);

/**
 * An address that names no format is the CSV: it is what the arrow links to without JavaScript, and
 * what every link saved before the dialog existed expects. `null`: a format nobody writes.
 */
export function parseExportFormat(value: string | null): ExportFormat | null {
	if (!value) return 'csv';
	return EXPORT_FORMATS.find((format) => format === value) ?? null;
}

/** The last format exported, kept by the browser so the usual export is two presses. */
export const EXPORT_FORMAT_COOKIE = 'bp-export';

export function exportFormatCookie(format: ExportFormat, secure: boolean): string {
	return browserCookie(EXPORT_FORMAT_COOKIE, format, secure);
}

/** `cookies` is `document.cookie`. A format no longer offered is as good as none. */
export function lastExportFormat<F extends string>(cookies: string, offered: readonly F[]): F {
	const kept = cookies
		.split('; ')
		.find((cookie) => cookie.startsWith(`${EXPORT_FORMAT_COOKIE}=`))
		?.slice(EXPORT_FORMAT_COOKIE.length + 1);
	return offered.find((format) => format === kept) ?? offered[0];
}

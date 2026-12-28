/**
 * The formats a member can export transactions in, in the order the dialog lists them. The first is
 * the one selected before a choice has been made.
 *
 * To add one: its id here, its words in `components/export/formatText.ts`, its writer in
 * `server/export/formats.ts`. The type of the two others refuses a format left half added.
 */
export const EXPORT_FORMATS = ['csv'] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * An address that names no format is the CSV: it is what the arrow links to without JavaScript, and
 * what every link saved before the dialog existed expects. `null`: a format nobody writes.
 */
export function parseExportFormat(value: string | null): ExportFormat | null {
	if (!value) return 'csv';
	return EXPORT_FORMATS.find((format) => format === value) ?? null;
}

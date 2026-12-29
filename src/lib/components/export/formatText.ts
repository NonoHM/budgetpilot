import * as m from '$lib/paraglide/messages';
import type { ExportFormat } from '$lib/domain/exportFormats';

/** What the dialog says of each format: its name, then what it is good for in a few words. */
export const EXPORT_FORMAT_TEXT: Record<ExportFormat, { label: string; hint: () => string }> = {
	xlsx: { label: 'Excel', hint: m.export_format_xlsx_hint },
	pdf: { label: 'PDF', hint: m.export_format_pdf_hint },
	csv: { label: 'CSV', hint: m.export_format_csv_hint }
};

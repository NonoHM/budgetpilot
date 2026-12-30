import * as m from '$lib/paraglide/messages';
import type { ExportFormat } from '$lib/domain/exportFormats';

/** What the dialog says of each format: its name, then what it is good for in a few words. */
export const EXPORT_FORMAT_TEXT: Record<
	ExportFormat,
	{
		label: string;
		hint: () => string;
		/** What stays behind and the hint has no room for, said once the format is chosen. */
		loses?: () => string;
	}
> = {
	xlsx: { label: 'Excel', hint: m.export_format_xlsx_hint },
	pdf: { label: 'PDF', hint: m.export_format_pdf_hint },
	csv: { label: 'CSV', hint: m.export_format_csv_hint },
	ofx: { label: 'OFX', hint: m.export_format_ofx_hint, loses: m.export_ofx_loses },
	qif: { label: 'QIF', hint: m.export_format_qif_hint, loses: m.export_qif_loses },
	json: { label: 'JSON', hint: m.export_format_json_hint, loses: m.export_json_loses }
};

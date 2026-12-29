import type { ExportFormat } from '$lib/domain/exportFormats';
import type { DataExport } from '$lib/server/logging/events';
import type { TransactionScope } from '$lib/server/transactions/scope';
import { writeCsv } from './csv';
import { writeOfx } from './ofx';
import { writePdf } from './pdf';
import { writeQif } from './qif';
import { writeXlsx } from './xlsx';

/** One format of the export. Each reads the columns it needs, through the scope it is given. */
export interface ExportWriter {
	contentType: string;
	extension: string;
	/** What the log names the download (`logging/events.ts`). */
	logged: DataExport;
	write(
		userId: string,
		scope: Exclude<TransactionScope, { kind: 'invalid' }>
	): Promise<{
		body: BodyInit;
		/** The transactions read, never the lines written, which are a different count (L4b-2). */
		transactions: number;
		/** The body is a zip of several files in this format. */
		archive?: true;
	}>;
}

/** Closed by the type: a format offered on screen (`domain/exportFormats.ts`) has its writer here. */
export const EXPORT_WRITERS: Record<ExportFormat, ExportWriter> = {
	xlsx: {
		contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		extension: 'xlsx',
		logged: 'transactions_xlsx',
		write: writeXlsx
	},
	pdf: {
		contentType: 'application/pdf',
		extension: 'pdf',
		logged: 'transactions_pdf',
		write: writePdf
	},
	csv: {
		contentType: 'text/csv; charset=utf-8',
		extension: 'csv',
		logged: 'transactions_csv',
		write: writeCsv
	},
	ofx: {
		contentType: 'application/x-ofx',
		extension: 'ofx',
		logged: 'transactions_ofx',
		write: writeOfx
	},
	qif: {
		contentType: 'application/x-qif; charset=utf-8',
		extension: 'qif',
		logged: 'transactions_qif',
		write: writeQif
	}
};

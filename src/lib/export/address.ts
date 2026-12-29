import type { ExportFormat } from '$lib/domain/exportFormats';

/** The query of the rows one export holds. An empty value filters nothing and is left out. */
export function chosenRows(choice: { from: string; to: string; account: string }): string {
	return new URLSearchParams(Object.entries(choice).filter(([, value]) => value)).toString();
}

/** « 1 » adds the receipts of the rows. Anything else is no. */
export const RECEIPTS_PARAM = 'receipts';

/** `rows` is a query, from the list's own address or from `chosenRows`. */
export function exportAddress(
	route: string,
	rows: string,
	format: ExportFormat,
	receipts = false
): string {
	const params = new URLSearchParams(rows);
	params.set('format', format);
	if (receipts) params.set(RECEIPTS_PARAM, '1');
	return `${route}?${params}`;
}

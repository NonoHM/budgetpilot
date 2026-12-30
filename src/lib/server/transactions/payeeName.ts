import { cleanPayee } from '$lib/domain/payee';
import { truncateText } from './anonymize';

/**
 * The payee name a row shows (#1520), cleaned from the RAW label so the list and the detail agree
 * (the detail's label is masked first, and masking glues a card mask onto the merchant). When
 * nothing survives cleaning, the label already shown stands in.
 */
export function payeeName(raw: string, shown: string): string {
	const { name } = cleanPayee(raw);
	return name ? truncateText(name, 64) : shown;
}

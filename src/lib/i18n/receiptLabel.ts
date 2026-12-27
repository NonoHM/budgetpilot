import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import * as m from '$lib/paraglide/messages';
import type { ReceiptRefusal } from '$lib/server/receipts/service';

/** Why a receipt was not attached, in one line that says what to do next where something can be. */
export function receiptRefusalLabel(reason: ReceiptRefusal, maxMegabytes: number): string {
	switch (reason) {
		case 'transaction':
			return m.transactions_error_transaction_not_found();
		case 'too-large':
			return m.receipts_error_too_large({ max: maxMegabytes });
		case 'format':
			return m.receipts_error_format();
		case 'empty':
		case 'damaged':
			return m.receipts_error_damaged();
		case 'too-many':
			return m.receipts_error_too_many({ max: MAX_RECEIPTS_PER_TRANSACTION });
		case 'full':
			return m.receipts_error_full();
		case 'storage':
		case 'unexpected':
			return m.receipts_error_failed();
	}
}

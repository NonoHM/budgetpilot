import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { ReceiptRefusal } from '$lib/server/receipts/service';

/** Why a receipt was not added or linked, in one line that says what to do next where something can be. */
export function receiptRefusalLabel(reason: ReceiptRefusal, maxMegabytes: number): string {
	switch (reason) {
		case 'transaction':
			return m.transactions_error_transaction_not_found();
		case 'gone':
			return m.receipts_error_gone();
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

/** The day a receipt was added, where the reader is: rendered again in the browser, in its time zone. */
export function receiptDay(added: Date): string {
	const thisYear = added.getFullYear() === new Date().getFullYear();
	return added.toLocaleDateString(getLocale(), {
		day: 'numeric',
		month: 'short',
		year: thisYear ? undefined : 'numeric'
	});
}

import type { RecurringFlow } from '$lib/domain/forecast';
import { normalizeRecurringLabel } from '$lib/domain/recurrence';
import { anonymizeMerchant } from '$lib/server/reports/monthly';
import { loadLiveExpenseFlows } from '$lib/server/upcoming-bills/service';

/** A payment that looks like a loan's, offered in the form and never filled in by itself. */
export interface DetectedLoanPayment {
	label: string;
	amountCents: number;
}

// Not « Pret a Manger ».
const LOAN = /\b(pret(?! a\b)|emprunt|credit (immo|auto|conso|habitat)\w*|loan|mortgage)\b/;

/** The largest monthly payment named like a loan and that no debt follows yet. */
export function loanPaymentIn(
	flows: readonly RecurringFlow[],
	followedCents: ReadonlySet<number>
): DetectedLoanPayment | null {
	const [found] = flows
		.filter(
			(flow) =>
				flow.cadence === 'monthly' &&
				LOAN.test(normalizeRecurringLabel(flow.label)) &&
				!followedCents.has(flow.averageAmountCents)
		)
		.sort((a, b) => b.averageAmountCents - a.averageAmountCents);
	return found
		? { label: anonymizeMerchant(found.label), amountCents: found.averageAmountCents }
		: null;
}

/** In the member's base. A hint only: when the transactions cannot be read, the form goes without. */
export async function detectLoanPayment(
	userId: string,
	followedCents: ReadonlySet<number>
): Promise<DetectedLoanPayment | null> {
	try {
		return loanPaymentIn(await loadLiveExpenseFlows(userId), followedCents);
	} catch {
		return null;
	}
}

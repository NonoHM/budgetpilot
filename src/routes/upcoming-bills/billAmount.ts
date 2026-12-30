import { formatAmountRangeBounds, formatCents } from '$lib/money/display';
import { baseDenomination } from '$lib/money/baseDenomination';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { UpcomingBillRowView } from '$lib/server/upcoming-bills/service';

/** `minAmountCents`/`maxAmountCents` are UNSIGNED magnitudes, so the direction's sign is applied
 *  with the same U+2212 glyph the fixed branch uses — Intl's own negative-currency output is an
 *  ASCII hyphen, which would put two different minus glyphs in one list. `formatAmountRangeBounds`
 *  owns the signing and the once-only currency symbol; it is shared with UpcomingBillsCard so the
 *  two surfaces cannot print a range differently. */
export function billAmount(row: UpcomingBillRowView): string {
	const sign = row.amountCents >= 0 ? '+' : '−';
	if (row.variability === 'variable') {
		return m.bills_amount_range(
			formatAmountRangeBounds(
				row.minAmountCents,
				row.maxAmountCents,
				sign,
				getLocale(),
				baseDenomination()
			)
		);
	}
	return `${sign}${formatCents(Math.abs(row.amountCents), getLocale(), baseDenomination())}`;
}

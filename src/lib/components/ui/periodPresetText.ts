import * as m from '$lib/paraglide/messages';
import type { PeriodPresetId } from '$lib/domain/periodPresets';

/** One name per period, on every screen that offers it. */
export const PERIOD_PRESET_TEXT: Record<PeriodPresetId, () => string> = {
	thisMonth: m.transactions_period_preset_this_month,
	lastMonth: m.transactions_period_preset_last_month,
	last30Days: m.transactions_period_preset_last_30_days,
	thisQuarter: m.transactions_period_preset_this_quarter,
	thisYear: m.transactions_period_preset_this_year,
	last12Months: m.transactions_period_preset_last_12_months,
	last90Days: m.reports_period_last_90_days,
	allTime: m.reports_period_all_time
};

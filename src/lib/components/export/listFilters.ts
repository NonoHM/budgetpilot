import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { PERIOD_FLOOR } from '$lib/domain/periodPresets';
import { periodSummary } from '$lib/domain/periodSummary';

/** The filters of the Transactions list that can leave rows out of an export. */
export interface ListFilters {
	q: string;
	qMode: string;
	type: string;
	category: string;
	from: string;
	to: string;
	importBatchId: string;
	ids: string;
	split: string;
}

const NATURES: Record<string, () => string> = {
	expense: m.transactions_totals_expense_label,
	income: m.transactions_totals_income_label,
	classify: m.transactions_classify_tab_label
};

function periodText({ from, to }: ListFilters, todayIso: string, invalid: boolean): string {
	if (invalid)
		return m.transactions_filter_active_trigger({
			dimension: m.transactions_filter_dimension_period(),
			value: m.transactions_period_invalid_value()
		});
	const start = from === PERIOD_FLOOR ? '' : from;
	const day = (iso: string) => periodSummary(iso, iso, getLocale());
	if (start && to) return periodSummary(start, to, getLocale());
	if (start) return m.transactions_period_open_start({ date: day(start) });
	if (!to) return '';
	return from && to === todayIso
		? m.reports_period_all_time()
		: m.transactions_period_open_end({ date: day(to) });
}

function searchText({ q, qMode }: ListFilters): string {
	const text = q && m.tags_bulk_filter_search({ query: q });
	return text && qMode === 'regex' ? `${text} (${m.transactions_regex_summary_badge()})` : text;
}

/** Every filter in force on the list, one short text each, for the export's summary. */
export function listFilterTexts(
	filters: ListFilters,
	shown: {
		todayIso: string;
		invalidPeriod: boolean;
		/** The names on screen: the address holds an id, or a category's stored name. */
		category?: string;
		account?: string;
		tag?: string;
	}
): string[] {
	return [
		NATURES[filters.type]?.(),
		periodText(filters, shown.todayIso, shown.invalidPeriod),
		filters.category && (shown.category ?? filters.category),
		shown.account,
		shown.tag && m.tags_bulk_filter_tag({ tag: shown.tag }),
		filters.split === 'split' && m.splits_filter_option_split(),
		filters.split === 'unsplit' && m.splits_filter_option_unsplit(),
		searchText(filters),
		(filters.ids || filters.importBatchId) && m.export_filter_link()
	].filter((text): text is string => !!text);
}

import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import type { PhraseWords } from '$lib/domain/searchPhrase';
import * as m from '$lib/paraglide/messages';
import { locales } from '$lib/paraglide/runtime';

type Message = (
	inputs: Record<string, never>,
	options: { locale: (typeof locales)[number] }
) => string;

/** The words a catalogue lists between commas, in every language: a phrase may mix them. */
const listed = (...messages: Message[]): string[] =>
	messages.flatMap((message) =>
		locales.flatMap((locale) =>
			message({}, { locale })
				.split(',')
				.map((word) => word.trim())
		)
	);

/** The fixed words the general search reads in a phrase (#1883). */
export function phraseWords(): PhraseWords {
	return {
		filler: listed(m.phrase_words_filler),
		since: listed(m.phrase_words_since),
		until: listed(m.phrase_words_until),
		latest: listed(m.phrase_words_latest),
		types: {
			expense: listed(m.phrase_words_expense),
			income: listed(m.phrase_words_income),
			classify: listed(m.phrase_words_classify)
		},
		periods: {
			today: listed(m.phrase_words_today),
			yesterday: listed(m.phrase_words_yesterday),
			thisWeek: listed(m.phrase_words_this_week),
			lastWeek: listed(m.phrase_words_last_week),
			thisMonth: listed(m.phrase_words_this_month),
			lastMonth: listed(m.phrase_words_last_month),
			thisQuarter: listed(m.phrase_words_this_quarter),
			lastQuarter: listed(m.phrase_words_last_quarter),
			thisYear: listed(m.phrase_words_this_year),
			lastYear: listed(m.phrase_words_last_year),
			lastDays: listed(m.phrase_words_last_days),
			lastWeeks: listed(m.phrase_words_last_weeks),
			lastMonths: listed(m.phrase_words_last_months)
		},
		months: Array.from({ length: 12 }, (_, month) =>
			locales.map((locale) =>
				new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
					Date.UTC(2026, month, 1)
				)
			)
		),
		meanings: [
			[UNCLASSIFIED_CATEGORY, ...listed(m.common_category_uncategorized)],
			listed(m.category_default_food, m.phrase_words_food),
			listed(m.category_default_dining, m.phrase_words_dining),
			listed(m.category_default_transport, m.phrase_words_transport),
			listed(m.category_default_housing, m.phrase_words_housing),
			listed(m.category_default_bills_energy, m.phrase_words_bills_energy),
			listed(m.category_default_health, m.phrase_words_health),
			listed(m.category_default_leisure, m.phrase_words_leisure),
			listed(m.category_default_subscriptions, m.phrase_words_subscriptions),
			listed(m.category_default_shopping, m.phrase_words_shopping),
			listed(m.category_default_travel, m.phrase_words_travel),
			listed(m.category_default_income),
			listed(m.category_default_savings, m.phrase_words_savings),
			listed(m.category_default_investment, m.phrase_words_investment),
			listed(m.category_default_other)
		]
	};
}

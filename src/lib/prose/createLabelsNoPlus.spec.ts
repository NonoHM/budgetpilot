import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Owner 2026-12-04 (#1295): « + New account » on one screen, « Create a user » on another. The verb
// already says create, and a screen reader read the « + » aloud as « plus ». One spelling: no
// leading « + » on a create label. The « + » lives only in the icon-only button at 390.
const CREATE_KEYS = [
	'categories_new',
	'rules_new',
	'budgets_new',
	'net_worth_new',
	'savings_goals_new'
];

describe('create labels carry no leading « + »', () => {
	for (const locale of ['en', 'fr']) {
		it(locale, () => {
			const catalogue = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as Record<
				string,
				string
			>;
			const labels = CREATE_KEYS.map((k) => catalogue[k]);
			expect(labels.every((l) => typeof l === 'string' && l.length > 0)).toBe(true);
			expect(labels.filter((l) => l.startsWith('+'))).toEqual([]);
		});
	}
});

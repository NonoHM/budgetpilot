import { describe, expect, it } from 'vitest';
import { recentSearchCookie, recentSearches, withRecentSearch } from './recentSearch';

describe('what the search last opened', () => {
	it('keeps the latest first, once each, three at most', () => {
		let raw = '';
		for (const key of ['page_reports', 'category_c1', 'page_reports', 'tag_t1', 'account_a1'])
			raw = withRecentSearch(raw, key).join('.');
		expect(recentSearches(raw)).toEqual(['account_a1', 'tag_t1', 'page_reports']);
	});

	it('drops what is not a key', () => {
		expect(recentSearches('page_reports.<b>.name_Loyer.category_.tag_a b')).toEqual([
			'page_reports'
		]);
		expect(recentSearches(null)).toEqual([]);
		expect(withRecentSearch('page_reports', 'transaction_x1')).toEqual(['page_reports']);
	});

	it('reads back what it writes', () => {
		const cookie = recentSearchCookie(['page_reports', 'tag_t1'], true);
		expect(recentSearches(/^bp-recent=([^;]*);/.exec(cookie)![1])).toEqual([
			'page_reports',
			'tag_t1'
		]);
		expect(cookie).toMatch(/; samesite=lax; secure$/);
	});
});

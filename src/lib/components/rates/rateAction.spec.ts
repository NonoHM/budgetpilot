import { describe, expect, it } from 'vitest';
import { rateAction } from './rateAction';

describe('rateAction', () => {
	it('keeps the filter and the page', () => {
		expect(rateAction({ search: '' }, 'removeRate')).toBe('?/removeRate');
		expect(rateAction({ search: '?currency=GBP&page=2' }, 'removeRate')).toBe(
			'?currency=GBP&page=2&/removeRate'
		);
	});

	// SvelteKit runs the first action the address names: « Remove » would have saved a rate.
	it('drops the action a save without JavaScript left in the address', () => {
		expect(rateAction({ search: '?/setRate' }, 'removeRate')).toBe('?/removeRate');
		expect(rateAction({ search: '?page=2&/removeRate' }, 'restoreRate')).toBe(
			'?page=2&/restoreRate'
		);
	});
});

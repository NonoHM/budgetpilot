import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ page: { data: {} as Record<string, unknown> } }));
vi.mock('$app/state', () => state);

import { baseDenomination } from './baseDenomination';

/**
 * #1451: every total on every screen is formatted in the member's base, read from the root layout's
 * data. A screen rendered without it (an error page, a component in isolation) formats in the
 * application default, as every screen did before the base existed.
 */
describe('baseDenomination', () => {
	it('reads the base the root layout loaded', () => {
		state.page.data = { baseDenomination: { currency: 'JPY', exponent: 0 } };
		expect(baseDenomination()).toEqual({ currency: 'JPY', exponent: 0 });
	});

	it('falls back to the default when no layout data carries it', () => {
		state.page.data = {};
		expect(baseDenomination()).toEqual({ currency: 'EUR', exponent: 2 });
	});
});

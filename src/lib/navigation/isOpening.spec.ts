import { expect, it, vi } from 'vitest';
import { isOpening } from './isOpening';

const state = vi.hoisted(() => ({
	page: { url: new URL('http://localhost/transactions?month=2026-01') },
	navigating: { to: null as { url: URL } | null }
}));
vi.mock('$app/state', () => state);

it.each([
	['another month of the same page', '/transactions?month=2026-02', true],
	['the address already shown', '/transactions?month=2026-01', false],
	['another page', '/budgets', false],
	['nothing', null, false]
])('%s: %s', (_, to, expected) => {
	state.navigating.to = to === null ? null : { url: new URL(to, 'http://localhost') };
	expect(isOpening('/transactions')).toBe(expected);
});

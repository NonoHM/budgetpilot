import { describe, expect, it } from 'vitest';
import { amountsCookie, areAmountsHidden } from './amountsHidden';

describe('the cookie that hides the amounts (#1826)', () => {
	it('hides for the listed value alone', () => {
		expect(areAmountsHidden('hidden')).toBe(true);
		for (const raw of ['shown', 'HIDDEN', '1', '', undefined]) {
			expect(areAmountsHidden(raw)).toBe(false);
		}
	});

	it('writes a value that reads back, for a year, and only over https when the page is', () => {
		expect(amountsCookie(true, true)).toBe(
			'bp-amounts=hidden; path=/; max-age=31536000; samesite=lax; secure'
		);
		expect(amountsCookie(false, false)).toBe(
			'bp-amounts=shown; path=/; max-age=31536000; samesite=lax'
		);
	});
});

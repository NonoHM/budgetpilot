import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ImpliedRate from './ImpliedRate.svelte';

// #1455, pass 1455-code A F1 / B F1: a currency worth far less than a euro implies a rate far
// below 1, which a fixed count of decimals rounds to a false figure.
describe('ImpliedRate.svelte', () => {
	it('keeps the significant digits of a rate far below 1', async () => {
		await render(ImpliedRate, {
			sent: { amountCents: 1_000_000, currency: 'VND', exponent: 0 },
			received: { amountCents: 3_800, currency: 'EUR', exponent: 2 }
		});
		const text = page.getByTestId('transfer-pair-rate').element().textContent ?? '';
		expect(text.replace(/\s/g, '')).toMatch(/1VND=0[.,]000038EUR/);
	});

	it('draws nothing for one currency', async () => {
		await render(ImpliedRate, {
			sent: { amountCents: 100, currency: 'EUR', exponent: 2 },
			received: { amountCents: 100, currency: 'EUR', exponent: 2 }
		});
		await expect.element(page.getByTestId('transfer-pair-rate')).not.toBeInTheDocument();
	});

	// Pass 1455-fix-1 F2: four significant digits zeroed the units of a rate above 10 000.
	it('keeps every unit of a rate far above 1', async () => {
		await render(ImpliedRate, {
			sent: { amountCents: 10_000, currency: 'EUR', exponent: 2 },
			received: { amountCents: 2_654_321, currency: 'VND', exponent: 0 }
		});
		const text = page.getByTestId('transfer-pair-rate').element().textContent ?? '';
		expect(text.replace(/[\s\u202f,.]/g, '')).toContain('2654321');
	});
});

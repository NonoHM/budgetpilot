import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CurrencyPicker from './CurrencyPicker.svelte';
import { CURRENCY_CODES } from '$lib/domain/currencies';
import { currencyOptions } from './currencyOptions';

describe('CurrencyPicker (#1451)', () => {
	it('offers every ISO 4217 code the server accepts, code first, then its name', () => {
		const options = currencyOptions('en');
		expect(options.map((o) => o.value)).toEqual([...CURRENCY_CODES]);
		expect(options.find((o) => o.value === 'JPY')?.label).toBe('JPY · Japanese Yen');
	});

	// #1738: in a narrow field, the choice was left scrolled to its end, its code out of sight.
	it('shows the code first once a currency is chosen, in a field shorter than its name', async () => {
		await render(CurrencyPicker, { value: 'EUR', ariaLabel: 'Currency' });
		const input = page.getByRole('combobox', { name: 'Currency' });
		(input.element() as HTMLInputElement).style.width = '80px';
		await input.click();
		await userEvent.keyboard('CHF');
		await expect.element(page.getByRole('option')).toMatchTextContent(/CHF/);
		await userEvent.keyboard('{Enter}');
		await expect.element(input).toHaveValue(expect.stringMatching(/^CHF · /));
		const field = input.element() as HTMLInputElement;
		expect(field.scrollWidth).toBeGreaterThan(field.clientWidth);
		await expect.poll(() => field.selectionEnd).toBe(0);
		expect(field.scrollLeft).toBe(0);
	});

	it('posts the chosen code under its name', async () => {
		await render(CurrencyPicker, { name: 'currency', value: 'GBP', ariaLabel: 'Currency' });
		const hidden = document.querySelector<HTMLInputElement>('input[name="currency"]');
		expect(hidden?.value).toBe('GBP');
	});
});

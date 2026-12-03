import { describe, expect, it } from 'vitest';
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

	it('posts the chosen code under its name', async () => {
		await render(CurrencyPicker, { name: 'currency', value: 'GBP', ariaLabel: 'Currency' });
		const hidden = document.querySelector<HTMLInputElement>('input[name="currency"]');
		expect(hidden?.value).toBe('GBP');
	});
});

import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', () => ({ page: { data: {} } }));

import '../../../routes/layout.css';
import { amountsHidden, toggleAmounts } from '$lib/money/amountsHidden.svelte';
import MoneyInput from './MoneyInput.svelte';

const CLEAR = 'rgba(0, 0, 0, 0)';

/** #1826 */
describe('an amount field while the amounts are hidden', () => {
	beforeEach(() => {
		if (!amountsHidden()) toggleAmounts();
	});
	afterEach(() => {
		if (amountsHidden()) toggleAmounts();
		document.cookie = 'bp-amounts=; path=/; max-age=0';
	});

	async function field(value: string) {
		render(MoneyInput, { name: 'amount', label: 'Amount', value });
		return (await page.getByLabelText('Amount').element()) as HTMLInputElement;
	}

	it('draws four dots whatever the amount, over a text nobody sees', async () => {
		const input = await field('48 250,00');
		const style = getComputedStyle(input);
		expect(style.backgroundImage.match(/radial-gradient/g)).toHaveLength(4);
		expect(style.color).toBe(CLEAR);
		expect(input.value).toBe('48 250,00');
	});

	it('shows the amount again in the field one goes into', async () => {
		const input = await field('4,50');
		input.focus();
		const style = getComputedStyle(input);
		expect([style.color === CLEAR, style.backgroundImage]).toEqual([false, 'none']);
		expect(style.getPropertyValue('-webkit-text-security')).toBe('none');
	});

	it('keeps the example of an empty field', async () => {
		expect(getComputedStyle(await field('')).backgroundImage).toBe('none');
	});
});

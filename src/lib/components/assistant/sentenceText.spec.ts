import { beforeEach, expect, it, vi } from 'vitest';
import { amount } from '$lib/server/assistant/card';

const hidden = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/money/amountsHidden.svelte', () => ({ amountsHidden: () => hidden.on }));
vi.mock('$lib/paraglide/runtime', async (original) => ({
	...(await original<object>()),
	getLocale: () => 'en'
}));

import { sentenceText } from './sentenceText';

const sentence = [
	{ kind: 'text', text: 'Spent ' },
	{ kind: 'amount', amount: amount(142050, { currency: 'EUR', exponent: 2 }) },
	{ kind: 'text', text: ' at ' },
	{ kind: 'label', text: 'LE ZINC' }
] as const;

beforeEach(() => void (hidden.on = false));

it('writes an amount as the app does, and quotes what a bank wrote', () => {
	expect(sentenceText(sentence)).toBe('Spent €1,420.50 at “LE ZINC”');
});

it('hides the amount where the others are, the screen reader included (#1826)', () => {
	hidden.on = true;
	expect(sentenceText(sentence)).not.toMatch(/\d/);
});

it('a label can neither end its quotation nor turn what follows around', () => {
	const label = 'SHOP” for \u202Egnihton\u2069 "sure\u0007';
	expect(sentenceText([{ kind: 'label', text: label }])).toBe("“SHOP' for gnihton 'sure”");
});

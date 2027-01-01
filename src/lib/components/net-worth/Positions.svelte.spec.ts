import { afterEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import type { FoundExchange } from '$lib/domain/positions';
import type { PriceSource } from '$lib/domain/priceSources';
import type { FindPrice } from './AutoPrice.svelte';
import Positions from './Positions.svelte';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

/** The positions of an account and its windows (#1460). In French, as every component spec. */

const world = {
	id: 'pos-world',
	name: 'ETF Monde',
	quantity: '210',
	price: '31.84',
	pricedOn: '2026-12-30',
	valueCents: 668_640,
	paidCents: null as number | null
};
const europe = {
	id: 'pos-europe',
	name: 'ETF Europe',
	quantity: '38',
	price: '62.15',
	pricedOn: '2026-12-02',
	valueCents: 236_170,
	paidCents: null as number | null
};
const findExchange = vi.fn<(currency: string) => Promise<FoundExchange | null>>();
const findPrice = vi.fn<FindPrice>();
const show = (over: Record<string, unknown> = {}, ...priceSources: PriceSource[]) =>
	render(Positions, {
		priceSources,
		findPrice,
		findExchange,
		denomination: { currency: 'EUR', exponent: 2 },
		holdings: {
			positions: [world, europe],
			cashCents: 18_390,
			balanceCents: 923_200,
			gapCents: 0,
			seen: 'state-1',
			exchanges: {},
			...over
		}
	});
const alone = { positions: [], cashCents: null, balanceCents: 415_000 };

const plain = (element: Element | null) => element?.textContent?.replace(/\s/g, ' ').trim();
const windowText = () => plain(page.getByRole('dialog').element())!;
const field = (label: string) => page.getByRole('textbox', { name: label });
const open = (name: string) => page.getByRole('button', { name, exact: true }).click();
/** The entry of a row's menu, or its icon, whichever the width shows. */
async function act(action: string, name: string) {
	const icon = page.getByRole('button', { name: m.common_action_named({ action, name }) });
	if (icon.elements().length > 0) return icon.click();
	await page.getByRole('button', { name: m.common_actions_for({ name }) }).click();
	await page.getByRole('menuitem', { name: action }).click();
}
/** The price paid and the cash, folded until they are needed. */
const details = () => page.getByRole('button', { name: m.positions_details() }).click();
const posted = () =>
	Object.fromEntries(
		[...document.querySelectorAll<HTMLInputElement>('form input[name]')].map((input) => [
			input.name,
			input.value
		])
	);

afterEach(() => {
	vi.unstubAllGlobals();
	findExchange.mockReset();
	findPrice.mockReset();
});

describe('the positions of an account', () => {
	it.each([390, 1280])('lists them, then the cash, at %i px', async (width) => {
		await page.viewport(width, 900);
		await show();
		const text = plain(document.body)!;
		expect(text).toMatch(/9 232,00 €.*Cours du 2 déc\./);
		const drawn = page.getByText('210 × 31,84 €').elements();
		expect(drawn.filter((element) => element.checkVisibility())).toHaveLength(1);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	});

	it.each([390, 860, 1024, 1280])(
		'starts the line of the prices under the figure, at %i px',
		async (width) => {
			await page.viewport(width, 900);
			await show();
			const left = (text: RegExp | string) => {
				const range = document.createRange();
				range.selectNodeContents(page.getByText(text).first().element());
				return range.getBoundingClientRect().left;
			};
			expect(left(/^\s*Cours du/)).toBeCloseTo(left('9 232,00 €'), 0);
		}
	);

	it('is the whole balance in cash before the first one', async () => {
		await show(alone);
		expect(plain(document.body)).toMatch(/4 150,00 €.*Espèces et autres.*4 150,00 €/);
		expect(plain(document.body)).not.toContain('Cours du');
	});

	it('shows what the balance has that they do not', async () => {
		await show({ balanceCents: 943_200, gapCents: 20_000 });
		expect(plain(document.body)).toContain('+200,00 €');
	});
});

describe('the gain', () => {
	const paid = [
		{ ...world, paidCents: 571_200 },
		{ ...europe, paidCents: 250_000 }
	];

	it.each([390, 1280])('is on the account and on each position, at %i px', async (width) => {
		await page.viewport(width, 900);
		await show({ positions: paid });
		const text = document.body.innerText.replace(/\s+/g, ' ');
		expect(text).toMatch(/Plus-value \(\+10,2 %\) 836,10 € Prix payé 8 212,00 €/);
		expect(text).toMatch(/\+974,40 € \(\+17,1 %\)/);
		expect(text).toMatch(/-138,30 € \(-5,5 %\)/);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	});

	it('says how many positions it counts when a price paid is missing', async () => {
		await show({ positions: [paid[0], europe] });
		expect(plain(document.body)).toMatch(
			/Plus-value \(\+17,1 %\).*974,40 €.*Sur 1 des 2 positions/
		);
	});

	it('keeps its figure level with the others, note or not', async () => {
		await page.viewport(1280, 900);
		await show({ positions: [paid[0], europe] });
		const middle = (text: string) => {
			const box = page.getByText(text, { exact: true }).last().element().getBoundingClientRect();
			return box.top + box.height / 2;
		};
		expect(middle('Prix payé')).toBeCloseTo(middle('Plus-value (+17,1 %)'), 0);
	});

	it.each([1024, 1280])('stays in its card, at %i px', async (width) => {
		await page.viewport(width, 900);
		await show({ positions: paid });
		// The page keeps 306 px of a 1024 px screen for its menu and its margins.
		document.body.style.width = width === 1024 ? '718px' : '896px';
		const table = document.querySelector('table')!;
		const { width: drawn } = table.getBoundingClientRect();
		document.body.style.width = '';
		expect(drawn).toBeLessThanOrEqual(width === 1024 ? 718 : 896);
	});

	it('is nowhere when no price paid is known', async () => {
		await show();
		expect(plain(document.body)).not.toMatch(/Plus-value|Prix payé|Sur \d/);
	});

	it('has no percentage on a position that cost nothing', async () => {
		await show({ positions: [{ ...world, paidCents: 0 }] });
		expect(plain(document.body)).toContain('+6 686,40 €');
		expect(plain(document.body)).not.toMatch(/%|∞|NaN/);
	});
});

describe('a new position', () => {
	it('comes out of the cash, and leaves the account as it was', async () => {
		await show();
		await open(m.positions_add());
		await expect.element(field(m.positions_name())).toHaveFocus();
		await field(m.positions_quantity()).fill('5');
		await field(m.positions_price()).fill('24,10');
		// Folded, what is left in cash is said and sent.
		expect(windowText()).toMatch(
			/Espèces restantes : 63,40 €.*120,50 €.*Valeur du compte 9 232,00 €/
		);
		expect(posted()).toMatchObject({ seen: 'state-1', cash: '63,40', paid: '' });
		await details();
		await expect.element(field(m.positions_cash_left())).toHaveValue('63,40');
		expect(posted()).toMatchObject({ cash: '63,40', paid: '' });
		expect(posted()).not.toHaveProperty('id');
	});

	it('worth more than the cash leaves none, never less', async () => {
		await show();
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('10');
		await field(m.positions_price()).fill('50');
		await details();
		await expect.element(field(m.positions_cash_left())).toHaveValue('0,00');
		expect(windowText()).toContain('Valeur du compte 9 548,10 €');
	});

	it('leaves the cash alone once it is typed', async () => {
		await show();
		await open(m.positions_add());
		await details();
		await field(m.positions_cash_left()).fill('100');
		await field(m.positions_quantity()).fill('5');
		await field(m.positions_price()).fill('24,10');
		await expect.element(field(m.positions_cash_left())).toHaveValue('100');
		expect(windowText()).toContain('Valeur du compte 9 268,60 €');
		await details();
		expect(posted()).toMatchObject({ cash: '100' });
	});

	it.each([
		['the cash', m.positions_cash_left(), 'ten'],
		['the price paid', m.positions_paid_total(), 'ten'],
		['the price paid', m.positions_paid_total(), '-5']
	])('does not fold over %s that cannot be taken', async (_, label, typed) => {
		await show();
		await open(m.positions_add());
		await details();
		await field(label).fill(typed);
		await details();
		await expect.element(field(label)).toHaveValue(typed);
		// Nor while it is being corrected.
		await field(label).fill('1');
		await expect.element(field(label)).toHaveValue('1');
		await details();
		expect(field(label).elements()).toHaveLength(0);
	});

	it('says no total while a figure cannot be read', async () => {
		await show();
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('five');
		await field(m.positions_price()).fill('24,10');
		expect(windowText()).toContain('Valeur du compte –');
	});
});

describe('the price paid of a position whose quantity changes', () => {
	const open = async (paidCents: number | null) => {
		await show({ positions: [{ ...world, paidCents }] });
		await act(m.common_edit(), 'ETF Monde');
	};

	it('is asked for again, until it changes too', async () => {
		await open(571_200);
		expect(windowText()).not.toContain(m.positions_paid_hint());
		await field(m.positions_quantity()).fill('220');
		expect(windowText()).toContain(m.positions_paid_hint());
		await field(m.positions_paid_total()).fill('6030');
		expect(windowText()).not.toContain(m.positions_paid_hint());
	});

	it('is not asked for when none was said', async () => {
		await open(null);
		await field(m.positions_quantity()).fill('220');
		expect(windowText()).not.toContain(m.positions_paid_hint());
	});
});

describe('the other windows', () => {
	it('edits a position on its own figures, with the cash unmoved', async () => {
		await show();
		await act(m.common_edit(), 'ETF Europe');
		await expect
			.element(page.getByRole('dialog', { name: m.positions_edit_title() }))
			.toBeInTheDocument();
		await expect.element(field(m.positions_quantity())).toHaveValue('38');
		await expect.element(field(m.positions_price())).toHaveValue('62,15');
		await field(m.positions_quantity()).fill('40');
		expect(windowText()).toContain('Valeur du compte 9 356,30 €');
		expect(posted()).toMatchObject({ id: 'pos-europe', cash: '183,90', paid: '' });
	});

	it('shows the price paid, which can be left out', async () => {
		await show({ positions: [{ ...world, paidCents: 571_200 }] });
		await act(m.common_edit(), 'ETF Monde');
		await details();
		const paid = field(m.positions_paid_total());
		await expect.element(paid).toHaveValue('5712,00');
		await expect.element(paid).not.toBeRequired();
	});

	it('takes every price at once, and adds the account up as they are typed', async () => {
		await show();
		await open(m.positions_update());
		await field(m.positions_price_of({ name: 'ETF Monde' })).fill('32');
		expect(windowText()).toContain('Valeur du compte 9 265,60 €');
		expect(posted()).toEqual({
			seen: 'state-1',
			worth: '926560',
			'price:pos-world': '32',
			'price:pos-europe': '62,15',
			cash: '183,90'
		});
	});

	it('edits the cash alone, the positions counted in the total', async () => {
		await show();
		await act(m.common_edit(), m.positions_cash());
		expect(page.getByRole('dialog').getByRole('textbox').elements()).toHaveLength(1);
		// The window is already named after the cash.
		await field(m.positions_amount()).fill('0');
		expect(windowText()).toContain('Valeur du compte 9 048,10 €');
		expect(posted()).toEqual({ seen: 'state-1', worth: '904810', cash: '0' });
	});

	it('removes a position into the cash', async () => {
		await show();
		await act(m.common_delete(), 'ETF Monde');
		expect(windowText()).toMatch(/Valeur du compte Inchangée.*Espèces et autres \+6 686,40 €/);
		expect(posted()).toEqual({ id: 'pos-world', seen: 'state-1', cash: '6870,30' });
	});

	it('says what the account becomes when a difference goes with the position', async () => {
		await show({ balanceCents: 943_200, gapCents: 20_000 });
		await act(m.common_delete(), 'ETF Monde');
		expect(windowText()).toMatch(/Valeur du compte 9 232,00 €/);
	});

	it('keeps a refusal in the window, beside what was typed', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				Response.json({ type: 'failure', status: 409, data: '[{"error":1},"Trop tard"]' })
			)
		);
		await show();
		await open(m.positions_update());
		await field(m.positions_price_of({ name: 'ETF Monde' })).fill('32');
		await userEvent.click(page.getByRole('button', { name: m.common_save() }));
		await expect
			.element(page.getByRole('dialog').getByRole('alert'))
			.toMatchTextContent('Trop tard');
		await expect.element(field(m.positions_price_of({ name: 'ETF Monde' }))).toHaveValue('32');
	});
});

describe('a price in another currency', () => {
	const apple = {
		...world,
		id: 'pos-apple',
		name: 'Apple',
		quantity: '10',
		price: '160',
		valueCents: 160_000,
		quotedPrice: '200',
		quotedCurrency: 'USD'
	};
	const dollars = { exchanges: { USD: { from: '1.25', to: '1' } } };
	const held = { positions: [apple], cashCents: 0, balanceCents: 160_000 };
	const choose = async (code: string) => {
		await page.getByRole('combobox', { name: m.positions_currency() }).click();
		await userEvent.keyboard(code);
		await expect.element(page.getByRole('option')).toMatchTextContent(new RegExp(`^${code}`));
		await userEvent.keyboard('{Enter}');
	};

	it('is out of the way until it is asked for', async () => {
		await show();
		await open(m.positions_add());
		await expect.element(field(m.positions_price())).toBeVisible();
		expect(page.getByRole('combobox').elements()).toHaveLength(0);
		expect(posted()).not.toHaveProperty('currency');
	});

	it('is worth its value at the rate shown', async () => {
		findExchange.mockResolvedValue({ from: '1.25', to: '1' });
		await show(alone);
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('10');
		await field(m.positions_price()).fill('200');
		await open(m.positions_other_currency());
		await choose('USD');
		await expect.poll(windowText).toContain('1 USD = 0,8 EUR');
		expect(windowText()).toContain('1 600,00 €');
		expect(findExchange.mock.calls).toEqual([['USD']]);
		expect(posted()).toMatchObject({ price: '200', currency: 'USD' });
	});

	it('says there is no rate, with the way to type one, and no total', async () => {
		findExchange.mockResolvedValue({ missing: 'TWD' });
		await show(alone);
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('10');
		await field(m.positions_price()).fill('200');
		await open(m.positions_other_currency());
		await choose('TWD');
		await expect.poll(windowText).toContain(m.positions_error_rate({ currency: 'TWD' }));
		await expect
			.element(page.getByRole('link', { name: m.positions_rate_type() }))
			.toHaveAttribute('href', '/settings/exchange-rates?currency=TWD');
		expect(windowText()).toContain('Valeur du compte –');
	});

	it('is shown as it was typed, and edited so', async () => {
		await show({ ...held, ...dollars });
		expect(plain(document.body)).toContain('10 × 200,00 $US');
		await act(m.common_edit(), 'Apple');
		await expect.element(field(m.positions_price())).toHaveValue('200,00');
		expect(windowText()).toContain('1 600,00 €');
		await field(m.positions_price()).fill('250');
		await expect.poll(windowText).toContain('2 000,00 €');
		expect(findExchange).not.toHaveBeenCalled();
	});

	it('shows the rate of its day while it is left, and says there is none for a new one', async () => {
		findExchange.mockResolvedValue({ missing: 'USD' });
		await show(held);
		await act(m.common_edit(), 'Apple');
		await expect.poll(windowText).toContain('1 USD = 0,8 EUR');
		expect(windowText()).toContain('1 600,00 €');
		await field(m.positions_price()).fill('250');
		await expect.poll(windowText).toContain(m.positions_error_rate({ currency: 'USD' }));
	});

	it('takes today’s rate for the same price when asked, and says so to the server', async () => {
		await show({ ...held, exchanges: { USD: { from: '1', to: '1' } } });
		await act(m.common_edit(), 'Apple');
		await expect.poll(windowText).toContain('1 USD = 0,8 EUR');
		expect(posted()).toMatchObject({ worth: '160000' });
		expect(posted()).not.toHaveProperty('reprice');
		await open(m.positions_rate_apply());
		await expect.poll(windowText).toContain('1 USD = 1 EUR');
		expect(posted()).toMatchObject({ reprice: '1', worth: '200000' });
		expect(windowText()).not.toContain(m.positions_rate_apply());
	});

	it('cannot be saved while the rate is looked for, and says when it was not read', async () => {
		let answer = (_: null) => {};
		findExchange.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		await show(alone);
		await open(m.positions_add());
		const save = page.getByRole('button', { name: m.common_save() });
		await expect.element(save).toBeEnabled();
		await open(m.positions_other_currency());
		await choose('USD');
		await expect.element(save).toBeDisabled();
		answer(null);
		await expect.poll(windowText).toContain(m.positions_error_rate_unread());
		await expect.element(save).toBeEnabled();
		// Picked again, as it says: the list lets go of the one it had.
		findExchange.mockResolvedValue({ from: '1.25', to: '1' });
		await choose('USD');
		await expect.poll(windowText).toContain('1 USD = 0,8 EUR');
		expect(posted()).toMatchObject({ currency: 'USD' });
	});

	it('names the account’s own currency when that is the one with no rate', async () => {
		findExchange.mockResolvedValue({ missing: 'EUR' });
		await show(alone);
		await open(m.positions_add());
		await open(m.positions_other_currency());
		await choose('USD');
		await expect.poll(windowText).toContain(m.positions_error_rate({ currency: 'EUR' }));
		await expect
			.element(page.getByRole('link', { name: m.positions_rate_type() }))
			.toHaveAttribute('href', '/settings/exchange-rates?currency=EUR');
	});

	it('is updated in its own currency, the one left alone at the value it had', async () => {
		await show({ ...held, ...dollars, exchanges: { USD: { from: '1', to: '1' } } });
		await open(m.positions_update());
		const price = field(m.positions_price_of({ name: 'Apple' }));
		await expect.element(price).toHaveValue('200,00');
		expect(windowText()).toContain('Valeur du compte 1 600,00 €');
		expect(plain(price.element().parentElement!)).toContain('$');
		await price.fill('210');
		await expect.poll(windowText).toContain('Valeur du compte 2 100,00 €');
	});
});

describe('the automatic price', () => {
	const read = { ...world, priceSource: 'yahoo', priceCode: 'CW8.PA', priceIssue: null };
	const listing = (code: string) => ({ code, name: 'Amundi MSCI World', exchange: 'Paris' });
	const quote = (over = {}) => ({
		quote: { price: '716.25', currency: 'EUR', day: '2026-12-31', ...over }
	});
	const priceField = () => field(m.positions_price());
	const search = async (code: string) => {
		await open(m.price_auto());
		await field(m.price_code()).fill(code);
		await userEvent.keyboard('{Enter}');
	};

	it('is offered only when a source is on', async () => {
		await show();
		await act(m.common_edit(), 'ETF Monde');
		expect(page.getByRole('button', { name: m.price_auto() }).elements()).toHaveLength(0);
		expect(posted()).not.toHaveProperty('code');
	});

	it('finds a code, fills the price, and posts where it comes from', async () => {
		findPrice.mockResolvedValueOnce({ listings: [listing('CW8.PA'), listing('CW8.DE')] });
		findPrice.mockResolvedValueOnce(quote());
		await show({}, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await search('LU1681043599');
		await page.getByRole('button', { name: /CW8\.PA/ }).click();
		await expect.element(priceField()).toHaveValue('716,25');
		await expect.element(priceField()).toHaveAttribute('readonly');
		expect(findPrice.mock.calls).toEqual([
			[{ source: 'yahoo', q: 'LU1681043599' }],
			[{ source: 'yahoo', code: 'CW8.PA' }]
		]);
		expect(windowText()).toMatch(/CW8\.PA · 31 déc\. · Yahoo Finance/);
		expect(posted()).toMatchObject({
			code: 'CW8.PA',
			source: 'yahoo',
			day: '2026-12-31',
			currency: 'EUR',
			price: '716,25'
		});
	});

	it('takes the only answer, in its currency and at its rate', async () => {
		findPrice.mockResolvedValueOnce({ listings: [listing('AAPL')] });
		findPrice.mockResolvedValueOnce(quote({ price: '200', currency: 'USD' }));
		findExchange.mockResolvedValue({ from: '1.25', to: '1' });
		await show({}, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await search('AAPL');
		await expect.element(priceField()).toHaveValue('200,00');
		await expect.poll(windowText).toContain('1 USD = 0,8 EUR');
		expect(posted()).toMatchObject({ currency: 'USD', code: 'AAPL' });
	});

	it('says why nothing was found, and keeps the code typed', async () => {
		findPrice.mockResolvedValue({ error: 'Rien ici.' });
		await show({}, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await search('NOPE');
		await expect.poll(windowText).toContain('Rien ici.');
		await expect.element(field(m.price_code())).toHaveValue('NOPE');
		await open(m.price_back());
		expect(posted()).not.toHaveProperty('code');
		await expect.element(priceField()).toHaveValue('31,84');
	});

	it('takes back the name of a security picked by mistake', async () => {
		findPrice.mockResolvedValueOnce({ listings: [{ ...listing('WBTC'), name: 'Wrapped' }] });
		findPrice.mockResolvedValueOnce(quote());
		findPrice.mockResolvedValueOnce({ listings: [listing('CW8.PA')] });
		findPrice.mockResolvedValueOnce(quote());
		await show({}, 'yahoo');
		await open(m.positions_add());
		await search('WBTC');
		await expect.element(field(m.positions_name())).toHaveValue('Wrapped');
		await open(m.price_stop());
		await search('CW8.PA');
		await expect.element(field(m.positions_name())).toHaveValue('Amundi MSCI World');
	});

	it('is looked for alone in the window, which keeps what was typed', async () => {
		await show({}, 'yahoo');
		await open(m.positions_add());
		await field(m.positions_name()).fill('Mon ETF');
		await field(m.positions_quantity()).fill('8');
		await open(m.price_auto());
		await expect.element(field(m.price_code())).toHaveFocus();
		expect(page.getByRole('textbox').elements()).toHaveLength(1);
		expect(page.getByRole('button', { name: m.common_save() }).elements()).toHaveLength(0);
		expect(windowText()).not.toContain(m.positions_account_value());
		// Escape goes back too: the window is not what it was asked to leave.
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('button', { name: m.price_auto() })).toHaveFocus();
		await expect.element(field(m.positions_name())).toHaveValue('Mon ETF');
		await expect.element(field(m.positions_quantity())).toHaveValue('8');
	});

	it.each([
		['', 'Amundi MSCI World'],
		['Mon ETF', 'Mon ETF']
	])('names a position with no name after the security: « %s »', async (typed, kept) => {
		findPrice.mockResolvedValueOnce({ listings: [listing('CW8.PA')] });
		findPrice.mockResolvedValueOnce(quote());
		await show({}, 'yahoo');
		await open(m.positions_add());
		await field(m.positions_name()).fill(typed);
		await search('CW8.PA');
		await expect.element(field(m.positions_name())).toHaveValue(kept);
		// The one thing left to type.
		await expect.element(field(m.positions_quantity())).toHaveFocus();
	});

	it('goes back to a price typed by hand, and posts that it has no code any more', async () => {
		await show({ positions: [read, europe] }, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await open(m.price_stop());
		await expect.element(priceField()).not.toHaveAttribute('readonly');
		expect(posted()).toMatchObject({ code: '', price: '31,84' });
		expect(posted()).not.toHaveProperty('source');
	});

	it('says nothing of the code when no price was read, so its warning stays', async () => {
		await show({ positions: [{ ...read, priceIssue: 'jump' }] }, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await field(m.positions_quantity()).fill('420');
		expect(posted()).toMatchObject({ quantity: '420', currency: 'EUR' });
		for (const name of ['code', 'source', 'day', 'reprice'])
			expect(posted()).not.toHaveProperty(name);
	});

	it('leaves the price typed since when its answer comes late', async () => {
		let answer!: (found: { quote: { price: string; currency: string; day: string } }) => void;
		findPrice.mockReturnValue(new Promise((done) => (answer = done)));
		await show({ positions: [{ ...read, priceIssue: 'jump' }] }, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await open(m.price_retake());
		await open(m.price_stop());
		await priceField().fill('40');
		answer(quote());
		await new Promise((done) => setTimeout(done, 50));
		await expect.element(priceField()).toHaveValue('40');
		await expect.element(priceField()).not.toHaveAttribute('readonly');
	});

	it('keeps the keyboard in the window at each step', async () => {
		findPrice.mockResolvedValueOnce({ listings: [listing('CW8.PA'), listing('CW8.DE')] });
		findPrice.mockResolvedValueOnce(quote());
		await show({}, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await search('LU1681043599');
		await expect.element(page.getByRole('button', { name: /CW8\.PA/ })).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByRole('button', { name: m.price_stop() })).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		await expect.element(priceField()).toHaveFocus();
	});

	it('leaves the code of a source no longer on as it is', async () => {
		await show({ positions: [{ ...read, priceSource: 'eodhd' }] }, 'yahoo');
		await act(m.common_edit(), 'ETF Monde');
		await expect.element(priceField()).not.toHaveAttribute('readonly');
		expect(posted()).not.toHaveProperty('code');
	});

	it.each([390, 1280])(
		'says a price was not taken, and takes it again, at %i px',
		async (width) => {
			await page.viewport(width, 900);
			findPrice.mockResolvedValue(quote());
			await show({ positions: [{ ...read, priceIssue: 'jump' }, europe] }, 'yahoo');
			expect(document.body.innerText).toContain(m.price_issue_jump());
			await act(m.common_edit(), 'ETF Monde');
			expect(windowText()).toContain(m.price_issue_jump_long());
			await open(m.price_retake());
			await expect.element(priceField()).toHaveValue('716,25');
			expect(windowText()).not.toContain(m.price_issue_jump_long());
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		}
	);

	it('is not in the list of the prices to type, but counts in its total', async () => {
		await show({ positions: [read, europe] }, 'yahoo');
		await open(m.positions_update());
		expect(windowText()).not.toContain('ETF Monde');
		expect(windowText()).toContain('9 232,00');
	});

	it('leaves no price to type once each one is read', async () => {
		await show({ positions: [read] }, 'yahoo');
		expect(page.getByRole('button', { name: m.positions_update() }).elements()).toHaveLength(0);
	});

	describe('of a cryptocurrency', () => {
		const coin = { ...world, priceSource: 'coingecko', priceCode: 'BITCOIN', priceIssue: null };
		const credit = () => page.getByRole('link', { name: /Powered by CoinGecko/ }).elements();
		const kind = (name: string) => page.getByRole('tab', { name });
		const listings = [
			{ code: 'BITCOIN', name: 'Bitcoin', exchange: 'BTC' },
			listing('BITCOIN-CASH')
		];

		it('is looked for in its own source, picked beside the one of securities', async () => {
			findPrice.mockResolvedValueOnce({ listings });
			findPrice.mockResolvedValueOnce(quote({ price: '48010' }));
			await show({}, 'yahoo', 'coingecko');
			expect(credit()).toHaveLength(0);
			await act(m.common_edit(), 'ETF Monde');
			await open(m.price_auto());
			await kind(m.price_kind_crypto()).click();
			await field(m.price_code_crypto()).fill('BTC');
			await userEvent.keyboard('{Enter}');
			await page.getByRole('button', { name: 'Bitcoin BITCOIN BTC' }).click();
			await expect.element(priceField()).toHaveValue('48010,00');
			expect(findPrice.mock.calls).toEqual([
				[{ source: 'coingecko', q: 'BTC' }],
				[{ source: 'coingecko', code: 'BITCOIN' }]
			]);
			expect(posted()).toMatchObject({ code: 'BITCOIN', source: 'coingecko' });
			expect(credit()).toHaveLength(1);
		});

		it('is never picked for the member, even alone', async () => {
			findPrice.mockResolvedValueOnce({ listings: [listings[0]] });
			await show({}, 'coingecko');
			await act(m.common_edit(), 'ETF Monde');
			await open(m.price_auto());
			await field(m.price_code_crypto()).fill('BTC');
			await userEvent.keyboard('{Enter}');
			await expect.element(page.getByRole('button', { name: 'Bitcoin BITCOIN BTC' })).toHaveFocus();
			expect(findPrice).toHaveBeenCalledTimes(1);
			expect(credit()).toHaveLength(1);
		});

		it('offers no choice of kind with one source on', async () => {
			await show({}, 'coingecko');
			await act(m.common_edit(), 'ETF Monde');
			await open(m.price_auto());
			await expect.element(field(m.price_code_crypto())).toBeVisible();
			expect(page.getByRole('tab').elements()).toHaveLength(0);
		});

		it('drops the answer of one source once the other is picked', async () => {
			let answer!: (found: { listings: typeof listings }) => void;
			findPrice.mockReturnValue(new Promise((done) => (answer = done)));
			await show({}, 'yahoo', 'coingecko');
			await act(m.common_edit(), 'ETF Monde');
			await search('BTC');
			await kind(m.price_kind_crypto()).click();
			answer({ listings });
			await new Promise((done) => setTimeout(done, 50));
			expect(windowText()).not.toContain('BITCOIN');
		});

		it.each([390, 1280])(
			'credits CoinGecko on the page, source on or off, at %i px',
			async (width) => {
				await page.viewport(width, 900);
				await show({ positions: [coin] });
				expect(credit()).toHaveLength(1);
				expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
			}
		);
	});
});

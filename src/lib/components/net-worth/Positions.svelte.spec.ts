import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import Positions from './Positions.svelte';

/** The positions of an account and its windows (#1460). In French, as every component spec. */

const world = {
	id: 'pos-world',
	name: 'ETF Monde',
	quantity: '210',
	price: '31.84',
	pricedOn: '2026-12-30',
	valueCents: 668_640
};
const europe = {
	id: 'pos-europe',
	name: 'ETF Europe',
	quantity: '38',
	price: '62.15',
	pricedOn: '2026-12-02',
	valueCents: 236_170
};
const show = (over: Record<string, unknown> = {}) =>
	render(Positions, {
		denomination: { currency: 'EUR', exponent: 2 },
		holdings: {
			positions: [world, europe],
			cashCents: 18_390,
			balanceCents: 923_200,
			gapCents: 0,
			seen: 'state-1',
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
const posted = () =>
	Object.fromEntries(
		[...document.querySelectorAll<HTMLInputElement>('form input[name]')].map((input) => [
			input.name,
			input.value
		])
	);

afterEach(() => vi.unstubAllGlobals());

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

describe('a new position', () => {
	it('comes out of the cash, and leaves the account as it was', async () => {
		await show();
		await open(m.positions_add());
		await expect.element(field(m.positions_name())).toHaveFocus();
		await field(m.positions_quantity()).fill('5');
		await field(m.positions_price()).fill('24,10');
		await expect.element(field(m.positions_cash_left())).toHaveValue('63,40');
		expect(windowText()).toMatch(/120,50 €.*Valeur du compte 9 232,00 €/);
		expect(posted()).toMatchObject({ seen: 'state-1', cash: '63,40' });
		expect(posted()).not.toHaveProperty('id');
	});

	it('worth more than the cash leaves none, never less', async () => {
		await show();
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('10');
		await field(m.positions_price()).fill('50');
		await expect.element(field(m.positions_cash_left())).toHaveValue('0,00');
		expect(windowText()).toContain('Valeur du compte 9 548,10 €');
	});

	it('leaves the cash alone once it is typed', async () => {
		await show();
		await open(m.positions_add());
		await field(m.positions_cash_left()).fill('100');
		await field(m.positions_quantity()).fill('5');
		await field(m.positions_price()).fill('24,10');
		await expect.element(field(m.positions_cash_left())).toHaveValue('100');
		expect(windowText()).toContain('Valeur du compte 9 268,60 €');
	});

	it('says no total while a figure cannot be read', async () => {
		await show();
		await open(m.positions_add());
		await field(m.positions_quantity()).fill('five');
		await field(m.positions_price()).fill('24,10');
		expect(windowText()).toContain('Valeur du compte –');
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
		expect(posted()).toMatchObject({ id: 'pos-europe', cash: '183,90' });
	});

	it('takes every price at once, and adds the account up as they are typed', async () => {
		await show();
		await open(m.positions_update());
		await field(m.positions_price_of({ name: 'ETF Monde' })).fill('32');
		expect(windowText()).toContain('Valeur du compte 9 265,60 €');
		expect(posted()).toEqual({
			seen: 'state-1',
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
		expect(posted()).toEqual({ seen: 'state-1', cash: '0' });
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

import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/settings/exchange-rates') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), afterNavigate: vi.fn() }));
vi.mock('$lib/forms/enhance', () => ({ enhance: () => {} }));

import '../../layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import TypedPage from './typed/+page.svelte';

/** #1910: 2,000 typed rates were all under the form, 109 screens high. */
const rate = (n: number, currency = 'GBP') => ({
	id: `rate${n}`,
	currency,
	date: new Date(Date.UTC(2024, 0, 1) + n * 86_400_000).toISOString().slice(0, 10),
	rate: '0.8534'
});
const rates = (count: number) => Array.from({ length: count }, (_, n) => rate(n));
const removes = () =>
	[...document.querySelectorAll('form[action*="removeRate"] input[name="id"]')]
		.filter((input) => input.parentElement!.offsetParent !== null)
		.map((input) => (input as HTMLInputElement).value);

describe('the typed rates on the rates screen', () => {
	const show = (typed: number, total: number) => {
		at.url = new URL('http://localhost/settings/exchange-rates');
		const inForce = { rate: '0.85', date: '2026-12-01', source: 'member' };
		const data = {
			fetching: false,
			today: '2026-12-04',
			currencies: [
				{ currency: 'GBP', found: inForce, typedId: 'inforce', missing: null, waitingSince: null }
			],
			typed: rates(typed),
			total
		};
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return render(Page, { data: data as any, form: null, params: {} });
	};
	const seeAll = (count: string) =>
		page.getByRole('link', { name: m.rates_typed_see_all({ count }) });

	it('leads to all of them, and says how many', async () => {
		await show(3, 2000);
		await expect.element(seeAll('2 000')).toHaveAttribute('href', '/settings/exchange-rates/typed');
	});

	it('says « 10,000+ » past what is counted', async () => {
		await show(3, 10_001);
		await expect.element(seeAll('10 000+')).toBeVisible();
	});

	// The one in force and the three others are all four there are.
	it('leads nowhere when all of them are on the screen', async () => {
		await show(3, 4);
		await expect.element(page.getByText(m.rates_typed_heading())).toBeVisible();
		expect(document.querySelector('a[href="/settings/exchange-rates/typed"]')).toBeNull();
	});

	it('gives the rate in force its « Remove » too, once', async () => {
		await show(2, 3);
		expect(removes()).toEqual(['inforce', 'rate0', 'rate1']);
	});
});

describe('/settings/exchange-rates/typed', () => {
	beforeEach(() => page.viewport(1280, 800));
	const show = (query: string, data: object, form: object | null = null) => {
		at.url = new URL(`http://localhost/settings/exchange-rates/typed${query}`);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return render(TypedPage, { data: data as any, form: form as any, params: {} });
	};
	const many = { rates: rates(50), paging: pageOf(2000, null), currencies: ['GBP', 'USD'] };

	it.each([
		[320, false],
		[390, false],
		[1280, true]
	])('shows a page of them at %i, in a table: %s', async (width, table) => {
		await page.viewport(width, 844);
		await show('', many);
		await expect
			.element(page.getByText(m.rates_typed_count_other({ count: '2 000' }), { exact: true }))
			.toBeVisible();
		expect(removes()).toHaveLength(50);
		expect(page.getByRole('table').query() !== null).toBe(table);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	});

	it('offers the currencies there are, and no choice for a single one', async () => {
		const shown = await show('', many);
		const filter = page.getByRole('combobox', { name: m.rates_currency_label() });
		await expect.element(filter).toBeVisible();
		await shown.rerender({ data: { ...many, currencies: ['GBP'] } } as never);
		await expect.element(filter).not.toBeInTheDocument();
	});

	it('removes from the page and the filter it is on', async () => {
		await show('?currency=GBP&page=2', { ...many, paging: pageOf(2000, '2') });
		expect(document.querySelector('form')!.getAttribute('action')).toBe(
			'?currency=GBP&page=2&/removeRate'
		);
	});

	it('says that there is none', async () => {
		await show('', { rates: [], paging: pageOf(0, null), currencies: [] });
		await expect.element(page.getByText(m.rates_typed_none())).toBeVisible();
	});

	it('leaves a way out of a filter that finds nothing', async () => {
		await show('?currency=CHF', { rates: [], paging: pageOf(0, null), currencies: ['GBP'] });
		await expect
			.element(page.getByRole('link', { name: m.common_filters_clear() }))
			.toHaveAttribute('href', '/settings/exchange-rates/typed');
	});

	it('says what was removed, and offers it back with the decimals it had', async () => {
		const removed = { currency: 'GBP', date: '2024-02-01', rate: '0.8500' };
		await show('?page=2', { ...many, paging: pageOf(2000, '2') }, { removed });
		const banner = page.getByRole('status').filter({ hasText: '0,8500 GBP' });
		await expect.element(banner).toBeVisible();
		await expect
			.element(banner.getByRole('button', { name: m.transactions_accepted_undo() }))
			.toBeVisible();
		const undo = document.querySelector<HTMLFormElement>('form[action="?page=2&/restoreRate"]')!;
		expect(Object.fromEntries(new FormData(undo))).toEqual(removed);
	});
});

import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/transactions/transfers') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), afterNavigate: vi.fn() }));
vi.mock('$lib/forms/enhance', () => ({ enhance: () => {} }));

import '../../layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';

const pair = (n: number, over = {}) => ({
	outId: `out${n}`,
	inId: `in${n}`,
	fromAccount: `Compte courant ${n}`,
	toAccount: 'Livret A',
	outDate: '2026-03-10',
	inDate: '2026-03-12',
	amountCents: 50_000 + n,
	currency: 'EUR',
	exponent: 2,
	inAmountCents: 50_000 + n,
	inCurrency: 'EUR',
	inExponent: 2,
	outLabel: `VIR EMIS ${n}`,
	inLabel: `VIR RECU ${n}`,
	...over
});
const show = (query: string, pairs: object[], total = pairs.length, ambiguousCount = 0) => {
	at.url = new URL(`http://localhost/transactions/transfers${query}`);
	const data = {
		pairs,
		total,
		ambiguousCount,
		paging: pageOf(total, at.url.searchParams.get('page'))
	};
	return render(Page, { data: data as never, form: null, params: {} });
};
const fifty = Array.from({ length: 50 }, (_, n) => pair(n));
const button = (name: string) => page.getByRole('button', { name, exact: true });

/** #1913 */
describe('/transactions/transfers', () => {
	beforeEach(() => page.viewport(1280, 800));

	it.each([
		[320, false],
		[390, false],
		[1280, true]
	])('shows one page of the pairs at %i, in a table: %s', async (width, table) => {
		await page.viewport(width, 844);
		const long = pair(0, { fromAccount: 'Compte '.repeat(12), toAccount: 'X'.repeat(80) });
		await show('', [long, ...fifty.slice(1)], 13_089);
		await expect.element(page.getByText(m.transfers_count({ count: '13 089' }))).toBeVisible();
		// On a phone, again under the last card.
		expect(button(m.transfers_link_shown({ count: 50 })).elements()).toHaveLength(table ? 1 : 2);
		// What the bank wrote on each side.
		const seventh = page
			.getByRole(table ? 'row' : 'listitem')
			.filter({ hasText: 'Compte courant 7 ' });
		for (const label of ['VIR EMIS 7', 'VIR RECU 7'])
			expect(seventh.element().textContent).toContain(label);
		expect(page.getByRole('table').query() !== null).toBe(table);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	});

	it('links the pairs of this page and no other, and comes back to it', async () => {
		await show('?page=2', fifty, 120);
		const all = button(m.transfers_link_shown({ count: 50 })).element() as HTMLButtonElement;
		expect(all.value.split(',')).toEqual(fifty.map(({ outId, inId }) => `${outId}:${inId}`));
		expect(all.form!.getAttribute('action')).toBe('?page=2&/linkTransferPairs');
		const one = page.getByRole('button', { name: /Compte courant 7 / }).element();
		expect((one as HTMLButtonElement).value).toBe('out7:in7');
	});

	it('says « Link all » once the page holds them all, and nothing for a single pair', async () => {
		const { rerender } = await show('', [pair(1), pair(2)]);
		await expect.element(button(m.transfer_pairs_link_all({ count: 2 }))).toBeVisible();
		await rerender({
			data: { pairs: [pair(1)], total: 1, ambiguousCount: 0, paging: pageOf(1, null) } as never
		});
		await expect.element(button(m.transfer_pairs_link_all({ count: 2 }))).not.toBeInTheDocument();
		expect(button(m.transfer_pairs_link_all({ count: 1 })).query()).toBeNull();
	});

	it('says when nothing is left to link, and still counts the uncertain ones', async () => {
		await show('', [], 0, 3);
		await expect.element(page.getByText(m.transfers_none())).toBeVisible();
		await expect
			.element(page.getByText(m.transfer_pairs_ambiguous_many({ count: 3 })))
			.toBeVisible();
	});
});

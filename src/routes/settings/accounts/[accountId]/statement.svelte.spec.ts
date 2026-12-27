import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../layout.css';
import Page from './+page.svelte';
import { formatCents } from '$lib/domain/budget';
import { formatShortDate } from '$lib/domain/dateFormat';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';

/** The statement screen (#187): what it asks, what it prefills, and what a difference shows. */

const EUR = { currency: 'EUR', exponent: 2 };
const eur = (cents: number) => formatCents(cents, undefined, EUR);
const day = (iso: string) => formatShortDate(iso, getLocale());

function data(account: Record<string, unknown> = {}) {
	return {
		today: '2026-03-10',
		account: {
			id: 'acc-1',
			displayName: 'Joint',
			...EUR,
			openingCents: null,
			last: null,
			synced: null,
			...account
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any;
}
const LAST = { date: '2026-01-31', balanceCents: 80_000, differenceCents: 0 };
const GAP = {
	status: 'gap',
	date: '2026-02-28',
	statementCents: 64_000,
	computedCents: 65_000,
	differenceCents: -1_000,
	earlierDifferenceCents: 0,
	adjustable: true,
	standing: null,
	since: '2026-01-31',
	rowCount: 1,
	rows: [{ id: 'tx-1', date: '2026-02-10', label: 'BAKERY', amountCents: -20_000, ...EUR }]
};
const show = (account: Record<string, unknown> = {}, form: unknown = null) =>
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	render(Page, { data: data(account), form: form as any, params: { accountId: 'acc-1' } });

const postedDate = () =>
	(document.querySelector('input[type="hidden"][name="date"]') as HTMLInputElement).value;
const balance = () => document.querySelector('input[name="balance"]') as HTMLInputElement;
const text = () => document.body.textContent ?? '';

describe('the way back (#1672)', () => {
	it.each([
		[false, '/settings?view=data#comptes', m.statement_back()],
		[true, '/net-worth', m.nav_net_worth()]
	])('from net worth: %s, leads to %s', async (fromNetWorth, href, name) => {
		await render(Page, {
			data: { ...data({ last: LAST }), fromNetWorth },
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			form: { date: GAP.date, balance: '640.00', gap: GAP } as any,
			params: { accountId: 'acc-1' }
		});
		await expect
			.element(page.getByRole('link', { name, exact: true }))
			.toHaveAttribute('href', href);
		// A post made without JavaScript replaces the query, so the action carries it.
		const actions = [...document.querySelectorAll('form')].map((f) => f.getAttribute('action'));
		const kept = fromNetWorth ? '&from=net-worth' : '';
		expect(actions).toContain(`?/compare${kept}`);
		expect(actions).toContain(`?/adjust${kept}`);
		expect(actions.every((action) => action?.endsWith(kept))).toBe(true);
	});
});

describe('what the form starts with', () => {
	it('is empty and dated today with nothing sent by the bank, and says what a first statement does', async () => {
		await show();
		expect([postedDate(), balance().value]).toEqual(['2026-03-10', '']);
		await expect.element(page.getByText(m.statement_first_hint())).toBeVisible();
	});

	it('is the balance the bank sent, on its day, named as such', async () => {
		await show({ synced: { date: '2026-03-04', balanceCents: -4_250 } });
		expect(postedDate()).toBe('2026-03-04');
		expect(balance().value).toMatch(/^-42[.,]50$/);
		await expect.element(page.getByText(m.statement_synced_hint())).toBeVisible();
	});

	// The boundary is the day itself: that statement is already recorded.
	it.each(['2026-01-30', '2026-01-31'])('ignores a bank balance of %s', async (date) => {
		await show({ last: LAST, synced: { date, balanceCents: 4_250 } });
		expect([postedDate(), balance().value]).toEqual(['2026-03-10', '']);
	});

	it('never leaves a typed date beside the balance of another day', async () => {
		const synced = { date: '2026-03-04', balanceCents: 4_250 };
		const screen = await show({ synced });
		await page.getByLabelText(m.statement_date_label()).fill('31/01/2026');
		(document.querySelector('#statement-date') as HTMLInputElement).blur();
		await page.getByLabelText(m.statement_balance_label()).fill('800,00');
		expect([postedDate(), balance().value]).toEqual(['2026-01-31', '800,00']);

		await screen.rerender({
			data: data({ synced, last: LAST, openingCents: 0 }),
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			form: { success: 'SAVED' } as any
		});

		await expect.element(page.getByText('SAVED')).toBeVisible();
		expect(postedDate()).toBe('2026-03-04');
		expect(balance().value).toMatch(/^42[.,]50$/);
	});

	it('keeps what was typed after a refusal, with the reason', async () => {
		await show(
			{},
			{ values: { date: '2026-02-28', balance: 'abc' }, error: 'REASON', refused: 'balance' }
		);
		expect([postedDate(), balance().value]).toEqual(['2026-02-28', 'abc']);
		await expect.element(page.getByText('REASON')).toBeVisible();
		expect(balance().getAttribute('aria-invalid')).toBe('true');
	});
});

describe('the last statement', () => {
	it('shows its date and balance, and no difference when there is none', async () => {
		await show({ last: LAST });
		await expect.element(page.getByText(eur(80_000))).toBeVisible();
		expect(text()).toContain(day('2026-01-31'));
		expect(text()).not.toContain(m.statement_last_off({ amount: eur(0) }));
	});

	it('shows the starting balance it was measured from', async () => {
		await show({ last: LAST, openingCents: 15_000 });
		await expect.element(page.getByText(eur(15_000))).toBeVisible();
	});

	it('says by how much the transactions moved away from it', async () => {
		await show({ last: { ...LAST, differenceCents: 2_500 } });
		await expect
			.element(page.getByText(m.statement_last_off({ amount: eur(2_500) })))
			.toBeVisible();
	});

	it('says when the difference cannot be known', async () => {
		await show({ last: { ...LAST, differenceCents: null } });
		await expect.element(page.getByText(m.statement_last_unknown())).toBeVisible();
	});

	it('clears the starting balance only after a confirmation', async () => {
		await show({ last: LAST });
		await page.getByRole('button', { name: m.statement_clear() }).click();
		await expect.element(page.getByText(m.statement_clear_body())).toBeVisible();
	});
});

describe('a difference', () => {
	const form = { values: { date: '2026-02-28', balance: '640,00' }, gap: GAP };

	it('shows both balances, the signed difference and the transactions of the period', async () => {
		await show({ last: LAST }, form);
		await expect
			.element(page.getByRole('heading', { name: m.statement_gap_heading() }))
			.toBeVisible();
		const cells = [...document.querySelectorAll('[data-testid="gap"] dd')].map((cell) =>
			cell.textContent?.trim()
		);
		expect(cells).toEqual([eur(64_000), eur(65_000), eur(-1_000)]);
		await expect.element(page.getByText(eur(-20_000))).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: /BAKERY/ }))
			.toHaveAttribute('href', '/transactions?ids=tx-1');
	});

	it('opens the common causes from the info button, which a screen reader reads whole', async () => {
		await show({ last: LAST }, form);
		expect(text()).not.toContain(m.statement_gap_causes());
		await page.getByRole('button', { name: m.statement_gap_causes() }).click();
		await expect.element(page.getByText(m.statement_gap_causes())).toBeVisible();
	});

	it('keeps the difference of the last statement to one line on the screen', async () => {
		await show(
			{ last: { ...LAST, differenceCents: 3_000 } },
			{ ...form, gap: { ...GAP, earlierDifferenceCents: 3_000 } }
		);
		expect(text()).toContain(m.statement_gap_earlier({ amount: eur(3_000) }));
		expect(text()).not.toContain(m.statement_last_off({ amount: eur(3_000) }));
	});

	it('announces the difference in a region that was there before it', async () => {
		await show({ last: LAST });
		const region = document.querySelector('[role="status"].sr-only');
		expect(region?.textContent?.trim()).toBe('');
	});

	it('says what part of it was already there at the last statement', async () => {
		await show({ last: LAST }, { ...form, gap: { ...GAP, earlierDifferenceCents: 3_000 } });
		await expect
			.element(page.getByText(m.statement_gap_earlier({ amount: eur(3_000) })))
			.toBeVisible();
	});

	it('says when the period holds no transaction', async () => {
		await show({ last: LAST }, { ...form, gap: { ...GAP, rowCount: 0, rows: [] } });
		await expect
			.element(page.getByText(m.statement_gap_no_rows({ date: day('2026-01-31') })))
			.toBeVisible();
	});

	it('says how many it leaves out of the list', async () => {
		await show({ last: LAST }, { ...form, gap: { ...GAP, rowCount: 240 } });
		await expect
			.element(page.getByText(m.statement_gap_rows_latest({ shown: 1, count: 240 })))
			.toBeVisible();
	});
});

describe('the adjustment', () => {
	const form = { values: { date: '2026-02-28', balance: '640,00' }, gap: GAP };
	const button = () =>
		page.getByRole('button', { name: m.statement_adjust({ amount: eur(-1_000) }), exact: true });
	const posted = () =>
		Object.fromEntries(
			new FormData(document.querySelector('form[action="?/adjust"]') as HTMLFormElement)
		);

	it('is one button, naming its amount, with nothing to fill in', async () => {
		await show({ last: LAST }, form);
		await expect.element(button()).toBeVisible();
		expect(posted()).toEqual({ date: '2026-02-28', balance: '640,00', difference: '-1000' });
	});

	it('keeps the statement that was compared when the fields are changed after', async () => {
		await show({ last: LAST }, form);
		await page.getByLabelText(m.statement_balance_label()).fill('1,00');
		expect(posted()).toMatchObject({ balance: '640,00', difference: '-1000' });
	});

	it('is replaced by the reason when no row could close the difference', async () => {
		await show({ last: LAST }, { ...form, gap: { ...GAP, adjustable: false } });
		await expect.element(page.getByText(m.statement_error_not_adjustable())).toBeVisible();
		expect(document.querySelector('form[action="?/adjust"]')).toBeNull();
	});

	const standing = {
		ids: ['tx-8', 'tx-9'],
		removable: { id: 'tx-9', date: '2026-01-31', amountCents: -1_000 }
	};

	it('shows the adjustments that may cover the difference, and leaves the choice', async () => {
		await show({ last: LAST }, { ...form, gap: { ...GAP, differenceCents: 1_000, standing } });
		await expect
			.element(page.getByText(m.statement_adjust_standing(), { exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByRole('link', { name: m.imports_view() }))
			.toHaveAttribute('href', '/transactions?ids=tx-8%2Ctx-9');
		const forms = [...document.querySelectorAll<HTMLFormElement>('form[action="?/adjust"]')];
		const common = { date: '2026-02-28', balance: '640,00', difference: '1000' };
		expect(
			forms.map((element) => [
				element.querySelector('button[type="submit"]')?.textContent?.trim(),
				Object.fromEntries(new FormData(element))
			])
		).toEqual([
			[m.statement_adjust_remove({ amount: eur(-1_000) }), { ...common, remove: 'tx-9' }],
			[m.statement_adjust({ amount: eur(1_000) }), common]
		]);
	});

	it('says to delete the adjustment by hand when no removal would close the whole difference', async () => {
		await show(
			{ last: LAST },
			{ ...form, gap: { ...GAP, standing: { ...standing, removable: null } } }
		);
		await expect
			.element(page.getByText(m.statement_adjust_standing_delete(), { exact: true }))
			.toBeVisible();
		await expect.element(button()).toBeVisible();
		expect(document.querySelectorAll('form[action="?/adjust"]')).toHaveLength(1);
	});

	it('links to the row it added', async () => {
		await show({ last: LAST }, { success: m.statement_adjusted(), adjustmentId: 'tx-9' });
		await expect
			.element(page.getByRole('link', { name: m.imports_view() }))
			.toHaveAttribute('href', '/transactions?ids=tx-9');
	});

	it('links to nothing after a plain match', async () => {
		await show({ last: LAST }, { success: m.statement_matched() });
		expect(document.querySelector('a[href^="/transactions"]')).toBeNull();
	});
});

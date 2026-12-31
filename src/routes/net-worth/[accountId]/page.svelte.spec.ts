import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../layout.css';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';

const terms = { paymentCents: 110_920, ratePpm: 30_000, firstDueDate: '2026-01-05' };
const show = (over: Record<string, unknown> = {}) =>
	render(Page, {
		form: null,
		data: {
			today: '2026-02-10',
			base: { currency: 'EUR', exponent: 2 },
			connected: false,
			loan: { terms, from: { balanceCents: 330_000, day: '2026-01-10' } },
			plan: null,
			account: {
				id: 'loan-1',
				name: 'Home loan',
				type: 'debt',
				balanceEuros: '2199,05',
				balanceCents: 219_905,
				currency: 'EUR',
				exponent: 2,
				synced: false,
				hasPositions: false,
				debt: { balanceCents: 330_000, since: '2026-01-10', terms },
				plan: null,
				owedCents: 219_905,
				lowCents: null
			},
			...over
		}
	} as never);
const text = () => document.body.textContent!.replace(/\s/g, ' ');

describe('/net-worth/[accountId]', () => {
	it('answers what is left, until when and at what cost, then the next payment', async () => {
		await show();
		await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Home loan');
		// 3 300 on January 10, one payment since: 3 300 less 1 109.20, plus 8.25 of interest.
		expect(text()).toContain('2 199,05 €');
		expect(text()).toMatch(/1 109,20 €.*1 103,70 €.*5,50 €/);
	});

	it('opens a year on its payments, and closes it', async () => {
		await show();
		const year = page.getByRole('button', { name: /2026/ });
		await year.click();
		await expect.element(year).toHaveAttribute('aria-expanded', 'true');
		expect(page.getByRole('row').elements()).toHaveLength(3);
		await year.click();
		await expect.element(year).toHaveAttribute('aria-expanded', 'false');
	});

	it('says it is repaid once the last payment is due', async () => {
		await show({ today: '2026-06-01' });
		expect(text()).toContain(m.loan_repaid());
	});

	it('says so when the payment no longer covers the interest', async () => {
		await show({ loan: { terms, from: { balanceCents: 99_000_000, day: '2026-01-10' } } });
		expect(text()).toContain(m.loan_never());
	});

	it('edits the terms in place', async () => {
		await show();
		await page.getByRole('button', { name: new RegExp(m.common_edit(), 'i') }).click();
		await expect.element(page.getByLabelText(m.loan_payment_label())).toHaveValue('1109,20');
	});
});

describe('/net-worth/[accountId], a card or an overdraft', () => {
	const plan = { paymentCents: 11_800, ratePpm: 180_000 };
	const start = { owedCents: 120_000, day: '2026-01-10' };
	const card = (latest: { owedCents: number; day: string }, over: Record<string, unknown> = {}) => {
		const tracked = { plan, start, latest };
		return show({
			today: '2026-03-01',
			loan: null,
			plan: tracked,
			account: {
				id: 'card-1',
				name: 'Carte Visa',
				type: 'debt',
				balanceEuros: (latest.owedCents / 100).toFixed(2).replace('.', ','),
				balanceCents: latest.owedCents,
				currency: 'EUR',
				exponent: 2,
				synced: false,
				hasPositions: false,
				debt: { balanceCents: latest.owedCents, since: latest.day, terms: null },
				plan: tracked,
				owedCents: latest.owedCents,
				lowCents: null,
				...over
			}
		});
	};
	const enter = () => page.getByRole('button', { name: m.plan_update() });

	it('says the plan is kept, and takes the new balance without its terms', async () => {
		await card({ owedCents: 110_000, day: '2026-02-28' });
		expect(text()).toContain('1 100,00 €');
		expect(text()).toContain('janvier 2027');
		expect(text()).toContain(m.plan_on_track());
		expect(text()).toContain('100,00 € remboursés sur 1 200,00 €');
		await enter().click();
		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		expect([...new FormData(document.querySelector('form')!).keys()]).not.toContain('planFix');
		// Said for today, so a balance that did not move still counts as a new one.
		expect(new FormData(document.querySelector('form')!).get('asOfDate')).toBe('2026-03-01');
	});

	it('says what was planned when it is late, and opens the plan on what catches up', async () => {
		await card({ owedCents: 132_000, day: '2026-03-01' });
		expect(text()).toMatch(/mois de retard/);
		expect(text()).toMatch(/Solde prévu.*1 100,00 €.*1 320,00 €/);
		const proposed = /([\d ]+,\d{2}) € par mois pour finir en janvier 2027/.exec(text())![1];
		await page.getByRole('button', { name: m.plan_keep_use() }).click();
		await expect.element(page.getByLabelText(m.plan_amount_label())).toHaveValue(proposed.trim());
	});

	it('asks for a balance once a month went by without one, in one place', async () => {
		await card(start);
		expect(text()).toContain(m.plan_stale());
		expect(enter().elements()).toHaveLength(1);
		expect(text()).not.toContain(m.plan_last());
		expect(text()).not.toContain(m.loan_found_interest());
	});

	it.each([
		['kept', { owedCents: 110_000, day: '2026-02-28' }],
		['without news for a month', start]
	])('takes no balance by hand where a bank gives it, for a plan %s', async (_, latest) => {
		await card(latest, { synced: true });
		expect(enter().elements()).toHaveLength(0);
	});

	it('says when it never ends, and when it is repaid', async () => {
		const screen = await card({ owedCents: 900_000, day: '2026-02-28' });
		expect(text()).toContain(m.plan_never_text());
		await screen.unmount();
		await card({ owedCents: 0, day: '2026-02-28' });
		expect(text()).toContain(m.loan_repaid());
	});
});

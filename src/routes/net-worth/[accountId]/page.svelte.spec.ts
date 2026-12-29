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
			terms,
			from: { balanceCents: 330_000, day: '2026-01-10' },
			account: {
				id: 'loan-1',
				name: 'Home loan',
				type: 'debt',
				balanceEuros: '2199,05',
				balanceCents: 219_905,
				currency: 'EUR',
				exponent: 2,
				synced: false,
				debt: { balanceCents: 330_000, since: '2026-01-10', terms }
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
		await show({ from: { balanceCents: 99_000_000, day: '2026-01-10' } });
		expect(text()).toContain(m.loan_never());
	});

	it('edits the terms in place', async () => {
		await show();
		await page.getByRole('button', { name: new RegExp(m.common_edit(), 'i') }).click();
		await expect.element(page.getByLabelText(m.loan_payment_label())).toHaveValue('1109,20');
	});
});

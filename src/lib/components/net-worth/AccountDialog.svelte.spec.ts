import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import AccountDialog, { type EditedAccount } from './AccountDialog.svelte';

const TODAY = '2026-04-10';
const terms = { paymentCents: 110_920, ratePpm: 34_567, firstDueDate: '2026-01-05' };
const loan: EditedAccount = {
	id: 'loan-1',
	name: 'Home loan',
	type: 'debt',
	balanceEuros: '199390,80',
	...DEFAULT_DENOMINATION,
	synced: false,
	debt: { balanceCents: 20_000_000, since: '2026-02-10', terms }
};
const open = (over: Record<string, unknown> = {}) =>
	render(AccountDialog, {
		account: loan,
		base: DEFAULT_DENOMINATION,
		today: TODAY,
		onClose: vi.fn(),
		...over
	} as never);
const posted = () => Object.fromEntries(new FormData(document.querySelector('form')!));
const section = () => page.getByRole('button', { name: new RegExp(m.loan_section()) });
const row = (label: string) =>
	[...document.querySelectorAll('dt')]
		.find((dt) => dt.textContent?.includes(label))
		?.nextElementSibling?.textContent?.replace(/\s/g, ' ');

describe('AccountDialog, how a debt is repaid', () => {
	it('is only for a debt whose balance no bank states', async () => {
		const screen = await open({ account: { ...loan, type: 'savings', debt: null } });
		expect(section().elements()).toHaveLength(0);
		await screen.unmount();
		await open({ account: { ...loan, synced: true } });
		expect(section().elements()).toHaveLength(0);
	});

	it('says nothing of the terms while the section stays closed', async () => {
		await open();
		expect(posted()).toMatchObject({ id: 'loan-1', shownOn: TODAY });
		expect(posted()).not.toHaveProperty('loanPayment');
	});

	it('opens on the terms kept, the rate to its last decimal', async () => {
		await open({ openLoan: true });
		expect(posted()).toMatchObject({
			loanPayment: '1109,20',
			loanKnow: 'rate',
			loanRate: '3,4567',
			loanNext: '2026-05-05'
		});
		// Worked out from the balance entered in February, and brought to today.
		expect(row(m.loan_left_today())).toMatch(/^198 \d{3},\d{2} €$/);
	});

	it('starts from the balance last entered when the same amount is typed another way', async () => {
		await open({ openLoan: true });
		const left = row(m.loan_left_today());
		await page.getByRole('textbox', { name: m.loan_balance_label() }).fill('199390,8');
		expect(posted()).toMatchObject({ balance: '199390,8' });
		expect(row(m.loan_left_today())).toBe(left);
	});

	it('still sends what was typed once the section is folded again', async () => {
		await open();
		await section().click();
		await page.getByLabelText(m.loan_payment_label()).fill('1200');
		await section().click();
		expect(posted()).toMatchObject({ loanPayment: '1200', loanKnow: 'rate', loanRate: '3,4567' });
		await expect.element(section()).toHaveAccessibleName(/1.200,00/);
	});

	it('finds the rate of a new loan from its last payment, on the payment detected', async () => {
		await open({
			account: null,
			detected: { label: 'PRET IMMO', amountCents: 110_920 }
		});
		await page.getByRole('combobox', { name: 'Type' }).click();
		await page.getByRole('option', { name: 'Dette' }).click();
		await page.getByLabelText(m.loan_balance_label()).fill('200000');
		await section().click();
		await page.getByRole('button', { name: m.loan_detected_use() }).click();
		await page.getByLabelText(m.loan_end_label()).fill('05/04/2046');
		await expect.poll(() => row(m.loan_found_rate())).toBe('3,00 %');
		expect(posted()).toMatchObject({
			loanPayment: '1109,20',
			loanKnow: 'end',
			loanEnd: '2046-04-05'
		});
	});

	it('goes on from the rate it found when the rate is chosen instead of the end', async () => {
		await open({ openLoan: true });
		await page.getByRole('tab', { name: m.loan_know_end() }).click();
		await page.getByLabelText(m.loan_end_label()).fill('05/04/2046');
		await expect.poll(() => row(m.loan_found_rate())).toBeTruthy();
		const found = row(m.loan_found_rate())!;
		await page.getByRole('tab', { name: m.loan_know_rate() }).click();
		expect(posted()).toMatchObject({ loanKnow: 'rate', loanNext: '2026-05-05' });
		expect(Number((posted().loanRate as string).replace(',', '.'))).toBeCloseTo(
			parseFloat(found.replace(',', '.')),
			1
		);
		expect(row(m.loan_end_label())).toBe('avril 2046');
	});

	it('leaves the repayment out of a balance filled in for a past day', async () => {
		await open({ openLoan: true });
		await page.getByLabelText(m.net_worth_field_as_of_date()).fill('2026-01-15');
		await expect.element(page.getByText(m.loan_past_day())).toBeInTheDocument();
		expect(posted()).not.toHaveProperty('loanPayment');
	});

	it('says when the payment is too low for the rate typed', async () => {
		await open({ openLoan: true });
		await page.getByLabelText(m.loan_payment_label()).fill('100');
		await expect.element(page.getByRole('alert')).toHaveTextContent(m.loan_error_rate());
	});

	it('changes between the end and the rate with the arrow keys', async () => {
		await open({ openLoan: true });
		await page.getByRole('tab', { name: m.loan_know_rate() }).click();
		await userEvent.keyboard('{ArrowLeft}');
		await expect.element(page.getByLabelText(m.loan_end_label())).toBeInTheDocument();
	});
});

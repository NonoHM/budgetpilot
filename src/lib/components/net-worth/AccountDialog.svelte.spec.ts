import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { formatMonthLabel } from '$lib/domain/dateFormat';
import { planStanding } from '$lib/domain/payoffPlan';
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
	hasPositions: false,
	debt: { balanceCents: 20_000_000, since: '2026-02-10', terms },
	plan: null,
	lowCents: null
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

const pickType = async (name: string) => {
	await page.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name }).click();
};

describe('AccountDialog, how a debt is repaid', () => {
	it('looks for no payment where a loan cannot be entered', async () => {
		const findLoanPayment = vi.fn(async () => null);
		const savings = { ...loan, type: 'savings', debt: null };
		const screen = await open({ account: savings, findLoanPayment });
		await expect.element(page.getByRole('combobox', { name: 'Type' })).toBeVisible();
		await screen.unmount();
		await open({ account: { ...loan, synced: true }, findLoanPayment });
		await expect.element(section()).toBeVisible();
		expect(findLoanPayment).not.toHaveBeenCalled();
	});

	it('is not for savings, and a balance stated by a bank only takes a plan', async () => {
		const screen = await open({ account: { ...loan, type: 'savings', debt: null } });
		expect(section().elements()).toHaveLength(0);
		await screen.unmount();
		await open({ account: { ...loan, synced: true, debt: { ...loan.debt, terms: null } } });
		await section().click();
		expect(posted()).toHaveProperty('planFix');
		expect(page.getByRole('combobox', { name: m.plan_kind_label() }).elements()).toHaveLength(0);
	});

	it('calls a loan not tracked only while it is folded', async () => {
		await open({ account: { ...loan, debt: { ...loan.debt, terms: null } } });
		await expect.element(section()).toHaveTextContent(m.loan_none());
		await section().click();
		await expect.element(section()).not.toHaveTextContent(m.loan_none());
	});

	it('explains behind the info icon that positions come after, for a new investment account alone', async () => {
		await open({ account: null });
		const help = page.getByRole('button', { name: m.net_worth_positions_after() });
		expect(help.elements()).toHaveLength(0);
		await pickType(m.net_worth_type_investment());
		await expect.element(help).toBeVisible();
	});

	// Owner 2027-01-01: what only some need is help, not text on the screen.
	it('keeps its explanations behind info icons', async () => {
		await open({ account: null });
		for (const text of [
			m.net_worth_field_as_of_date_hint(),
			m.net_worth_field_connect_description()
		]) {
			await expect.element(page.getByRole('button', { name: text })).toBeVisible();
			expect(page.getByText(text, { exact: true }).elements()).toHaveLength(0);
		}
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
		const findLoanPayment = vi.fn(async () => ({ label: 'PRET IMMO', amountCents: 110_920 }));
		await open({ account: null, findLoanPayment });
		// Reading a year of transactions is for a debt only, and once per dialog.
		expect(findLoanPayment).not.toHaveBeenCalled();
		await pickType('Dette');
		await expect.poll(() => findLoanPayment.mock.calls.length).toBe(1);
		await pickType('Épargne');
		await pickType('Dette');
		expect(findLoanPayment).toHaveBeenCalledTimes(1);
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

describe('AccountDialog, how a card or an overdraft is repaid', () => {
	const plan = { paymentCents: 11_800, ratePpm: 180_000 };
	const card: EditedAccount = {
		...loan,
		id: 'card-1',
		name: 'Carte Visa',
		balanceEuros: '1200,00',
		debt: { balanceCents: 120_000, since: '2026-04-01', terms: null },
		plan: null
	};
	// 1 200 owed since January at 18 %, 1 100 left on April 1: March's payment is still to come.
	const followed: EditedAccount = {
		...card,
		plan: {
			plan,
			start: { owedCents: 120_000, day: '2026-02-10' },
			latest: { owedCents: 110_000, day: '2026-04-01' }
		},
		balanceEuros: '1100,00'
	};
	const kind = () => page.getByRole('combobox', { name: m.plan_kind_label() });
	const amountField = () => page.getByLabelText(m.plan_amount_label());

	it('opens on a plan from the name of a card, and on a loan otherwise until it is chosen', async () => {
		await open({ account: card, openLoan: true });
		await expect.element(kind()).toHaveTextContent(m.plan_kind_plan());
		await page.getByLabelText(m.net_worth_field_name()).fill('Prêt auto');
		await expect.element(kind()).toHaveTextContent(m.plan_kind_loan());
		await kind().click();
		await page.getByRole('option', { name: m.plan_kind_plan() }).click();
		expect(posted()).toMatchObject({ planFix: 'amount' });
		expect(posted()).not.toHaveProperty('loanKnow');
	});

	it('gives the end of an amount, then the amount of an end', async () => {
		await open({ account: card, openLoan: true });
		await amountField().fill('118');
		await page.getByLabelText(m.plan_rate_label()).fill('18');
		await expect.poll(() => row(m.plan_last())).toBe('avril 2027');
		await page.getByRole('tab', { name: m.loan_know_end() }).click();
		// Only looked at, the end changes nothing: the amount still holds.
		expect(posted()).toMatchObject({
			planFix: 'amount',
			loanPayment: '118',
			planEnd: '2027-04-30'
		});
		await page.getByLabelText(m.plan_end_label()).fill('30/09/2026');
		await expect.poll(() => row(m.plan_amount_label())).toMatch(/^25\d,\d{2} €$/);
		expect(posted()).toMatchObject({ planFix: 'end', planEnd: '2026-09-30' });
	});

	it('gives back the amount typed when the end was only looked at', async () => {
		await open({ account: card, openLoan: true });
		await amountField().fill('118');
		await page.getByLabelText(m.plan_rate_label()).fill('18');
		await page.getByRole('tab', { name: m.loan_know_end() }).click();
		await page.getByRole('tab', { name: m.plan_fix_amount() }).click();
		expect(posted()).toMatchObject({ planFix: 'amount', loanPayment: '118' });
	});

	it('shows a plan left as it is with the end its page gives', async () => {
		await open({ account: followed, openLoan: true });
		const { end, plannedEnd } = planStanding(followed.plan!, TODAY);
		expect(end).toBe(plannedEnd);
		const before = row(m.plan_last());
		expect(before).toBe(formatMonthLabel(end!, 'fr'));
		// So does another balance, as the page will say it.
		const latest = { owedCents: 60_000, day: TODAY };
		await page.getByRole('textbox', { name: m.loan_balance_label() }).fill('600');
		const paidMore = planStanding({ ...followed.plan!, latest }, TODAY).end!;
		await expect.poll(() => row(m.plan_last())).toBe(formatMonthLabel(paidMore, 'fr'));
		await page.getByRole('textbox', { name: m.loan_balance_label() }).fill('1100');
		// Another amount makes another plan, which starts next month.
		await amountField().fill('118,01');
		await expect.poll(() => row(m.plan_last())).not.toBe(before);
	});

	it('opens on the payment proposed', async () => {
		await open({ account: followed, openLoan: true, planPaymentCents: 13_600 });
		expect(posted()).toMatchObject({ planFix: 'amount', loanPayment: '136,00', loanRate: '18,00' });
	});

	it('still sends the plan once the section is folded again', async () => {
		await open({ account: followed, openLoan: true });
		await section().click();
		expect(posted()).toMatchObject({ planFix: 'amount', loanPayment: '118,00', loanRate: '18,00' });
	});

	it('keeps saying what is followed once the balance outgrows it', async () => {
		await open({ account: followed, openLoan: true });
		await page.getByRole('textbox', { name: m.loan_balance_label() }).fill('9000');
		await expect.element(page.getByRole('alert')).toHaveTextContent(m.plan_error_never());
		await expect.poll(() => section().element().textContent).toContain('118,00');
	});

	it('says when the amount never repays it', async () => {
		await open({ account: followed, openLoan: true });
		await amountField().fill('10');
		await expect.element(page.getByRole('alert')).toHaveTextContent(m.plan_error_never());
	});

	it('is offered on a checking account below zero only, on the lowest of the month', async () => {
		const checking = { ...card, type: 'checking' as const, debt: null, name: 'Compte' };
		const screen = await open({
			account: { ...checking, balanceEuros: '50,00', lowCents: 0 }
		});
		expect(section().elements()).toHaveLength(0);
		await screen.unmount();
		await open({ account: { ...checking, balanceEuros: '-540,00', lowCents: 65_000 } });
		await section().click();
		await amountField().fill('650');
		await page.getByLabelText(m.plan_rate_label()).fill('0');
		await expect.poll(() => row(m.plan_last())).toBe('mai 2026');
	});
});

describe('AccountDialog, an account with positions', () => {
	const held = { ...loan, type: 'investment', hasPositions: true, debt: null };

	it('says where its balance comes from, and does not ask for it', async () => {
		await open({ account: held });
		const dialog = page.getByRole('dialog');
		await expect.element(dialog).toMatchTextContent(m.positions_account_description());
		expect(page.getByRole('combobox', { name: 'Type' }).elements()).toHaveLength(0);
		expect(posted()).toMatchObject({ type: 'investment', balance: held.balanceEuros });
		expect(posted()).not.toHaveProperty('asOfDate');
	});

	it('takes a balance of the past, with its day', async () => {
		await open({ account: held });
		await page.getByRole('button', { name: m.positions_past_balance() }).click();
		await expect.element(page.getByLabelText(m.positions_past_day())).toBeRequired();
	});
});

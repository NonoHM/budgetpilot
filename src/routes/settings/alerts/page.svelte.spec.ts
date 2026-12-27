import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

const DATA = {
	consentExpiry: true,
	weeklyDigest: true,
	budgetLimit: false,
	largeCharge: { on: false, amount: '120,00' },
	lowBalance: { on: false, amount: '' },
	currency: 'EUR',
	bankSync: true
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (data: object = {}, form: any = null) =>
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	render(Page, { data: { ...DATA, ...data } as any, form, params: {} });
const toggle = (name: string) => page.getByRole('switch', { name });

/** Each change posts the whole choice: what the next save would post is what the screen shows. */
describe('/settings/alerts', () => {
	let posted: Array<Record<string, string>>;
	beforeEach(() => {
		posted = [];
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (
			this: HTMLFormElement
		) {
			posted.push(Object.fromEntries(new FormData(this)) as Record<string, string>);
		});
	});

	it('posts the choice on each press, a switch turned off by its absence', async () => {
		await show();
		await userEvent.click(toggle('Résumé de la semaine'));
		await userEvent.click(toggle('Budget bientôt épuisé ou dépassé'));
		await vi.waitFor(() =>
			expect(posted).toEqual([{ consentExpiry: 'on' }, { consentExpiry: 'on', budgetLimit: 'on' }])
		);
	});

	it('starts an amount at the proposed one, and posts it at once', async () => {
		await show();
		await expect.element(page.getByLabelText('Montant minimum')).not.toBeInTheDocument();
		await userEvent.click(toggle('Grosse dépense'));
		await expect.element(page.getByLabelText('Montant minimum')).toHaveValue('120,00');
		await vi.waitFor(() => expect(posted.at(-1)?.largeCharge).toBe('120,00'));

		await userEvent.fill(page.getByLabelText('Montant minimum'), '80');
		await userEvent.tab();
		await vi.waitFor(() => expect(posted.at(-1)?.largeCharge).toBe('80'));
		await userEvent.click(toggle('Grosse dépense'));
		await vi.waitFor(() => expect(posted.at(-1)).not.toHaveProperty('largeCharge'));
	});

	it('waits for an amount when it has none to propose', async () => {
		await show();
		await userEvent.click(toggle('Solde bas'));
		await expect.element(page.getByLabelText('Solde minimum')).toHaveFocus();
		expect(posted).toEqual([]);
	});

	it('hides the bank row where bank sync is off and still posts its value', async () => {
		await show({ bankSync: false });
		await expect.element(toggle("Fin d'accès à une banque")).not.toBeInTheDocument();
		await userEvent.click(toggle('Résumé de la semaine'));
		await vi.waitFor(() => expect(posted).toEqual([{ consentExpiry: 'on' }]));
	});

	it('puts a refusal under the amount it is about', async () => {
		await show(
			{ largeCharge: { on: true, amount: '0' } },
			{ refused: 'largeCharge', error: 'Montant refusé' }
		);
		await expect
			.element(page.getByLabelText('Montant minimum'))
			.toHaveAccessibleDescription('Montant refusé');
	});

	it('takes a press on the words as a press on the switch', async () => {
		await show();
		await userEvent.click(page.getByText('Résumé de la semaine', { exact: true }));
		await expect.element(toggle('Résumé de la semaine')).toHaveAttribute('aria-checked', 'false');
	});
});

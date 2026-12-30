import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

type Result = { type: string; data?: unknown };
type Answer = (given: { result: Result; update: () => Promise<void> }) => Promise<void>;
const form = vi.hoisted(() => ({
	submit: undefined as undefined | (() => Answer),
	refresh: async (): Promise<void> => {}
}));
vi.mock('$lib/browserPush', () => ({
	pushSupport: () => 'ready',
	isSubscribed: async () => false
}));
vi.mock('$app/navigation', () => ({ invalidateAll: () => form.refresh() }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (_: HTMLFormElement, submit: () => Answer) => {
		form.submit = submit;
	}
}));

import Page from './+page.svelte';

const DATA = {
	consentExpiry: true,
	weeklyDigest: true,
	budgetLimit: false,
	largeCharge: { on: false, amount: '120,00' },
	lowBalance: { on: false, amount: '' },
	unusual: { on: false, percent: '30', amount: '20,00' },
	currency: 'EUR',
	bankSync: true,
	sending: { browser: null, push: null, details: null }
};

const show = (data: object = {}) =>
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	render(Page, { data: { ...DATA, ...data } as any, form: null, params: {} });
const toggle = (name: string) => page.getByRole('switch', { name });

/** Each change posts the whole choice: what the next save would post is what the screen shows. */
describe('/settings/alerts', () => {
	let posted: Array<Record<string, string>>;
	/** The server's answers, held back while `slow`. */
	let answers: Array<() => Promise<void>>;
	let slow: boolean;
	let units: string[];
	/** The unusual spending switch, posted on or off. */
	let unusual: string[];
	let result: Result;
	const update = vi.fn(async () => {});
	beforeEach(() => {
		posted = [];
		answers = [];
		units = [];
		unusual = [];
		slow = false;
		result = { type: 'success' };
		form.refresh = async () => {};
		update.mockClear();
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (
			this: HTMLFormElement
		) {
			const {
				currency,
				unusual: on,
				...choice
			} = Object.fromEntries(new FormData(this)) as Record<string, string>;
			units.push(currency);
			unusual.push(on);
			posted.push(choice);
			const answer = () => form.submit!()({ result, update });
			if (slow) answers.push(answer);
			else void answer();
		});
	});

	it('posts the choice on each press, a switch turned off by its absence', async () => {
		await show();
		await userEvent.click(toggle('Résumé de la semaine'));
		await userEvent.click(toggle('Limite de budget'));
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

	// Two saves in flight could be stored in the wrong order, the older choice last.
	it('sends one save at a time, then once more what changed meanwhile', async () => {
		slow = true;
		await show();
		await userEvent.click(toggle('Résumé de la semaine'));
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await userEvent.click(toggle('Limite de budget'));
		await userEvent.click(toggle("Fin d'accès à une banque"));
		await new Promise((done) => setTimeout(done, 50));
		expect(posted).toHaveLength(1);
		await answers[0]();
		await vi.waitFor(() => expect(posted).toHaveLength(2));
		expect(posted[1]).toEqual({ budgetLimit: 'on' });
		await answers[1]();
		await new Promise((done) => setTimeout(done, 50));
		expect(posted).toHaveLength(2);
		// « Enregistré » is about the last change, so the next one takes it away until it is stored.
		await expect.element(page.getByRole('status')).toHaveTextContent('Enregistré');
		await userEvent.click(toggle('Résumé de la semaine'));
		await vi.waitFor(() => expect(posted).toHaveLength(3));
		await expect.element(page.getByRole('status')).not.toHaveTextContent('Enregistré');
	});

	// The amounts' unit follows the base once none is set: the old figure must not be read in it.
	it('drops an amount in the old currency once the unit is the new base', async () => {
		const yen = { largeCharge: { on: true, amount: '50000' }, currency: 'JPY' };
		const view = await show(yen);
		form.refresh = () =>
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			view.rerender({ data: { ...DATA, currency: 'EUR' } as any }) as Promise<void>;
		await userEvent.click(toggle('Grosse dépense'));
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await userEvent.click(toggle('Grosse dépense'));
		await expect.element(page.getByLabelText('Montant minimum')).toHaveValue('120,00');
		await vi.waitFor(() => expect(units).toEqual(['JPY', 'EUR']));
	});

	// On by default, its amount is posted by every save: a base changed in another tab refuses it.
	it('takes the new unit after a refusal, and the next save goes through', async () => {
		const spending = (amount: string) => ({ unusual: { on: true, percent: '30', amount } });
		const view = await show({ ...spending('2000'), currency: 'JPY' });
		result = { type: 'failure', data: { errors: { unusualFrom: 'Montant refusé' } } };
		form.refresh = () =>
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			view.rerender({ data: { ...DATA, ...spending('20,00') } as any }) as Promise<void>;
		await userEvent.click(toggle('Limite de budget'));
		await expect.element(page.getByLabelText('Dépense minimum')).toHaveValue('20,00');
		expect(page.getByText('Montant refusé').elements()).toHaveLength(0);
		result = { type: 'success' };
		await userEvent.click(toggle('Limite de budget'));
		await vi.waitFor(() => expect(units).toEqual(['JPY', 'EUR']));
	});

	it('posts the unusual spending choice whole, and neither field once off (#1739)', async () => {
		await show({ unusual: { on: true, percent: '30', amount: '20,00' } });
		await userEvent.click(page.getByRole('combobox', { name: 'Hausse' }));
		await userEvent.click(page.getByRole('option', { name: '+50 % ou plus' }));
		await vi.waitFor(() =>
			expect(posted.at(-1)).toMatchObject({ unusualPercent: '50', unusualFrom: '20,00' })
		);
		await userEvent.fill(page.getByLabelText('Dépense minimum'), '75');
		await userEvent.tab();
		await vi.waitFor(() =>
			expect(posted.at(-1)).toMatchObject({ unusualPercent: '50', unusualFrom: '75' })
		);
		await userEvent.click(toggle('Dépense inhabituelle'));
		await vi.waitFor(() =>
			expect(posted.at(-1)).toEqual({ consentExpiry: 'on', weeklyDigest: 'on' })
		);
		expect(unusual).toEqual(['on', 'on', 'off']);
	});

	it('waits for an amount when it has none to propose', async () => {
		await show();
		await userEvent.click(toggle('Solde bas'));
		await expect.element(page.getByLabelText('Solde minimum')).toHaveFocus();
		expect(posted).toEqual([]);
	});

	// Switched on and left empty, nothing is stored: the screen has to say so (#1716).
	it('says what is missing when the amount is left empty', async () => {
		await show();
		result = { type: 'failure', data: { errors: { lowBalance: 'Montant requis' } } };
		await userEvent.click(toggle('Solde bas'));
		const amount = page.getByLabelText('Solde minimum');
		await expect.element(amount).toHaveFocus();
		await userEvent.tab();
		await expect.element(amount).toHaveAccessibleDescription('Montant requis');
		expect(posted).toEqual([{ consentExpiry: 'on', weeklyDigest: 'on', lowBalance: '' }]);
	});

	it('hides the bank row where bank sync is off and still posts its value', async () => {
		await show({ bankSync: false });
		await expect.element(toggle("Fin d'accès à une banque")).not.toBeInTheDocument();
		await userEvent.click(toggle('Résumé de la semaine'));
		await vi.waitFor(() => expect(posted).toEqual([{ consentExpiry: 'on' }]));
	});

	it('puts a refusal under the amount it is about', async () => {
		await show({ largeCharge: { on: true, amount: '50' } });
		const amount = page.getByLabelText('Montant minimum');
		result = { type: 'failure', data: { errors: { largeCharge: 'Montant refusé' } } };
		await userEvent.fill(amount, '0');
		await userEvent.tab();
		await expect.element(amount).toHaveAccessibleDescription('Montant refusé');
		await expect.element(page.getByRole('status')).not.toHaveTextContent('Enregistré');

		result = { type: 'success' };
		await userEvent.fill(amount, '60');
		await userEvent.tab();
		await expect.element(amount).not.toHaveAccessibleDescription('Montant refusé');
	});

	// SvelteKit's own update moves the focus to the top of the page, and here a save answers while
	// the next amount is being typed: the keys would go nowhere.
	it('leaves the focus alone, except for an answer that is not its own', async () => {
		await show();
		await userEvent.click(toggle('Résumé de la semaine'));
		await expect.element(page.getByRole('status')).toHaveTextContent('Enregistré');
		expect(update).not.toHaveBeenCalled();

		result = { type: 'redirect' };
		await userEvent.click(toggle('Résumé de la semaine'));
		await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
	});

	it('takes a press on the words as a press on the switch', async () => {
		await show();
		await userEvent.click(page.getByText('Résumé de la', { exact: true }));
		await expect.element(toggle('Résumé de la semaine')).toHaveAttribute('aria-checked', 'false');
		await userEvent.click(page.getByText('semaine', { exact: true }));
		await expect.element(toggle('Résumé de la semaine')).toHaveAttribute('aria-checked', 'true');
	});

	it('has one leading button at a time among the ways to be alerted', async () => {
		await show({
			sending: {
				browser: { key: 'KEY', devices: [] },
				push: { on: false, proposed: null, services: ['ntfy'] },
				details: null
			}
		});
		await expect.element(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
		const turnOn = page.getByRole('button', { name: 'Activer', exact: true });
		// The specs load no stylesheet: the look is read from the classes.
		const look = () => turnOn.element().className;
		const leading = look();
		await userEvent.click(page.getByRole('button', { name: 'Configurer' }));
		await expect.element(page.getByRole('button', { name: 'Envoyer un test' })).toBeVisible();
		await expect.poll(look).not.toBe(leading);
		await userEvent.click(page.getByRole('button', { name: 'Annuler' }));
		await expect.poll(look).toBe(leading);
	});
});

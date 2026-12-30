import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { MailStatus } from '$lib/server/alerts/mail';

type Result = { type: string; data?: unknown };
type Answer = (given: { result: Result; update: () => Promise<void> }) => Promise<void>;
type Submit = (given: { action: URL; formData: FormData; cancel: () => void }) => Answer | void;
const kit = vi.hoisted(() => ({
	submit: undefined as undefined | Submit,
	confirm: undefined as undefined | Submit,
	refresh: async (): Promise<void> => {}
}));
vi.mock('$app/navigation', () => ({ invalidateAll: () => kit.refresh() }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (element: HTMLFormElement, submit: Submit) => {
		// The dialog's form is its own: `confirm` is what it was given to submit with.
		if (element.querySelector('[role="dialog"]')) kit.confirm = submit;
		else kit.submit = submit;
		element.addEventListener('submit', (event) => event.preventDefault());
	}
}));

import AlertMailCard from './AlertMailCard.svelte';

const OWN = 'paul.mercier@example.com';
const OTHER = 'alertes@example.org';
const OFF: MailStatus = { state: 'off', address: null, pending: null };
const WAITING: MailStatus = { ...OFF, pending: OWN };
const ON: MailStatus = { state: 'working', address: OWN, pending: null };

const button = (name: string) => page.getByRole('button', { name, exact: true });
const testButton = () => page.getByRole('button', { name: /^Envoyer un test/ });
const code = () => page.getByLabelText('Code reçu', { exact: true });
const field = () => page.getByLabelText('Adresse e-mail', { exact: true });
const toggle = () => page.getByRole('switch', { name: 'Par e-mail' });

describe('AlertMailCard', () => {
	let posted: Array<[string, Record<string, unknown>]>;
	let result: Result;
	/** Keeps the server's answer back until `answerHeld`. */
	let hold: boolean;
	let answerHeld: () => Promise<void>;
	beforeEach(() => {
		posted = [];
		result = { type: 'success' };
		hold = false;
		kit.refresh = async () => {};
	});

	/** `next` is what the server says of the member once an action was answered. */
	async function show(mail: MailStatus, next: MailStatus = mail, asksCode = false) {
		const view = await render(AlertMailCard, { mail, asksCode });
		kit.refresh = async () => void (await view.rerender({ mail: next }));
		view.container.querySelector('form')!.addEventListener('submit', (event) => {
			const target = event.currentTarget as HTMLFormElement;
			const given = event.submitter?.getAttribute('formaction');
			const action = new URL(given ?? target.action, target.action);
			const formData = new FormData(target);
			let cancelled = false;
			const answer = kit.submit!({ action, formData, cancel: () => (cancelled = true) });
			if (cancelled || !answer) return;
			posted.push([action.search, Object.fromEntries(formData)]);
			answerHeld = () => answer({ result, update: async () => {} });
			if (!hold) void answerHeld();
		});
		return view;
	}

	it('sends the code to the address of the account in one press, then asks for it', async () => {
		await show(OFF, WAITING);
		await button('Activer').click();
		expect(posted).toEqual([['?/mailCode', {}]]);
		await expect.element(code()).toHaveFocus();
		await expect
			.element(page.getByText(`Code envoyé à ${OWN}. Rien reçu ? Voir les indésirables.`))
			.toBeVisible();
	});

	it('turns on with the code, posted by Enter too', async () => {
		await show(WAITING, ON);
		await code().fill('012345');
		await userEvent.keyboard('{Enter}');
		expect(posted).toEqual([['?/mailOn', { code: '012345', address: OWN }]]);
		await expect.element(toggle()).toHaveFocus();
		await expect.element(toggle()).toBeChecked();
		await expect.element(page.getByText(OWN, { exact: true })).toBeVisible();
	});

	it('says why a code was refused, beside the field, and puts the member back in it', async () => {
		await show(WAITING);
		result = { type: 'failure', data: { mailError: 'Code incorrect.' } };
		await code().fill('000000');
		await button('Confirmer').click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Code incorrect.');
		await expect.element(code()).toHaveAttribute('aria-invalid', 'true');
		await expect.element(code()).toHaveAttribute('aria-describedby', 'alert-mail-said');
		await expect.element(code()).toHaveFocus();
	});

	it('keeps the reason on screen when the code ran out and its field left', async () => {
		await show(WAITING, OFF);
		result = { type: 'failure', data: { mailError: "Ce code n'est plus valable." } };
		await code().fill('000000');
		await button('Confirmer').click();
		await expect.element(button('Activer')).toHaveFocus();
		await expect.element(page.getByRole('alert')).toBeVisible();
	});

	it('sends another code to the address that is waiting, and says so', async () => {
		await show({ ...OFF, pending: OTHER });
		await button('Renvoyer un code').click();
		expect(posted).toEqual([['?/mailCode', { address: OTHER, code: '' }]]);
		await expect.element(button('Nouveau code envoyé')).toBeVisible();
	});

	it('gives up on the code', async () => {
		await show(WAITING, OFF);
		await button('Annuler').click();
		expect(posted.map(([action]) => action)).toEqual(['?/mailCancel']);
		await expect.element(button('Activer')).toHaveFocus();
	});

	it('asks for the password only once another address is one to write to', async () => {
		await show(WAITING, { ...OFF, pending: OTHER }, true);
		await button('Autre adresse').click();
		await expect.element(field()).toHaveFocus();
		result = { type: 'failure', data: { mailError: 'Une seule adresse e-mail attendue.' } };
		await field().fill('nothing');
		await button('Recevoir un code').click();
		await expect.element(page.getByRole('alert')).toBeVisible();
		await expect.element(field()).toHaveValue('nothing');

		result = { type: 'failure', data: { needsProofFor: OTHER } };
		await field().fill(OTHER);
		await button('Recevoir un code').click();
		const dialog = page.getByRole('dialog', { name: `Envoyer les alertes à ${OTHER} ?` });
		await dialog.getByLabelText('Mot de passe', { exact: true }).fill('secret');
		await expect.element(dialog.getByRole('textbox', { name: /code/i })).toBeVisible();
		const form = dialog.element().closest('form')!;
		const formData = new FormData(form);
		expect(new URL(form.action).search).toBe('?/mailCode');
		expect(formData.get('address')).toBe(OTHER);
		const answer = kit.confirm!({ action: new URL(form.action), formData, cancel: () => {} });
		await (answer as Answer)({ result: { type: 'success' }, update: async () => {} });
		await expect.element(code()).toHaveFocus();
		await expect.element(page.getByText(OTHER)).toBeVisible();
	});

	it('goes to the field and not to the switch above it when the address in use changes', async () => {
		await show(ON, { ...ON, pending: OTHER });
		await button("Changer d'adresse").click();
		await expect.element(field()).toHaveFocus();
		await field().fill(OTHER);
		await userEvent.keyboard('{Enter}');
		expect(posted).toEqual([['?/mailCode', { address: OTHER }]]);
		await expect.element(code()).toHaveFocus();
	});

	it('offers another address when the one of the account is refused', async () => {
		await show(OFF);
		result = { type: 'failure', data: { mailError: 'Adresse refusée.' } };
		await button('Activer').click();
		await expect.element(page.getByRole('alert')).toBeVisible();
		await button('Autre adresse').click();
		await expect.element(field()).toHaveFocus();
	});

	it('goes back to the code from another address', async () => {
		await show(WAITING);
		await button('Autre adresse').click();
		await button('Annuler').click();
		expect(posted).toEqual([]);
		await expect.element(code()).toHaveFocus();
	});

	it('tests the address in use, and turns it off', async () => {
		await show(ON);
		await testButton().click();
		await expect.element(page.getByText('Test envoyé')).toBeVisible();
		await toggle().click();
		expect(posted.map(([action]) => action)).toEqual(['?/mailTest', '?/mailOff']);
	});

	it('takes one action at a time', async () => {
		await show(ON);
		hold = true;
		await testButton().click();
		await toggle().click();
		await button("Changer d'adresse").click();
		expect(posted.map(([action]) => action)).toEqual(['?/mailTest']);
		await expect.element(field()).not.toBeInTheDocument();
		await answerHeld();
	});

	it.each([
		['failing', 'Dernier envoi échoué.', true],
		['stopped', "Envoi arrêté après trop d'échecs. Un test réussi le relance.", true],
		['closed', 'E-mail désactivé sur ce serveur. Envoi suspendu.', false]
	] as const)('says that sending is %s', async (state, text, canTest) => {
		await show({ ...ON, state });
		await expect.element(page.getByRole('status').filter({ hasText: text })).toBeVisible();
		await expect.element(toggle()).toBeVisible();
		expect(testButton().elements()).toHaveLength(canTest ? 1 : 0);
	});
});

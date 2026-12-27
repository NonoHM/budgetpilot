import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PushStatus } from '$lib/server/alerts/push';

type Result = { type: string; data?: unknown };
type Answer = (given: { result: Result; update: () => Promise<void> }) => Promise<void>;
const kit = vi.hoisted(() => ({
	submit: undefined as undefined | ((given: { action: URL; formData: FormData }) => Answer),
	confirm: undefined as undefined | ((given: { action: URL; formData: FormData }) => Answer),
	refresh: async (): Promise<void> => {}
}));
vi.mock('$app/navigation', () => ({ invalidateAll: () => kit.refresh() }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (element: HTMLFormElement, submit: typeof kit.submit) => {
		// The dialog's form is its own: `confirm` is what it was given to submit with.
		if (element.getAttribute('action') === '?/pushOn' && element.querySelector('[role="dialog"]'))
			kit.confirm = submit;
		else kit.submit = submit;
		element.addEventListener('submit', (event) => event.preventDefault());
	}
}));

import AlertPushCard from './AlertPushCard.svelte';

const TOPIC = 'budgetpilot-00112233445566778899aabbccddeeff';
const PROPOSED = `https://ntfy.sh/${TOPIC}`;
const OTHER = `https://ntfy.sh/budgetpilot-${'f'.repeat(32)}`;
const services: PushStatus['services'] = ['ntfy'];
const OFF: PushStatus = { on: false, proposed: PROPOSED, services };
const ON: PushStatus = {
	on: true,
	proposed: PROPOSED,
	services,
	service: 'ntfy',
	host: 'ntfy.sh',
	state: 'working'
};

const button = (name: string) => page.getByRole('button', { name, exact: true });
// Its name also holds the answer it keeps room for, hidden by a class this suite does not load.
const testButton = () => page.getByRole('button', { name: /^Envoyer un test/ });
const phone = () => page.getByRole('switch', { name: 'Par une autre app' });

describe('AlertPushCard', () => {
	let posted: Array<[string, Record<string, unknown>]>;
	let result: Result;
	/** Keeps the server's answer back until `answerHeld`. */
	let hold: boolean;
	let answerHeld: () => void;
	beforeEach(() => {
		hold = false;
		posted = [];
		result = { type: 'success' };
		kit.refresh = async () => {};
	});

	async function show(push: PushStatus, asksCode = false) {
		const view = await render(AlertPushCard, { push, asksCode });
		view.container.querySelector('form')!.addEventListener('submit', (event) => {
			const submitter = event.submitter as HTMLButtonElement;
			const action = new URL(submitter.formAction);
			const formData = new FormData(event.currentTarget as HTMLFormElement);
			posted.push([action.search, Object.fromEntries(formData)]);
			const answer = kit.submit!({ action, formData });
			answerHeld = () => void answer({ result, update: async () => {} });
			if (!hold) answerHeld();
		});
		return view;
	}

	/** What the server says to an address it would call, posted with no proof. */
	const NEEDS_PROOF = { type: 'failure', data: { needsProofFor: 'ntfy.sh' } };
	const dialog = () => page.getByRole('dialog', { name: 'Envoyer les alertes à ntfy.sh ?' });
	const password = () => dialog().getByLabelText('Mot de passe', { exact: true });

	/** Fills the dialog, submits it, and gives it the server's `answer`. */
	async function confirm(answer: Result): Promise<Record<string, unknown>> {
		await userEvent.fill(password(), 'secret');
		const form = dialog().element().closest('form')!;
		const formData = new FormData(form);
		const fields = Object.fromEntries(formData);
		await kit.confirm!({ action: new URL(form.action), formData })({
			result: answer,
			update: async () => {}
		});
		return fields;
	}

	it('turns on by the test alone, and keeps its topic on screen until told it arrived', async () => {
		const view = await show(OFF);
		await expect.element(testButton()).not.toBeInTheDocument();
		await userEvent.click(button('Configurer'));
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		// Nothing is on yet, so nothing on screen may say so.
		await expect.element(phone()).not.toBeInTheDocument();
		expect(posted).toEqual([]);

		result = NEEDS_PROOF;
		await userEvent.click(testButton());
		expect(posted).toEqual([['?/pushOn', { address: PROPOSED }]]);
		await expect.element(password()).toHaveFocus();
		await expect.element(phone()).not.toBeInTheDocument();

		result = { type: 'success' };
		kit.refresh = () => view.rerender({ push: { ...ON, proposed: OTHER } }) as Promise<void>;
		expect(await confirm({ type: 'success' })).toEqual({
			address: PROPOSED,
			currentPassword: 'secret'
		});
		await expect.element(dialog()).not.toBeInTheDocument();
		await expect.element(phone()).toHaveAttribute('aria-checked', 'true');
		await expect.element(page.getByText(/^Rien reçu/)).toBeVisible();
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		await expect.element(testButton()).toHaveFocus();
		await userEvent.click(testButton());
		expect(posted.at(-1)![0]).toBe('?/pushTest');

		await userEvent.click(button('Terminé'));
		await expect.element(page.getByText('ntfy · ntfy.sh')).toBeVisible();
		await expect.element(page.getByText(TOPIC)).not.toBeInTheDocument();
		await expect.element(testButton()).toHaveFocus();
	});

	it('keeps the setup as it was when the dialog is closed or refuses', async () => {
		await show({ on: false, proposed: null, services });
		await userEvent.click(button('Configurer'));
		result = NEEDS_PROOF;
		await userEvent.keyboard('ntfy.sh/mine{Enter}');
		await expect.element(password()).toHaveFocus();
		await confirm({ type: 'failure', data: { pushError: 'Refusé' } });
		await expect.element(dialog().getByRole('alert')).toHaveTextContent('Refusé');
		await userEvent.click(dialog().getByRole('button', { name: 'Annuler' }));
		await expect.element(dialog()).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('textbox', { name: 'Adresse du service' }))
			.toHaveValue('ntfy.sh/mine');
		await expect.element(phone()).not.toBeInTheDocument();
	});

	it.each([
		[true, 1],
		[false, 0]
	])('asks for the code only of an account that has one (%s)', async (asksCode, fields) => {
		await show(OFF, asksCode);
		await userEvent.click(button('Configurer'));
		result = NEEDS_PROOF;
		await userEvent.click(testButton());
		await expect.element(password()).toBeVisible();
		expect(dialog().getByRole('textbox', { name: /code/i }).elements()).toHaveLength(fields);
	});

	it('says what went wrong with a test, on the button it is about', async () => {
		await show(OFF);
		await userEvent.click(button('Configurer'));
		result = { type: 'failure', data: { pushError: 'Refusé' } };
		await userEvent.click(testButton());
		await expect.element(testButton()).toHaveAccessibleDescription('Refusé');
		await expect.element(phone()).not.toBeInTheDocument();
	});

	it('takes another address, by Enter too, and says under it why it is refused', async () => {
		await show(OFF);
		await userEvent.click(button('Configurer'));
		await userEvent.click(button('Autre adresse'));
		const address = page.getByRole('textbox', { name: 'Adresse du service' });
		await expect.element(address).toHaveFocus();
		result = { type: 'failure', data: { pushError: 'Refusé' } };
		await userEvent.keyboard('gotify.example.test{Enter}');
		await vi.waitFor(() =>
			expect(posted).toEqual([['?/pushOn', { address: 'gotify.example.test' }]])
		);
		await expect.element(address).toHaveAccessibleDescription('Refusé');
		await expect.element(address).toHaveValue('gotify.example.test');

		// Back one step at a time, the focus with it.
		await userEvent.click(button('Annuler'));
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		await expect.element(testButton()).toHaveFocus();
		await userEvent.click(button('Annuler'));
		await expect.element(button('Configurer')).toHaveFocus();
	});

	it('asks for the address at once where no topic can be proposed', async () => {
		await show({ on: false, proposed: null, services });
		await userEvent.click(button('Configurer'));
		await expect.element(page.getByLabelText('Adresse du service', { exact: true })).toBeVisible();
		await userEvent.click(button('Annuler'));
		await expect.element(button('Configurer')).toBeVisible();
	});

	it('turns off from the switch', async () => {
		await show(ON);
		await userEvent.click(phone());
		await vi.waitFor(() => expect(posted.at(-1)![0]).toBe('?/pushOff'));
	});

	// Turned off under a test still on its way, the answer would turn it back on.
	it('takes nothing else while a test is on its way', async () => {
		await show(ON);
		hold = true;
		await userEvent.click(testButton());
		await userEvent.click(phone());
		expect(posted.map(([action]) => action)).toEqual(['?/pushTest']);
		answerHeld();
		hold = false;
		await userEvent.click(phone());
		await vi.waitFor(() => expect(posted.at(-1)![0]).toBe('?/pushOff'));
	});

	it('keeps the address in use while another is looked at, then cancelled', async () => {
		await show(ON);
		await userEvent.click(button("Changer d'adresse"));
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		await userEvent.click(button('Annuler'));
		await expect.element(page.getByText('ntfy · ntfy.sh')).toBeVisible();
		expect(posted).toEqual([]);
	});

	it.each([
		[{ ...ON, state: 'failing' }, 'Dernier envoi échoué.', 1],
		[
			{ ...ON, state: 'stopped' },
			"Envoi arrêté après trop d'échecs. Un test réussi le relance.",
			1
		],
		// Its server is no longer allowed: a test cannot go through, only another address can.
		[{ ...ON, service: null, host: null, state: 'failing' }, 'Adresse devenue inutilisable.', 0]
	] as Array<[PushStatus, string, number]>)(
		'says when sending fails (%#)',
		async (push, said, tests) => {
			await show(push);
			await expect.element(page.getByText(said)).toBeVisible();
			await expect.element(button("Changer d'adresse")).toBeVisible();
			expect(testButton().elements()).toHaveLength(tests);
			await userEvent.click(button("Changer d'adresse"));
			await userEvent.click(button('Annuler'));
			await vi.waitFor(() =>
				expect(document.activeElement?.matches('button[formaction], [data-setup]')).toBe(true)
			);
		}
	);
});

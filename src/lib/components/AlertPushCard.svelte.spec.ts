import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PushStatus } from '$lib/server/alerts/push';

type Result = { type: string; data?: unknown };
type Answer = (given: { result: Result; update: () => Promise<void> }) => Promise<void>;
const kit = vi.hoisted(() => ({
	submit: undefined as undefined | ((given: { action: URL }) => Answer),
	refresh: async (): Promise<void> => {}
}));
vi.mock('$app/navigation', () => ({ invalidateAll: () => kit.refresh() }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (element: HTMLFormElement, submit: typeof kit.submit) => {
		kit.submit = submit;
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
	details: false,
	state: 'working'
};

const button = (name: string) => page.getByRole('button', { name, exact: true });
// Its name also holds the answer it keeps room for, hidden by a class this suite does not load.
const testButton = () => page.getByRole('button', { name: /^Envoyer un test/ });
const phone = () => page.getByRole('switch', { name: 'Sur le téléphone' });
const details = () => page.getByRole('switch', { name: 'Détail des alertes' });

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

	async function show(push: PushStatus) {
		const view = await render(AlertPushCard, { push });
		view.container.querySelector('form')!.addEventListener('submit', (event) => {
			const submitter = event.submitter as HTMLButtonElement;
			const action = new URL(submitter.formAction);
			posted.push([
				action.search,
				Object.fromEntries(new FormData(event.currentTarget as HTMLFormElement))
			]);
			const answer = kit.submit!({ action });
			answerHeld = () => void answer({ result, update: async () => {} });
			if (!hold) answerHeld();
		});
		return view;
	}

	it('turns on by the test alone, and keeps its topic on screen until told it arrived', async () => {
		const view = await show(OFF);
		await expect.element(testButton()).not.toBeInTheDocument();
		await userEvent.click(button('Configurer'));
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		// Nothing is on yet, so nothing on screen may say so.
		await expect.element(phone()).not.toBeInTheDocument();
		expect(posted).toEqual([]);

		kit.refresh = () => view.rerender({ push: { ...ON, proposed: OTHER } }) as Promise<void>;
		await userEvent.click(testButton());
		expect(posted).toEqual([['?/pushOn', { address: PROPOSED }]]);
		await expect.element(phone()).toHaveAttribute('aria-checked', 'true');
		await expect.element(page.getByText(/^Rien reçu/)).toBeVisible();
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		await expect.element(testButton()).toHaveFocus();
		await userEvent.click(testButton());
		expect(posted.at(-1)![0]).toBe('?/pushTest');

		await userEvent.click(button('Terminé'));
		await expect.element(page.getByText('ntfy · ntfy.sh')).toBeVisible();
		await expect.element(page.getByText(TOPIC)).not.toBeInTheDocument();
		await expect.element(details()).toHaveAttribute('aria-checked', 'false');
		await expect.element(testButton()).toHaveFocus();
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

	it('posts the details as shown, and turns off from the switch', async () => {
		await show(ON);
		await userEvent.click(details());
		await vi.waitFor(() => expect(posted).toEqual([['?/pushDetails', { details: 'on' }]]));
		await userEvent.click(details());
		await vi.waitFor(() => expect(posted.at(-1)).toEqual(['?/pushDetails', {}]));
		await userEvent.click(phone());
		await vi.waitFor(() => expect(posted.at(-1)![0]).toBe('?/pushOff'));
	});

	it('forgets the choice of details with the address', async () => {
		const view = await show({ ...ON, details: true });
		await expect.element(details()).toHaveAttribute('aria-checked', 'true');
		kit.refresh = () => view.rerender({ push: OFF }) as Promise<void>;
		await userEvent.click(phone());
		await expect.element(button('Configurer')).toBeVisible();
		await view.rerender({ push: ON });
		await expect.element(details()).toHaveAttribute('aria-checked', 'false');
	});

	// Turned off under a test still on its way, the answer would turn it back on.
	it('takes nothing else while a test is on its way', async () => {
		await show(ON);
		hold = true;
		await userEvent.click(testButton());
		await userEvent.click(phone());
		await userEvent.click(details());
		expect(posted.map(([action]) => action)).toEqual(['?/pushTest']);
		await expect.element(details()).toHaveAttribute('aria-checked', 'false');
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
		[
			{ ...ON, service: null, host: null, state: 'failing' },
			"Adresse inutilisable. Changer d'adresse.",
			0
		]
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

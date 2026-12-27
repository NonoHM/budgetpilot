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
const OFF: PushStatus = { on: false, proposed: PROPOSED };
const ON: PushStatus = {
	on: true,
	proposed: PROPOSED,
	service: 'ntfy',
	host: 'ntfy.sh',
	details: false,
	state: 'working'
};

const button = (name: string) => page.getByRole('button', { name, exact: true });
// Its name also holds the answer it keeps room for, hidden by a class this suite does not load.
const testButton = () => page.getByRole('button', { name: /^Envoyer un essai/ });
const phone = () => page.getByRole('switch', { name: 'Sur le téléphone' });
const details = () => page.getByRole('switch', { name: 'Détail des alertes' });

describe('AlertPushCard', () => {
	let posted: Array<[string, Record<string, unknown>]>;
	let result: Result;
	beforeEach(() => {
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
			void kit.submit!({ action })({ result, update: async () => {} });
		});
		return view;
	}

	it('sends nothing on the switch alone: a topic to follow, then the test turns it on', async () => {
		const view = await show(OFF);
		await expect.element(testButton()).not.toBeInTheDocument();
		await userEvent.click(phone());
		await expect.element(page.getByText(TOPIC)).toBeVisible();
		await expect.element(details()).not.toBeInTheDocument();
		expect(posted).toEqual([]);

		kit.refresh = () => view.rerender({ push: ON }) as Promise<void>;
		await userEvent.click(testButton());
		expect(posted).toEqual([['?/pushOn', { address: PROPOSED }]]);
		await expect.element(page.getByText('ntfy · ntfy.sh')).toBeVisible();
		await expect.element(page.getByText(TOPIC)).not.toBeInTheDocument();
		await expect.element(details()).toHaveAttribute('aria-checked', 'false');
		// The button pressed went with its block: the focus must not fall back to the page.
		await vi.waitFor(() =>
			expect(document.activeElement?.getAttribute('formaction')).toBe('?/pushTest')
		);
	});

	it('takes another address, by Enter too, and says under it why it is refused', async () => {
		await show(OFF);
		await userEvent.click(phone());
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
	});

	it('asks for the address at once where no topic can be proposed', async () => {
		await show({ on: false, proposed: null });
		await userEvent.click(phone());
		await expect.element(page.getByLabelText('Adresse du service', { exact: true })).toBeVisible();
		await expect.element(button('Autre adresse')).not.toBeInTheDocument();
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
		[{ ...ON, state: 'stopped' }, "Envoi arrêté : trop d'échecs.", 1],
		// Its server is no longer allowed: a test cannot go through, only another address can.
		[
			{ ...ON, service: null, host: null, state: 'failing' },
			"Ce service n'est plus autorisé sur ce serveur.",
			0
		]
	] as Array<[PushStatus, string, number]>)(
		'says when sending fails (%#)',
		async (push, said, tests) => {
			await show(push);
			await expect.element(page.getByText(said)).toBeVisible();
			await expect.element(button("Changer d'adresse")).toBeVisible();
			expect(testButton().elements()).toHaveLength(tests);
		}
	);
});

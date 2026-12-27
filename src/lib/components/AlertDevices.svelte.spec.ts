import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PushSupport } from '$lib/browserPush';
import type { BrowserStatus } from '$lib/server/alerts/push';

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
/** The browser: what it allows, what it holds, and what it answers when asked. */
const browser = vi.hoisted(() => ({
	support: 'ready' as PushSupport,
	subscribed: false,
	answer: async (): Promise<string | null> => null,
	keys: [] as string[]
}));
vi.mock('$lib/browserPush', () => ({
	pushSupport: () => browser.support,
	isSubscribed: async () => browser.subscribed,
	subscribe: async (key: string) => {
		browser.keys.push(key);
		const given = await browser.answer();
		browser.subscribed = given !== null;
		return given;
	},
	unsubscribe: async () => {
		browser.subscribed = false;
	}
}));

import AlertDevices from './AlertDevices.svelte';

const NONE: BrowserStatus = { key: 'KEY', devices: [] };
const HERE = {
	id: 'here',
	browser: 'firefox',
	os: 'linux',
	createdAt: new Date('2026-12-01T10:00:00.000Z'),
	isCurrent: true,
	failing: false
} as const;
const PHONE = {
	id: 'phone',
	browser: 'chrome',
	os: 'android',
	createdAt: new Date('2026-12-03T10:00:00.000Z'),
	isCurrent: false,
	failing: false
} as const;

const turnOn = () => page.getByRole('button', { name: 'Activer', exact: true });
const here = () => page.getByRole('switch', { name: 'Sur cet appareil' });

describe('AlertDevices', () => {
	let posted: Array<[string, Record<string, unknown>]>;
	let result: Result;
	beforeEach(() => {
		posted = [];
		result = { type: 'success' };
		kit.refresh = async () => {};
		Object.assign(browser, { support: 'ready', subscribed: false, keys: [] });
		browser.answer = async () => 'SUBSCRIPTION';
	});

	async function show(status: BrowserStatus) {
		const view = await render(AlertDevices, { browser: status });
		view.container.querySelector('form')!.addEventListener('submit', (event) => {
			const submitter = event.submitter as HTMLButtonElement;
			const form = event.currentTarget as HTMLFormElement;
			const action = new URL(submitter.getAttribute('formaction') ?? form.action, form.action);
			posted.push([action.search, Object.fromEntries(new FormData(form))]);
			void kit.submit!({ action })({ result, update: async () => {} });
		});
		return view;
	}

	it('turns this browser on with one press, and says that a test is on its way', async () => {
		const view = await show(NONE);
		await expect.element(here()).not.toBeInTheDocument();
		kit.refresh = () =>
			view.rerender({ browser: { key: 'KEY', devices: [HERE] } }) as Promise<void>;
		await userEvent.click(turnOn());
		await expect.element(here()).toHaveAttribute('aria-checked', 'true');
		expect(browser.keys).toEqual(['KEY']);
		expect(posted).toEqual([['?/deviceOn', { subscription: 'SUBSCRIPTION', device: '' }]]);
		await expect.element(page.getByRole('status')).toMatchTextContent(/^Test envoyé\./);
		await expect.element(here()).toHaveFocus();
		await expect.element(turnOn()).not.toBeInTheDocument();
	});

	it('posts nothing when the member does not allow it, and lets them try again', async () => {
		await show(NONE);
		browser.answer = async () => null;
		await userEvent.click(turnOn());
		await expect
			.element(page.getByRole('alert'))
			.toMatchTextContent(/^Autorisation non accordée\. Réessayer/);
		expect(posted).toEqual([]);
		await expect.element(turnOn()).toBeEnabled();
	});

	it('says that the browser refused, and what the server answered', async () => {
		await show(NONE);
		browser.answer = async () => {
			throw new Error('no push service');
		};
		await userEvent.click(turnOn());
		await expect
			.element(page.getByRole('alert'))
			.toMatchTextContent(/^Activation refusée par le navigateur/);

		browser.answer = async () => 'SUBSCRIPTION';
		result = { type: 'failure', data: { deviceError: 'Refusé' } };
		await userEvent.click(turnOn());
		await expect.element(page.getByRole('alert')).toHaveTextContent('Refusé');
		await expect.element(turnOn()).toHaveAccessibleDescription('Refusé');
		// Nobody writes to a subscription the server did not keep.
		expect(browser.subscribed).toBe(false);
	});

	it.each([
		['insecure', /^Nécessite une adresse en HTTPS/],
		['install', /écran d'accueil/],
		['blocked', /^Notifications bloquées/],
		['unsupported', /^Pas disponible/]
	] as Array<[PushSupport, RegExp]>)(
		'gives the reason in place of the button: %s',
		async (support, said) => {
			browser.support = support;
			await show(NONE);
			await expect.element(page.getByRole('status')).toMatchTextContent(said);
			await expect.element(turnOn()).not.toBeInTheDocument();
		}
	);

	it('notices what the browser settings allow on the way back', async () => {
		browser.support = 'blocked';
		await show(NONE);
		await expect.element(turnOn()).not.toBeInTheDocument();
		browser.support = 'ready';
		window.dispatchEvent(new Event('focus'));
		await expect.element(turnOn()).toBeVisible();
	});

	it('is off when the browser forgot it, whatever the server holds', async () => {
		await show({ key: 'KEY', devices: [HERE] });
		await expect.element(turnOn()).toBeVisible();
		await expect.element(here()).not.toBeInTheDocument();
	});

	it('turns this browser off, in the browser too', async () => {
		browser.subscribed = true;
		const view = await show({ key: 'KEY', devices: [HERE] });
		kit.refresh = () => view.rerender({ browser: NONE }) as Promise<void>;
		await userEvent.click(here());
		await expect.element(turnOn()).toHaveFocus();
		// The switch itself says it.
		await expect.element(page.getByRole('status')).not.toBeInTheDocument();
		expect(posted).toEqual([['?/deviceOff', { subscription: '', device: 'here' }]]);
		expect(browser.subscribed).toBe(false);
	});

	it('says which ones the last message did not reach', async () => {
		browser.subscribed = true;
		await show({
			key: 'KEY',
			devices: [
				{ ...HERE, failing: true },
				{ ...PHONE, failing: true }
			]
		});
		await expect.element(page.getByRole('status')).toHaveTextContent('Dernier envoi échoué.');
		await expect.element(page.getByRole('listitem')).toMatchTextContent('Dernier envoi échoué.');
		await expect.element(page.getByText(/^Depuis/)).not.toBeInTheDocument();
	});

	it('lets one be removed while the browser waits for an answer', async () => {
		browser.answer = () => new Promise(() => {});
		await show({ key: 'KEY', devices: [PHONE] });
		await userEvent.click(turnOn());
		await userEvent.click(page.getByRole('button', { name: 'Retirer Chrome sur Android' }));
		await expect
			.poll(() => posted)
			.toEqual([['?/deviceOff', { subscription: '', device: 'phone' }]]);
	});

	it('lists the others and removes one, leaving this one alone', async () => {
		browser.subscribed = true;
		const view = await show({ key: 'KEY', devices: [HERE, PHONE] });
		await expect.element(page.getByRole('listitem')).toMatchTextContent('Chrome sur Android');
		await expect.element(page.getByRole('list', { name: 'Autres appareils' })).toBeVisible();
		await expect.element(page.getByText('Depuis le 3 déc.')).toBeVisible();
		kit.refresh = () =>
			view.rerender({ browser: { key: 'KEY', devices: [HERE] } }) as Promise<void>;
		await userEvent.click(page.getByRole('button', { name: 'Retirer Chrome sur Android' }));
		await expect.element(page.getByRole('listitem')).not.toBeInTheDocument();
		await expect.element(page.getByRole('status')).toHaveTextContent('Appareil retiré.');
		expect(posted).toEqual([['?/deviceOff', { subscription: '', device: 'phone' }]]);
		expect(browser.subscribed).toBe(true);
		await expect.element(here()).toHaveFocus();
	});
});

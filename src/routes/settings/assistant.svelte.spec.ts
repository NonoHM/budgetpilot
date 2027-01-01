import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import type { PageData } from './$types';

const kept = vi.hoisted(() => ({
	opened: vi.fn(),
	keepChoice: vi.fn(async (_use: string, _host: string | null) => true)
}));
vi.mock('$lib/assistant/access', () => ({
	getAssistantOpener: () => kept.opened,
	keepChoice: kept.keepChoice
}));

import Page from './+page.svelte';

/** The member's own switch (#1575): the operator's is in the configuration. */
const data = (assistant?: { state: string; host: string | null }) =>
	({
		view: 'preferences',
		account: { email: 'demo@example.com', role: 'USER' },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: { authMode: 'locale', runtime: 'local', version: '1.2.3' },
		sessions: [],
		securityActivity: [],
		exportAccounts: [],
		todayIso: '2026-12-28',
		lists: null,
		missingReceipts: { sizes: [], transactionIds: [] },
		...(assistant && { assistant })
	}) as unknown as PageData;
const show = (assistant?: { state: string; host: string | null }) =>
	render(Page, { params: {}, data: data(assistant), form: null });
const toggle = () => page.getByRole('switch', { name: 'Assistant IA' });

beforeEach(() => void kept.keepChoice.mockClear());
afterEach(() => void kept.opened.mockClear());

describe('the assistant in the settings', () => {
	it('is not mentioned where the server has none', async () => {
		await show();
		await expect.element(toggle()).not.toBeInTheDocument();
	});

	it('goes off at once, whatever the AI', async () => {
		await show({ state: 'on', host: 'ai.example.com' });
		await expect.element(toggle()).toBeChecked();
		await toggle().click();
		expect(kept.keepChoice).toHaveBeenCalledExactlyOnceWith('off', 'ai.example.com');
		expect(kept.opened).not.toHaveBeenCalled();
	});

	it('comes back at once when the AI is on this server', async () => {
		await show({ state: 'off', host: null });
		await toggle().click();
		expect(kept.keepChoice).toHaveBeenCalledExactlyOnceWith('on', null);
	});

	it('asks again first when the AI runs elsewhere, and stays off until then', async () => {
		await show({ state: 'off', host: 'ai.example.com' });
		await toggle().click();
		expect(kept.opened).toHaveBeenCalledOnce();
		expect(kept.keepChoice).not.toHaveBeenCalled();
		await expect.element(toggle()).not.toBeChecked();
	});

	it('says that the choice was not kept, and shows the one in force', async () => {
		kept.keepChoice.mockResolvedValueOnce(false);
		await show({ state: 'on', host: null });
		await toggle().click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Choix non enregistré.');
		await expect.element(toggle()).toBeChecked();
	});
});

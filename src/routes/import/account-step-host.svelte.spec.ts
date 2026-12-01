import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { clearPendingDesignation } from '$lib/import/pendingDesignation.svelte';

const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

import Page from './+page.svelte';
import type { PageData } from './$types';

/**
 * #1369: on `/import` the plain account question is the full-screen `AccountStep` the designation
 * screen asks it with (#1290, ADR #1206), not a dropdown under a red banner naming « this bank ».
 *
 * Scope: the PLAIN ask only. A remembered answer arrives chosen (`remembered-account` spec) and the
 * currency refusal keeps its row (`currency-refusal-account` spec); both are left as they were.
 */

const offer = (fileNamesAccount: boolean) => ({
	options: [
		{ id: 'acc-courant', name: 'BP · Compte courant', discriminant: '4417', transactionCount: 128 },
		{ id: 'acc-livret', name: 'BP · Livret A', discriminant: '9032', transactionCount: 12 }
	],
	resolution: { rank: 3, kind: 'unknown', fileNamesAccount },
	prefillName: '',
	memory: null,
	chosenId: null
});

const DATA: PageData = { user: null, correction: null } as unknown as PageData;

async function mount(width: number, fileNamesAccount = false) {
	const form = { error: m.import_account_error_ambiguous_auto(), account: offer(fileNamesAccount) };
	const rendered = await render(Page, { data: DATA, form: form as never });
	const sections = rendered.container.querySelectorAll('main > section');
	return (width >= 1024 ? sections[0] : sections[1]) as HTMLElement;
}

async function chooseAndSubmit(section: HTMLElement) {
	const input = section.querySelector('input[type=file]') as HTMLInputElement;
	await userEvent.upload(input, new File(['a,b\n1,2\n'], 'releve.csv', { type: 'text/csv' }));
	await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
}

const step = () => document.querySelector('[data-testid="account-step"]');
const requests = () => vi.mocked(fetch).mock.calls;
const postedAccount = (call: number) =>
	(requests()[call]?.[1]?.body as FormData | undefined)?.get('accountId') ?? null;

beforeEach(() => {
	clearPendingDesignation();
	vi.clearAllMocks();
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(
					JSON.stringify({ type: 'failure', status: 400, data: '[{"error":1},"Refusé"]' }),
					{ status: 400 }
				)
		)
	);
});

describe('/import asks the account as a full-screen step', () => {
	for (const width of [390, 1280]) {
		it(`opens the step, with the file's reason and no banner, at ${width}`, async () => {
			// SEPARATES: « the question is its own step » FROM « a row under a red banner ».
			await page.viewport(width, width < 1024 ? 844 : 800);
			const section = await mount(width);
			await chooseAndSubmit(section);

			await expect.poll(step).not.toBeNull();
			await expect
				.element(page.getByRole('heading', { name: m.import_account_step_title() }))
				.toBeVisible();
			await expect
				.element(page.getByTestId('account-step').getByText(m.import_account_hint_no_identifier()))
				.toBeVisible();
			// The page behind is hidden, banner included: no error colour before the member fails.
			expect(section.offsetParent).toBeNull();
		});
	}

	it('says the file carries a number none of the accounts holds, never « this bank »', async () => {
		// SEPARATES: the two `unknown` reasons, read from the resolution, FROM one bank sentence.
		await page.viewport(1280, 800);
		const section = await mount(1280, true);
		await chooseAndSubmit(section);

		await expect
			.element(page.getByTestId('account-step').getByText(m.import_account_hint_new_identifier()))
			.toBeVisible();
		expect(document.body.textContent).not.toContain(m.import_account_error_ambiguous_auto());
	});

	it('carries the press on: one tap on an account posts it', async () => {
		// SEPARATES: « the answer imports » FROM « the answer fills a row the member must press
		// Import under again » (4 taps to 2, as on the designation screen).
		await page.viewport(390, 844);
		const section = await mount(390);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		expect(requests()).toHaveLength(1);

		await userEvent.click(page.getByRole('option').nth(1).element() as HTMLElement);

		await expect.poll(() => requests().length).toBe(2);
		expect(postedAccount(1)).toBe('acc-livret');
		expect(step()).toBeNull();
	});

	it('Back answers nothing and shows no error; Import then reopens the step without posting', async () => {
		// SEPARATES: Back FROM a choice, and the unanswered press FROM a round trip.
		await page.viewport(1280, 800);
		const section = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();

		await userEvent.click(page.getByRole('button', { name: m.import_columns_back(), exact: true }));
		expect(step()).toBeNull();
		expect(document.body.textContent).not.toContain(m.import_account_error_ambiguous_auto());

		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		await expect.poll(step).not.toBeNull();
		expect(requests()).toHaveLength(1);
	});
});

describe('« New account » from the step', () => {
	it('opens the create sheet, on a plain ask with no currency refusal', async () => {
		// SEPARATES: « the footer opens the sheet » FROM « it closes the step onto nothing », which
		// is what the page did while the sheet was mounted only on the currency refusal.
		await page.viewport(1280, 800);
		const section = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();

		await userEvent.click(
			page.getByTestId('account-step').getByRole('button', { name: m.import_account_new() })
		);

		await expect.element(page.getByLabelText(m.import_account_create_field())).toBeVisible();
	});
});

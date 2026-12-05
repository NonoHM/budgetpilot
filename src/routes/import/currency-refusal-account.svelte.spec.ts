import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { refusalLabel } from '$lib/i18n/refusalLabel';
import { clearPendingDesignation } from '$lib/import/pendingDesignation.svelte';
import { takePendingCollision } from '$lib/import/pendingCollision.svelte';

const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

import Page from './+page.svelte';
import type { PageData } from './$types';

/**
 * #600, THE WAY FORWARD AFTER THE CURRENCY REFUSAL, on the page's side.
 *
 * The server answers a file declaring EUR, filed into a USD account, with the refusal AND the
 * account question (`+page.server.ts`'s `currency` rung), and without the refused account in the
 * answers it keeps. What is measured here is the page's half: the question is asked with the
 * sentence that asks for it (as the step's reason since #1376), and it reopens UNANSWERED rather
 * than still showing the account just refused. MEASURED by a browser walk before this: the row came back reading « Compte, Checking
 * USD », so a user pressing Import again posted the refused account and met the same refusal.
 */

const KEY = 'b'.repeat(64);
const DATA: PageData = { user: null, correction: null } as unknown as PageData;

const ACCOUNT_OFFER = {
	options: [
		{
			id: 'acc-courant',
			name: 'Compte courant',
			discriminant: null,
			transactionCount: 12,
			currency: 'EUR'
		},
		{
			id: 'acc-usd',
			name: 'Checking USD',
			discriminant: null,
			transactionCount: 3,
			currency: 'USD'
		}
	],
	resolution: { rank: 3, kind: 'unknown', fileNamesAccount: false },
	prefillName: 'CSV',
	memory: null,
	chosenId: null
};

const answers = (accountId: string | null) => ({
	key: KEY,
	accountId,
	dateOrder: null,
	accountColumnAnswers: []
});

/** The account question, first asked. */
const ACCOUNT_ASKED = {
	error: m.import_account_error_ambiguous_auto(),
	account: ACCOUNT_OFFER,
	answers: answers(null)
};

/** The server's reply to the USD answer: refused, the question back, the account not kept. */
const CURRENCY_REFUSED = {
	error: refusalLabel({ code: 'declared-currency-mismatch', declared: 'EUR', destination: 'USD' }),
	account: { ...ACCOUNT_OFFER, declaredCurrency: 'EUR' },
	answers: answers(null)
};

const file = () => new File([`date,label,amount,currency\n`], 'releve.csv', { type: 'text/csv' });

const posted = (section: HTMLElement, name: string) =>
	[...section.querySelectorAll(`form input[name="${name}"]`)].map(
		(input) => (input as HTMLInputElement).value
	);

beforeEach(() => {
	clearPendingDesignation();
	takePendingCollision();
	vi.clearAllMocks();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** An action failure as `enhance` reads it, so the posted press settles inside the test. */
const refusedReply = () =>
	new Response(JSON.stringify({ type: 'failure', status: 400, data: '[{"error":1},"Refusé"]' }), {
		status: 400
	});
const step = () => document.querySelector('[data-testid="account-step"]');
const alerts = () => document.querySelectorAll('[role="alert"]').length;
/** The muted state of each option's name in the open list, keyed by its accessible name's head. */
const nameClass = (root: ParentNode, label: RegExp) =>
	[...root.querySelectorAll('[role="option"]')]
		.find((option) => label.test(option.getAttribute('aria-label') ?? ''))
		?.querySelector(':scope > span > span')?.className;

/** Uploads, answers the step with the USD account, and lands on the server's currency refusal. */
async function refusedAt(width: number) {
	await page.viewport(width, width < 1024 ? 844 : 800);
	const rendered = await render(Page, { data: DATA, form: ACCOUNT_ASKED as never });
	const section = rendered.container.querySelectorAll('main > section')[
		width >= 1024 ? 0 : 1
	] as HTMLElement;
	await userEvent.upload(section.querySelector('input[type=file]') as HTMLInputElement, file());
	await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
	await userEvent.click(page.getByRole('option', { name: /Checking USD/ }).element());
	// The calibration: the USD answer is what the page posted, so the step closed on it.
	expect(posted(section, 'accountId')).toEqual(['acc-usd']);
	expect(step()).toBeNull();
	await rendered.rerender({ data: DATA, form: CURRENCY_REFUSED as never });
	return section;
}

/**
 * #1376: THE CURRENCY REFUSAL ASKS AS A STEP, as the plain ask does since #1369 (owner, 2026-11-06:
 * a blocking question is a full-screen step). The refusal sentence is the step's reason line and
 * the red banner is gone; the step's list mutes the accounts the declared currency rules out.
 */
describe('#1376: after the currency refusal, the account is asked as the full-screen step', () => {
	for (const width of [390, 1280]) {
		it(`opens the step with the refusal as its reason and no banner, at ${width}`, async () => {
			// SEPARATES: « the refusal asks as a step » FROM « a row under a red banner » (the break:
			// the step's condition still excluding `declaredCurrency`).
			const section = await refusedAt(width);
			await expect.poll(step).not.toBeNull();
			// The reason compared WHOLE, so a doubled tail or a generic hint both fail.
			expect(
				[...(step()?.querySelectorAll('h1 + p') ?? [])].map((line) => line.textContent?.trim())
			).toEqual([CURRENCY_REFUSED.error]);
			// SEPARATES: « the refusal reaches a screen reader with the focused heading » FROM « it was
			// announced by the banner's role=alert and is now silent text under the heading ».
			const heading = step()?.querySelector('h1');
			expect(document.activeElement).toBe(heading);
			expect(
				document
					.getElementById(heading?.getAttribute('aria-describedby') ?? '')
					?.textContent?.trim()
			).toBe(CURRENCY_REFUSED.error);
			// The page behind is hidden; and no alert anywhere, the step included.
			expect(section.offsetParent).toBeNull();
			expect(alerts()).toBe(0);
		});
	}

	it('mutes, in the step, the account the declared currency rules out', async () => {
		// SEPARATES: « the step is handed the refusal's currency » FROM « every account reads alike »
		// (the break: `declaredCurrency` not passed to `AccountStep`). The EUR line is the calibration.
		await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		expect(nameClass(step()!, /^Compte courant, EUR,/)).toContain('text-zinc-900');
		expect(nameClass(step()!, /^Checking USD, USD,/)).toContain('text-zinc-500');
	});

	it('reopens unanswered: nothing marked, the refused account not posted', async () => {
		// SEPARATES: « reopened unanswered » FROM « still holding the refused account », which posts
		// it again and meets the same refusal.
		const section = await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		expect(step()?.querySelectorAll('[role="option"][aria-selected="true"]').length).toBe(0);
		expect(step()?.querySelectorAll('[role="option"]').length).toBe(2);
		expect(posted(section, 'accountId')).toEqual(['']);
	});

	/** The row's hint, the sentence `aria-describedby` points at, compared whole. */
	const rowHint = (section: HTMLElement) => {
		const id = section
			.querySelector('[data-testid="import-account-question"] button')
			?.getAttribute('aria-describedby');
		return id ? document.getElementById(id)?.textContent?.trim() : undefined;
	};

	it('Back leaves the row carrying the refusal sentence, still with no banner', async () => {
		// SEPARATES: « the sentence moves to the row's hint » FROM « it is lost with the banner ».
		const section = await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(page.getByRole('button', { name: m.import_heading(), exact: true }));
		expect(step()).toBeNull();
		expect(rowHint(section)).toBe(CURRENCY_REFUSED.error);
		expect(alerts()).toBe(0);
	});

	it('Back at 390: the row and the form stay inside the viewport', async () => {
		// SEPARATES: « the long refusal sentence truncates inside the row » FROM « it widens the
		// form's grid track past the screen », which the walk measured: Import 432 px wide at 390.
		const section = await refusedAt(390);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(page.getByRole('button', { name: m.import_heading(), exact: true }));
		const submit = section.querySelector('button[type=submit]') as HTMLElement;
		const row = section.querySelector('[data-testid="import-account-question"]') as HTMLElement;
		// Calibration: both laid out, so a zero width cannot pass for « inside ».
		expect(submit.getBoundingClientRect().width).toBeGreaterThan(200);
		expect(submit.getBoundingClientRect().right).toBeLessThanOrEqual(390);
		expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(390);
	});

	it('a tap on an account the refusal rules out posts nothing and keeps the step', async () => {
		// SEPARATES: « the step refuses locally what the server already refused » FROM « one tap
		// re-posts the refused account » (contradiction pass F1: a round trip back to the same step,
		// reading as nothing happening). The EUR tap after it is the calibration: it does post.
		await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		const fetchSpy = vi.fn(async () => refusedReply());
		vi.stubGlobal('fetch', fetchSpy);
		await userEvent.click(page.getByRole('option', { name: /Checking USD/ }).element());
		expect(step()).not.toBeNull();
		expect(fetchSpy).toHaveBeenCalledTimes(0);
		// SEPARATES the step's own guard FROM the press guard behind it, which also posts nothing but
		// first takes the account as the answer, so the step comes back marking USD « Your current
		// answer » (break B6, green on the count alone).
		await expect
			.poll(() => step()?.querySelectorAll('[role="option"][aria-selected="true"]').length)
			.toBe(0);
		await userEvent.click(page.getByRole('option', { name: /Compte courant/ }).element());
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
	});

	it('after Back, the ruled-out account on the row keeps the sentence and Import asks again', async () => {
		// SEPARATES: « the refusal stands while the row holds an account it rules out » FROM « every
		// trace of it gone over a row reading ok » (contradiction pass F2), and the press FROM a round
		// trip to the same refusal.
		const section = await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(page.getByRole('button', { name: m.import_heading(), exact: true }));
		await userEvent.click(
			section.querySelector('[data-testid="import-account-question"] button') as HTMLElement
		);
		await userEvent.click(page.getByRole('option', { name: /Checking USD/ }).element());
		expect(posted(section, 'accountId')).toEqual(['acc-usd']);
		expect(rowHint(section)).toBe(CURRENCY_REFUSED.error);

		const fetchSpy = vi.fn(async () => refusedReply());
		vi.stubGlobal('fetch', fetchSpy);
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		await expect.poll(step).not.toBeNull();
		expect(fetchSpy).toHaveBeenCalledTimes(0);
	});
});

/**
 * #741, THE REFUSAL'S WAY FORWARD. A user holding no account in the declared currency was told
 * « Choisissez un compte en EUR » over a panel that could not produce one. « Nouveau compte » is
 * offered on the refusal; since #1376 from the step the refusal opens.
 */
describe('#741: « Nouveau compte » on the currency refusal', () => {
	/** The footer actions in the open list, counted by their visible name. */
	const footerActions = (root: ParentNode) =>
		[...root.querySelectorAll('button')].filter(
			(button) => button.textContent?.trim() === m.import_account_new()
		);

	it('is absent from the plain account question row', async () => {
		// SEPARATES: « the row's footer belongs to the refusal state » FROM « always shown » (the
		// break: `allowCreate` true on the row). The options are counted beside it.
		await page.viewport(1280, 800);
		const rendered = await render(Page, { data: DATA, form: ACCOUNT_ASKED as never });
		const section = rendered.container.querySelectorAll('main > section')[0] as HTMLElement;
		await userEvent.upload(section.querySelector('input[type=file]') as HTMLInputElement, file());
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		await userEvent.click(page.getByRole('button', { name: m.import_heading(), exact: true }));
		await userEvent.click(
			section.querySelector('[data-testid="import-account-question"] button') as HTMLElement
		);
		const panel = section.querySelector('[data-testid="account-panel"]') as HTMLElement;
		expect(panel.querySelectorAll('[role="option"]').length).toBe(2);
		expect(footerActions(panel).length).toBe(0);
	});

	it('creates the account in the declared currency from the step, and posts it', async () => {
		const section = await refusedAt(1280);
		await expect.poll(step).not.toBeNull();
		expect(footerActions(step()!).length).toBe(1);
		const created = {
			id: 'acc-new',
			name: 'Compte joint',
			discriminant: null,
			transactionCount: 0,
			currency: 'EUR'
		};
		const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ account: created })));
		vi.stubGlobal('fetch', fetchSpy);

		await userEvent.click(footerActions(step()!)[0] as HTMLElement);
		// The one line the sheet gains, compared WHOLE.
		expect(
			[...document.querySelectorAll('[role="dialog"] p')].map((line) => line.textContent?.trim())
		).toContain(m.import_account_create_currency({ currency: 'EUR' }));
		await userEvent.fill(page.getByLabelText(m.import_account_create_field()), 'Compte joint');
		await userEvent.click(page.getByRole('button', { name: m.import_account_create_submit() }));

		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
		const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, { body: FormData }];
		// SEPARATES: « the refusal's own currency is posted » FROM « created in the default ».
		expect({
			url: String(url).endsWith('/import/accounts'),
			name: init.body.get('name'),
			currency: init.body.get('currency'),
			file: (init.body.get('csvFile') as File | null)?.name
		}).toStrictEqual({ url: true, name: 'Compte joint', currency: 'EUR', file: 'releve.csv' });
		// From the step the creation answers the question and the press carries on (#1369).
		const [, importInit] = fetchSpy.mock.calls[1] as unknown as [string, { body: FormData }];
		expect(importInit.body.get('accountId')).toBe('acc-new');
		expect(posted(section, 'accountId')).toEqual(['acc-new']);
	});
});

/**
 * #1560: a file declaring ONE currency, whose identifier no account holds, is asked #599's question
 * with « Nouveau compte ». The account it creates must be in the file's currency: created in the
 * base, the next press is refused (#600) and the identifier is then taken by the wrong account.
 */
describe('#1560: « Nouveau compte » on the #599 question takes the file currency', () => {
	const ASKED_NEW = {
		...ACCOUNT_ASKED,
		error: m.import_account_error_required(),
		account: { ...ACCOUNT_OFFER, allowCreate: true, fileCurrency: 'GBP' }
	};

	it('says the currency in the sheet and posts it', async () => {
		await page.viewport(1280, 800);
		const rendered = await render(Page, { data: DATA, form: ASKED_NEW as never });
		const section = rendered.container.querySelectorAll('main > section')[0] as HTMLElement;
		await userEvent.upload(section.querySelector('input[type=file]') as HTMLInputElement, file());
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		await expect.poll(step).not.toBeNull();
		const created = {
			id: 'acc-gbp',
			name: 'Current GBP',
			discriminant: null,
			transactionCount: 0,
			currency: 'GBP'
		};
		const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ account: created })));
		vi.stubGlobal('fetch', fetchSpy);

		const create = [...step()!.querySelectorAll('button')].find(
			(button) => button.textContent?.trim() === m.import_account_new()
		);
		await userEvent.click(create as HTMLElement);
		expect(
			[...document.querySelectorAll('[role="dialog"] p')].map((line) => line.textContent?.trim())
		).toContain(m.import_account_create_currency({ currency: 'GBP' }));
		await userEvent.fill(page.getByLabelText(m.import_account_create_field()), 'Current GBP');
		await userEvent.click(page.getByRole('button', { name: m.import_account_create_submit() }));

		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
		const [, init] = fetchSpy.mock.calls[0] as unknown as [string, { body: FormData }];
		// SEPARATES: « created in the file's currency » FROM « created in the base, then refused ».
		expect(init.body.get('currency')).toBe('GBP');
	});
});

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
 * #476: the account question, on the host it had never appeared on.
 *
 * A recognised file whose bank the user holds two accounts for was refused with a sentence naming
 * the designation screen. That screen does not open for a recognised file and `/import/columns`
 * bounces a direct visit, so the import could not be completed at all. The refusal now carries the
 * control that answers it.
 *
 * `AccountRow` and `AccountPicker` are registered briques with their own batteries, so what is
 * measured here is the HOST: whether the question renders beside the refusal, whether the answer
 * reaches the request, whether it survives the mount this page renders twice, and whether it stops
 * describing a file the user has since replaced. The last two times a component landed on a new host
 * in this repository the defect was in the host rather than in the component.
 */

const OFFER = {
	options: [
		{ id: 'acc-courant', name: 'BP · Compte courant', discriminant: '4417', transactionCount: 128 },
		{ id: 'acc-livret', name: 'BP · Livret A', discriminant: '9032', transactionCount: 12 }
	],
	resolution: { rank: 3, kind: 'unknown', fileNamesAccount: false },
	prefillName: 'Banque Populaire',
	memory: null,
	chosenId: null
};

const DATA: PageData = { user: null, correction: null } as unknown as PageData;

const FORM = {
	error: m.import_account_error_ambiguous_auto(),
	account: OFFER
} as unknown as Record<string, unknown>;

/** This page renders its whole content twice; section 0 is desktop, section 1 is the 390 mount. */
async function mount(width: number, form = FORM) {
	const rendered = await render(Page, { data: DATA, form: form as never });
	const sections = rendered.container.querySelectorAll('main > section');
	return {
		section: (width >= 1024 ? sections[0] : sections[1]) as HTMLElement,
		container: rendered.container
	};
}

const file = (name: string) => new File([`a,b,c\n1,2,3\n`], name, { type: 'text/csv' });

/** Puts a file in the picker AND submits, which is what makes the refusal describe that file. */
async function chooseAndSubmit(section: HTMLElement, named = 'releve.csv') {
	const input = section.querySelector('input[type=file]') as HTMLInputElement;
	await userEvent.upload(input, file(named));
	await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
}

/**
 * #1369: the plain ask opens the full-screen step first (`account-step-host` spec). Back leaves it
 * unanswered and shows the row this file is about.
 */
async function toRow() {
	await expect.poll(() => document.querySelector('[data-testid="account-step"]')).not.toBeNull();
	await userEvent.click(page.getByRole('button', { name: m.import_columns_back(), exact: true }));
}

/** The currency refusal keeps the row and its error state (#600); the plain ask has no error. */
const CURRENCY_FORM = {
	error: m.import_account_error_ambiguous_auto(),
	account: { ...OFFER, declaredCurrency: 'EUR' }
} as unknown as Record<string, unknown>;

const questionIn = (section: HTMLElement) =>
	section.querySelector('[data-testid="import-account-question"]') as HTMLElement | null;

const postedAccount = (section: HTMLElement) =>
	(section.querySelector('input[name="accountId"]') as HTMLInputElement | null)?.value ?? null;

beforeEach(() => {
	clearPendingDesignation();
	vi.clearAllMocks();
	// The press POSTS since #395 made the submit occupy itself until the answer: an answer that
	// never came left every later press in a test swallowed by the busy button. So the request is
	// answered at once, with the refusal this file is about, which is what the server sends.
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

describe('the account question beside an import refusal', () => {
	it('draws the control that answers the refusal, at 1280', async () => {
		// SEPARATES: « the refusal carries a control » FROM « it carries a sentence and nothing
		// else », which is the dead end: the message named a screen this path never opens.
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await toRow();

		expect(questionIn(section)).not.toBeNull();
		// #1369: no banner on the plain ask; the row itself says why it is asked.
		expect(questionIn(section)!.textContent).toContain(m.import_account_hint_no_identifier());
	});

	it('draws it at 390 too', async () => {
		// SEPARATES: « both mounts carry the question » FROM « one of them does ». A fix applied to
		// one mount and not the other is invisible to any test that does not choose a width, and this
		// page has shipped exactly that defect before.
		await page.viewport(390, 844);
		const { section } = await mount(390);
		await chooseAndSubmit(section);

		expect(questionIn(section)).not.toBeNull();
	});

	it('gives each mount its own panel id, so the document holds no duplicate', async () => {
		// SEPARATES: « the two mounts are two controls in the DOM » FROM « they are one id written
		// twice ». A duplicate id makes `aria-controls` ambiguous and is this HOST's hazard rather
		// than the component's: the component is correct and is mounted twice by a responsive layout
		// that renders its whole form at both widths.
		await page.viewport(1280, 800);
		const { container, section } = await mount(1280);
		await chooseAndSubmit(section);

		const ids = [...container.querySelectorAll('[aria-controls]')].map((element) =>
			element.getAttribute('aria-controls')
		);
		const accountIds = ids.filter((id) => id?.startsWith('import-account-panel'));
		expect(accountIds).toHaveLength(2);
		expect(new Set(accountIds).size).toBe(2);
	});

	it('puts the chosen account into the request', async () => {
		// SEPARATES: « the answer rides the ordinary submit » FROM « the user chooses and the form
		// posts the same thing it posted before », which is a dead end with a button on it. Asserted
		// on the field the browser will send, not on the row's rendering.
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await toRow();

		expect(postedAccount(section)).toBe('');
		await userEvent.click(questionIn(section)!.querySelector('button') as HTMLElement);
		await userEvent.click(page.getByRole('option').nth(1).element() as HTMLElement);

		expect(postedAccount(section)).toBe('acc-livret');
	});

	it('carries one answer across both mounts', async () => {
		// SEPARATES: « the choice lives once on the page » FROM « each mount owns its own », which
		// would leave a user who answered at 390 and rotated to 1280 looking at an unanswered
		// question. Two mounts of a stateful control is not a responsive layout, it is two controls
		// that happen to look alike.
		await page.viewport(1280, 800);
		const { container, section } = await mount(1280);
		await chooseAndSubmit(section);
		await toRow();
		await userEvent.click(questionIn(section)!.querySelector('button') as HTMLElement);
		await userEvent.click(page.getByRole('option').nth(1).element() as HTMLElement);

		const both = [...container.querySelectorAll('input[name="accountId"]')].map(
			(input) => (input as HTMLInputElement).value
		);
		expect(both).toEqual(['acc-livret', 'acc-livret']);
	});

	it('stops describing a file the user has since replaced', async () => {
		// SEPARATES: « the offer is gated on the file in hand being the one the server described »
		// FROM « the options stay on screen whatever the picker now holds ». The picker stays live
		// under the refusal, so answering with an option computed for the old statement would post an
		// account chosen for a file that is no longer being imported. By IDENTITY, never by name: a
		// bank exporting `releve.csv` every month is the ordinary case.
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		expect(questionIn(section)).not.toBeNull();

		const input = section.querySelector('input[type=file]') as HTMLInputElement;
		await userEvent.upload(input, file('releve.csv'));

		expect(questionIn(section)).toBeNull();
	});

	it('forgets the answer when the file it was given for is replaced', async () => {
		// SEPARATES: « the answer dies with the file it was given for » FROM « the offer is guarded on
		// file identity and the answer is not », which are different things and only the first was
		// true. Under the second, choosing an account for one statement and then picking a second
		// ambiguous statement re-renders the question already answered, in the `ok` state, with no
		// error: the user presses Import and the second statement is filed into the first one's
		// account. That is « Ambiguity pre-fills NOTHING » enforced on the server and lost here.
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await toRow();
		await userEvent.click(questionIn(section)!.querySelector('button') as HTMLElement);
		await userEvent.click(page.getByRole('option').nth(1).element() as HTMLElement);
		expect(postedAccount(section)).toBe('acc-livret');

		// A DIFFERENT file, by identity: same name on purpose, because a bank exporting
		// `releve.csv` every month is the ordinary case and is when carrying an answer hurts most.
		const input = section.querySelector('input[type=file]') as HTMLInputElement;
		await userEvent.upload(input, file('releve.csv'));
		await chooseAndSubmit(section, 'releve.csv');

		expect(postedAccount(section)).toBe('');
		// And the ROW says so rather than showing an account nothing will post.
		expect(questionIn(section)!.querySelector('button')!.getAttribute('aria-label')).not.toContain(
			'Livret'
		);
	});

	it('returns the focus to the row when the panel closes', async () => {
		// SEPARATES: « closing returns the focus to the control that opened it » FROM « the focus
		// lands on <body> », which puts a keyboard user back at the top of the document. Focus enters
		// the panel on the listbox, so removing the listbox with nothing else said leaves it nowhere.
		// The sibling host fixed exactly this and recorded it as measured; this is the second host.
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await toRow();
		const row = questionIn(section)!.querySelector('button') as HTMLElement;

		await userEvent.click(row);
		expect(document.activeElement?.getAttribute('role')).toBe('listbox');

		await userEvent.keyboard('{Escape}');

		expect(document.activeElement).toBe(row);
	});

	it('reveals the question rather than posting when the primary is pressed unanswered', async () => {
		// SEPARATES: « the press shows the user what is missing » FROM « it spends a round trip to be
		// told again what this page already knows », which comes back with the banner already on
		// screen and reads as nothing happening. The primary stays live rather than being disabled,
		// which is the ruling the designation screen records: a disabled control explains nothing and
		// cannot be asked why.
		//
		// COUNTED ON THE REQUESTS, #701. This used to read `event.defaultPrevented` from a `submit`
		// listener, which cannot separate the two states: `enhance` prevents the default of EVERY
		// submission and posts through `fetch` itself, so the flag was true whether the page refused
		// the press or posted it. Break-checked on 2026-09-24: making the guard answer AND post (the
		// focus moves, `cancel()` is skipped) left the old assertion green and turns this one red,
		// 2 requests for 1. The second clause is its own break: dropping the row's `focus()` reddens
		// the focus read and nothing else. The keyboard press at both widths is the sibling in
		// `pending-upload.svelte.spec.ts`, « sends nothing, and does not go busy, on a press the page
		// refuses itself »; this is the pointer press.
		await page.viewport(1280, 800);
		const { section } = await mount(1280, CURRENCY_FORM);
		await chooseAndSubmit(section);
		const requests = () => vi.mocked(fetch).mock.calls.length;
		// The first press is what makes the refusal describe the file in hand, and it posts.
		await expect.poll(requests).toBe(1);

		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		// And the user is shown WHERE: the row took the focus rather than the page saying nothing.
		// Waited for, so the count below is read after the page has answered the press.
		const row = questionIn(section)!.querySelector('button');
		await expect.poll(() => document.activeElement).toBe(row);

		expect(requests()).toBe(1);
	});

	it('says what is missing, in the row, when the primary is pressed unanswered', async () => {
		// SEPARATES: « the press states what is missing » FROM « it moves the focus and nothing
		// else », which is what a mouse user gets: a click produces `:focus` and not
		// `:focus-visible`, so there is no ring, and the row's `error` ground is rose-50 on white.
		// FOUND ON THE FIRST SCREENSHOT and by nothing else: the press was measured as prevented and
		// as moving focus, both green, over a screen where visibly nothing happened.
		//
		// The sentence is the row's HINT, which is also the channel `AccountRow` puts the error into
		// its accessible name through: its name falls back to the bare label when `state === 'error'`
		// arrives without one, so a row with no hint loses the error in BOTH channels at once.
		await page.viewport(1280, 800);
		const { section } = await mount(1280, CURRENCY_FORM);
		await chooseAndSubmit(section);
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);

		const row = questionIn(section)!.querySelector('button') as HTMLElement;
		await expect.element(page.getByText(m.import_account_error_required()).first()).toBeVisible();
		expect(row.getAttribute('aria-label')).toContain(m.import_account_error_required());
	});

	it('drops the error the moment it is answered', async () => {
		// SEPARATES: « the sentence goes when the thing it asks for arrives » FROM « it stays beside
		// a row that now names an account », which is a refusal contradicting the value next to it.
		await page.viewport(1280, 800);
		const { section } = await mount(1280, CURRENCY_FORM);
		await chooseAndSubmit(section);
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
		await expect.element(page.getByText(m.import_account_error_required()).first()).toBeVisible();

		await userEvent.click(questionIn(section)!.querySelector('button') as HTMLElement);
		await userEvent.click(page.getByRole('option').nth(0).element() as HTMLElement);

		await expect
			.element(page.getByText(m.import_account_error_required()).first())
			.not.toBeInTheDocument();
	});
});

/**
 * REMOVED, #485: the notice this described (`import_multi_account_notice`, both `+page.svelte`
 * render sites) reported a multi-account file AFTER it had already been filed into one account.
 * #485 moves the question before the write — a proven file refuses outright and an unproven one
 * asks — so no successful import can still be the file this notice was about. See
 * `importSummary.ts`'s removal comment on `multiAccountFile` for why showing it in the one
 * surviving case (the user has just answered "not an account") would contradict that answer
 * rather than inform anyone. Coverage for the new refuse/ask behaviour lives in
 * `multiAccountRefusal.spec.ts` (the door) and `page.server.spec.ts` (the route).
 */

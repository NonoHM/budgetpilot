import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import AppHeader from '$lib/components/AppHeader.svelte';
import { amountsHidden, toggleAmounts } from '$lib/money/amountsHidden.svelte';
import { HIDDEN_AMOUNT } from '$lib/money/display';
import { unreachableAnswer } from '$lib/testing/actionAnswers';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import type { PageData } from './$types';

/**
 * #1905: the name of a member at the foot of the column, in the account menu and in the settings, its
 * form, and all of it behind dots while the member hides their screen.
 */
const EMAIL = 'paul.mercier@example.test';
const NAMED = {
	name: 'Paul Mercier',
	firstName: 'Paul',
	lastName: 'Mercier',
	birthDate: '1985-03-12'
};
const NAMELESS = { name: null, firstName: '', lastName: '', birthDate: '' };

const settings = (profile: typeof NAMED | typeof NAMELESS) =>
	render(Page, {
		params: {},
		form: null,
		data: {
			view: 'account',
			account: { email: EMAIL, role: 'USER', ...profile },
			mfa: { status: 'disabled' },
			access: { confirmed: false, methods: ['password'] },
			security: {
				authMode: 'locale',
				runtime: 'local',
				version: '1',
				latestSessionCreatedAt: null
			},
			sessions: [],
			securityActivity: [],
			securityActivityRetentionDays: 180,
			tags: [],
			columnMappings: [],
			accounts: [],
			accountsInvitation: false,
			accountNameMaxLength: 120,
			linkableNetWorthAccounts: [],
			missingReceipts: { sizes: [], transactionIds: [] },
			columnMappingCap: 50,
			rememberedAccounts: []
		} as unknown as PageData
	});

/** Both chromes of a page: the phone's header and the computer's column. */
async function chrome(userName?: string, width = 1280) {
	await page.viewport(width, 900);
	const { container } = await render(AppHeader, {
		active: 'dashboard',
		userEmail: EMAIL,
		userName,
		isAdmin: false,
		collapsed: false,
		ontoggle: () => {},
		folded: [],
		onfold: () => {},
		onsearch: () => {}
	});
	return container;
}
const foot = (container: Element) =>
	[...container.querySelectorAll<HTMLElement>('span.truncate')].at(-1)!;
/** The menu of whichever chrome this width shows. */
const openMenu = async () => {
	for (const button of page.getByRole('button', { name: m.account_menu_trigger_aria() }).elements())
		if (button.checkVisibility()) await userEvent.click(button);
	return page.getByRole('menu');
};
const initials = (container: Element) =>
	[...container.querySelectorAll('.rounded-full[aria-hidden]')].map((e) => e.textContent!.trim());

afterEach(() => {
	if (amountsHidden()) toggleAmounts();
	document.cookie = 'bp-amounts=; path=/; max-age=0';
	vi.unstubAllGlobals();
});

describe('who is signed in', () => {
	it('is named at the foot of the column, in the ink of the main text', async () => {
		const container = await chrome('Paul Mercier');
		expect(foot(container).textContent!.trim()).toBe('Paul Mercier');
		const ink = document.body.appendChild(document.createElement('p'));
		ink.className = 'text-ink';
		expect(getComputedStyle(foot(container)).color).toBe(getComputedStyle(ink).color);
		ink.remove();
		expect(initials(container)).toEqual(['PM', 'PM']);
	});

	it('is an email there without a name', async () => {
		expect(foot(await chrome()).textContent!.trim()).toBe(EMAIL);
	});

	it.each([390, 1280])('is a name over an email in the account menu, at %d', async (width) => {
		await chrome('Paul Mercier', width);
		await expect.element(await openMenu()).toMatchTextContent(`Paul Mercier ${EMAIL}`);
	});

	it.each([390, 1280])('leaves nothing to read once hidden, at %d', async (width) => {
		toggleAmounts();
		const container = await chrome('Paul Mercier', width);
		await expect.element(await openMenu()).toMatchTextContent(`${HIDDEN_AMOUNT} ${HIDDEN_AMOUNT}`);
		expect(document.body.innerHTML).not.toMatch(/Paul|Mercier|example\.test/i);
		expect(initials(container)).toEqual(['', '']);
	});
});

describe('the card of the account in the settings', () => {
	it('shows the name, the email and the day of birth', async () => {
		await settings(NAMED);
		for (const text of ['Paul Mercier', EMAIL, '12 mars 1985'])
			await expect.element(page.getByText(text, { exact: true })).toBeVisible();
	});

	it.each([320, 390, 1280])(
		'holds the longest name in the width of the page, at %d',
		async (width) => {
			await page.viewport(width, 900);
			await settings({ ...NAMED, name: `${'A'.repeat(100)} ${'B'.repeat(100)}` });
			expect(document.documentElement.scrollWidth).toBe(width);
		}
	);

	it('shows the email alone to a member who gave nothing', async () => {
		await settings(NAMELESS);
		await expect.element(page.getByText(EMAIL, { exact: true })).toBeVisible();
		await expect
			.element(page.getByText(m.profile_birth_short(), { exact: true }))
			.not.toBeInTheDocument();
	});

	it('hides the three, and dots the fields that hold something', async () => {
		toggleAmounts();
		const { container } = await settings({ ...NAMED, lastName: '' });
		expect(container.querySelector('main')!.textContent).not.toMatch(/Paul|Mercier|example|1985/i);
		await page.getByRole('button', { name: m.profile_edit() }).click();
		const dots = (label: string) =>
			getComputedStyle(page.getByRole('textbox', { name: label, exact: true }).element())
				.backgroundImage !== 'none';
		await expect.element(page.getByRole('dialog')).toBeVisible();
		expect(
			[m.profile_first_name(), m.profile_last_name(), m.profile_birth_date()].map(dots)
		).toEqual([true, false, true]);

		// Both ways once it is left: a name just typed is dotted, an emptied field is not.
		await page.getByRole('textbox', { name: m.profile_last_name(), exact: true }).fill('Mercier');
		await page.getByRole('textbox', { name: m.profile_first_name() }).fill('');
		await userEvent.tab();
		await userEvent.tab();
		expect([m.profile_first_name(), m.profile_last_name()].map(dots)).toEqual([false, true]);
	});
});

describe('the form', () => {
	const answer = (body: object) => {
		const posted: Record<string, FormDataEntryValue>[] = [];
		vi.stubGlobal('fetch', async (_: unknown, init: { body: URLSearchParams | FormData }) => {
			posted.push(Object.fromEntries(new FormData(formOf(init.body))));
			return new Response(JSON.stringify(body));
		});
		return posted;
	};
	/** `enhance` posts a FormData or a URLSearchParams, as the form is encoded. */
	function formOf(body: URLSearchParams | FormData): HTMLFormElement {
		const form = document.createElement('form');
		for (const [name, value] of body)
			form.append(Object.assign(document.createElement('input'), { name, value }));
		return form;
	}
	const open = async () => {
		await settings(NAMED);
		await page.getByRole('button', { name: m.profile_edit() }).click();
		return page.getByRole('dialog');
	};

	it('opens on what is stored, posts the three parts and closes', async () => {
		const posted = answer({ type: 'success', status: 200, data: '[{"profileSaved":1},true]' });
		const dialog = await open();
		const first = dialog.getByRole('textbox', { name: m.profile_first_name() });
		await expect.element(first).toHaveFocus();
		await first.fill('Paule');
		await dialog.getByRole('textbox', { name: m.profile_birth_date() }).fill('13031985');
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(posted).toEqual([{ firstName: 'Paule', lastName: 'Mercier', birthDate: '1985-03-13' }]);
	});

	it.each([
		['firstName', m.profile_first_name],
		['lastName', m.profile_last_name],
		['birthDate', m.profile_birth_date]
	])('goes back to the %s it refuses, says why, until it is corrected', async (field, label) => {
		answer({
			type: 'failure',
			status: 400,
			data: JSON.stringify([{ profileError: 1, profileField: 2 }, 'Refusé', field])
		});
		const dialog = await open();
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect.element(dialog.getByRole('alert')).toHaveTextContent('Refusé');
		const refused = dialog.getByRole('textbox', { name: label(), exact: true });
		await expect.element(refused).toHaveFocus();
		await userEvent.keyboard('1');
		await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
	});

	it('stays open when no answer comes, and keeps what was typed', async () => {
		vi.stubGlobal('fetch', async () => unreachableAnswer());
		const dialog = await open();
		const first = dialog.getByRole('textbox', { name: m.profile_first_name() });
		await first.fill('Paule');
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect
			.element(dialog.getByRole('alert'))
			.toHaveTextContent(m.error_generic_description());
		await expect.poll(() => document.activeElement?.closest('[role=dialog]')).toBeTruthy();
		await expect.element(first).toHaveValue('Paule');
	});

	it('names each field for the browser to fill in', async () => {
		await open();
		const tokens = [...document.querySelectorAll('[role=dialog] input:not([type=hidden])')];
		expect(tokens.map((input) => input.getAttribute('autocomplete'))).toEqual([
			'given-name',
			'family-name',
			'bday'
		]);
	});
});

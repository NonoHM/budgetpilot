import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { PageData } from './$types';

/**
 * #1640: the Sessions card, one row per active session at every width, each named by the browser
 * and system it signed in from, and the dialog naming the one it ends.
 */
const at = new Date('2026-12-20T09:30:00Z');
const usedAt = new Date('2026-12-24T09:30:00Z');
type Session = PageData['sessions'][number];
const session = (over: Partial<Session>): Session => ({
	id: 's',
	createdAt: at,
	lastSeenAt: usedAt,
	browser: null,
	os: null,
	isCurrent: false,
	...over
});

function baseData(sessions: Session[]): PageData {
	return {
		view: 'account',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: {
			authMode: 'locale',
			runtime: 'local',
			version: '1.2.3',
			latestSessionCreatedAt: null
		},
		sessions,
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
	} as unknown as PageData;
}

const three = [
	session({ id: 'here', browser: 'firefox', os: 'linux', isCurrent: true }),
	session({ id: 'phone', browser: 'safari', os: 'ios' }),
	session({ id: 'unknown' })
];

const signedIn = (when: Date) =>
	m.settings_session_signed_in({
		at: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
			when
		)
	});

function rows() {
	return page.getByRole('region', { name: m.settings_sessions_heading() }).getByRole('listitem');
}

describe.each([390, 1280])('Settings, the sessions card at %i', (width) => {
	it('shows each session once, by its device, with the current one marked', async () => {
		expect.assertions(6);
		await page.viewport(width, 844);
		await render(Page, { params: {}, data: baseData(three), form: null });
		await expect.poll(() => rows().elements().length).toBe(3);
		const names = rows()
			.elements()
			.map((row) => row.querySelector('[data-session-device]')?.textContent?.trim());
		expect(names).toEqual([
			m.session_device({ browser: 'Firefox', os: 'Linux' }),
			m.session_device({ browser: 'Safari', os: 'iOS' }),
			m.session_device_unknown()
		]);
		expect(
			rows()
				.elements()
				.map((row) => row.querySelector('[data-icon]')?.getAttribute('data-icon'))
		).toEqual(['computer', 'phone', 'unknown']);
		const marked = rows()
			.elements()
			.map((row) => row.textContent?.includes(m.settings_this_session()) ?? false);
		expect(marked).toEqual([true, false, false]);
		// The current session is ended from the account menu, so its row holds no control at all.
		expect(
			rows()
				.elements()
				.map((row) => row.querySelector('[data-session-id]')?.getAttribute('data-session-id'))
		).toEqual([undefined, 'phone', 'unknown']);
		expect(rows().elements()[0].querySelector('button, form, a')).toBeNull();
	});

	it('gives the day of the last recorded use, on the other sessions only', async () => {
		expect.assertions(2);
		await page.viewport(width, 844);
		await render(Page, { params: {}, data: baseData(three), form: null });
		await expect.poll(() => rows().elements().length).toBe(3);
		const day = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' }).format(usedAt);
		expect(
			rows()
				.elements()
				.map((row) => row.textContent?.includes(m.settings_session_active_on({ day })))
		).toEqual([false, true, true]);
	});

	it('tells two sessions of the same device apart by their sign-in time', async () => {
		expect.assertions(4);
		await page.viewport(width, 844);
		const twin = { browser: 'safari', os: 'ios' } as const;
		await render(Page, {
			params: {},
			data: baseData([
				three[0],
				session({ id: 'phone', ...twin }),
				session({ id: 'other', ...twin, createdAt: new Date('2026-12-19T07:05:00Z') })
			]),
			form: null
		});
		await expect.poll(() => rows().elements().length).toBe(3);
		// Visible text only: on a phone a row whose device is unique leaves the time to the dialog.
		const shown = rows()
			.elements()
			.map((row) => row.querySelector('[data-session-signed-in]')!.checkVisibility());
		expect(shown).toEqual([width >= 640, true, true]);
		const buttons = page.getByRole('button', {
			name: m.settings_end_session_aria({
				device: m.session_device({ browser: 'Safari', os: 'iOS' })
			})
		});
		for (const [index, createdAt] of [at, new Date('2026-12-19T07:05:00Z')].entries()) {
			await expect.element(buttons.nth(index)).toHaveAccessibleDescription(signedIn(createdAt));
		}
	});

	it('asks to end the device that was pressed, by name and sign-in time', async () => {
		expect.assertions(3);
		await page.viewport(width, 844);
		await render(Page, { params: {}, data: baseData(three), form: null });
		await page
			.getByRole('button', {
				name: m.settings_end_session_aria({
					device: m.session_device({ browser: 'Safari', os: 'iOS' })
				})
			})
			.click();
		const dialog = page.getByRole('dialog');
		await expect.element(dialog).toBeVisible();
		// As drawn: the device on its line, the sign-in time whole on the next.
		const drawn = [...dialog.element().querySelectorAll('p')]
			.filter((p) => p.checkVisibility())
			.map((p) => p.innerText);
		expect(drawn).toContain(
			`${m.session_device({ browser: 'Safari', os: 'iOS' })}\n${signedIn(at)}`
		);
		expect(document.querySelector<HTMLInputElement>('input[name="sessionId"]')?.value).toBe(
			'phone'
		);
	});
});

describe('Settings, one session only', () => {
	it('offers no « log out other sessions »', async () => {
		expect.assertions(2);
		await render(Page, { params: {}, data: baseData(three.slice(0, 1)), form: null });
		await expect.poll(() => rows().elements().length).toBe(1);
		expect(page.getByText(m.settings_logout_other_sessions(), { exact: true }).elements()).toEqual(
			[]
		);
	});
});

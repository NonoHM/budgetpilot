import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { pageOf } from '$lib/domain/paging';
import Settings from './+page.svelte';
import Sessions from './sessions/+page.svelte';
import Activity from './security-activity/+page.svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/settings'), form: null }));
const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

/** The two lists of « Account and security » (#1911): three rows there, all of them on a page. */

const when = new Date('2026-12-24T09:30:00Z');
const session = (id: string, isCurrent = false) => ({
	id,
	createdAt: when,
	lastSeenAt: when,
	browser: 'firefox',
	os: 'linux',
	isCurrent
});
const three = [session('here', true), session('second'), session('third')];
const event = (id: string) => ({
	id,
	kind: 'sign_in',
	occurredAt: when,
	count: 1,
	origin: null,
	originVaries: false
});
const events = ['a', 'b', 'c'].map(event);
const access = { confirmed: false, methods: ['password'] };

async function show(component: unknown, address: string, data: unknown, form: unknown = null) {
	at.url = new URL(address, 'http://localhost');
	return render(component as typeof Sessions, { params: {}, data, form } as never);
}
const tab = (over: object) =>
	show(Settings, '/settings?view=account', {
		view: 'account',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'disabled' },
		access,
		accessTokens: 0,
		security: { authMode: 'locale', runtime: 'local', latestSessionCreatedAt: null },
		sessions: three,
		sessionCount: 3,
		securityActivity: events,
		securityActivityCount: 3,
		securityActivityRetentionDays: 180,
		missingReceipts: { sizes: [], transactionIds: [] },
		...over
	});
const sessions = (total: number, address = '/settings/sessions', over: object = {}) =>
	show(Sessions, address, {
		sessions: three.slice(0, total),
		paging: pageOf(total, null),
		access,
		accessTokens: 0,
		...over
	});
const activity = (total: number, address = '/settings/security-activity', kind?: string) =>
	show(Activity, address, {
		events: events.slice(0, total),
		kind: kind ?? null,
		paging: pageOf(total, null),
		retentionDays: 90
	});
const seeAll = (count: number) => page.getByRole('link', { name: m.common_see_all({ count }) });
const others = () => page.getByRole('button', { name: m.settings_logout_other_sessions() });
const formOf = (action: string) =>
	document.querySelector<HTMLFormElement>(`form[action="${action}"]`);

beforeEach(() => page.viewport(1280, 900));

describe('the « Account and security » tab', () => {
	it('leads to the rest of each list, with how many there are', async () => {
		await tab({ sessionCount: 42, securityActivityCount: 90 });
		await expect.element(seeAll(42)).toHaveAttribute('href', '/settings/sessions');
		await expect.element(seeAll(90)).toHaveAttribute('href', '/settings/security-activity');
	});

	it('leads nowhere when every row is there', async () => {
		await tab({});
		await expect.element(others()).toBeVisible();
		expect(document.querySelector('a[href="/settings/sessions"]')).toBeNull();
		expect(document.querySelector('a[href="/settings/security-activity"]')).toBeNull();
	});

	it.each([390, 1280])('keeps « log out the others » beside the title at %i', async (width) => {
		await page.viewport(width, 844);
		await tab({ sessionCount: 42 });
		const title = page.getByRole('heading', { name: m.settings_sessions_heading(), exact: true });
		const heading = title.element().getBoundingClientRect();
		const button = others().element().getBoundingClientRect();
		expect(Math.abs(heading.y + heading.height / 2 - (button.y + button.height / 2))).toBeLessThan(
			2
		);
	});
});

describe('/settings/sessions', () => {
	it('ends one device from its own address, after the same dialog', async () => {
		await sessions(42, '/settings/sessions?q=firefox&page=1');
		await page
			.getByRole('button', {
				name: m.settings_end_session_aria({
					device: m.session_device({ browser: 'Firefox', os: 'Linux' })
				})
			})
			.first()
			.click();
		await expect
			.element(
				page
					.getByRole('dialog')
					.getByRole('heading', { name: m.settings_revoke_session_confirm_title() })
			)
			.toBeVisible();
		const form = formOf('?q=firefox&page=1&/revokeSession')!;
		expect(new FormData(form).get('sessionId')).toBe('second');
		expect(form.querySelector('input[type="password"]')).not.toBeNull();
	});

	it('ends the others, from the whole list alone: a search would hide what goes', async () => {
		const whole = await sessions(42);
		await others().click();
		await expect
			.element(
				page
					.getByRole('dialog')
					.getByRole('heading', { name: m.settings_logout_other_sessions_confirm_title() })
			)
			.toBeVisible();
		expect(formOf('?&/revokeOtherSessions')).not.toBeNull();
		await whole.unmount();
		await sessions(3, '/settings/sessions?q=firefox');
		await expect.element(page.getByText(m.settings_this_session())).toBeVisible();
		expect(others().elements()).toHaveLength(0);
	});

	// The session was ended elsewhere: the refusal is read, though no row is left to draw.
	it('keeps the dialog when the row it names has gone', async () => {
		const shown = await sessions(2, '/settings/sessions?q=firefox');
		await page.getByRole('button', { name: /Firefox/ }).click();
		const dialog = page.getByRole('dialog');
		await expect.element(dialog).toBeVisible();
		await shown.rerender({
			data: { sessions: [], paging: pageOf(0, null), access, accessTokens: 0 }
		} as never);
		await expect.element(page.getByText(m.common_combobox_no_results())).toBeInTheDocument();
		await expect.element(dialog).toBeVisible();
	});

	it('does not offer it when this session is the only one', async () => {
		await sessions(1);
		await expect.element(page.getByText(m.settings_this_session())).toBeVisible();
		expect(others().elements()).toHaveLength(0);
	});

	it('says what the last action did', async () => {
		await show(
			Sessions,
			'/settings/sessions',
			{ sessions: three, paging: pageOf(3, null), access, accessTokens: 0 },
			{ sessionsSuccess: 'done' }
		);
		await expect.element(page.getByText('done')).toBeVisible();
	});
});

describe('/settings/security-activity', () => {
	const filter = () => page.getByLabelText(m.settings_activity_filter_aria());

	it('says above the rows how far back it goes and what to do about one', async () => {
		await activity(90);
		await expect.element(page.getByText(m.settings_activity_kept({ days: 90 }))).toBeVisible();
		await expect
			.element(page.getByText(m.settings_activity_count_many({ count: 90 }), { exact: true }))
			.toBeVisible();
		const advice = page.getByRole('link', { name: m.settings_activity_advice() });
		await expect.element(advice).toHaveAttribute('href', '/settings?view=account#password');
		expect(advice.element().getBoundingClientRect().bottom).toBeLessThan(
			document.querySelector('main ul')!.getBoundingClientRect().top
		);
	});

	it('narrows to one kind, in the address', async () => {
		navigation.goto.mockClear();
		await activity(90);
		await filter().click();
		await page.getByRole('option', { name: m.settings_activity_filter_failed() }).click();
		expect(navigation.goto).toHaveBeenCalledWith(
			'/settings/security-activity?kind=failed',
			expect.anything()
		);
	});

	it('offers no filter for a short list, and keeps it once one is chosen', async () => {
		const short = await activity(3);
		await expect.element(page.getByText(m.settings_activity_advice())).toBeVisible();
		expect(filter().elements()).toHaveLength(0);
		await short.unmount();
		await activity(3, '/settings/security-activity?kind=failed', 'failed');
		await expect.element(filter()).toBeVisible();
	});

	it('says so when nothing is recorded, and gives a way out when a kind has nothing', async () => {
		const none = await activity(0);
		await expect.element(page.getByText(m.settings_activity_empty())).toBeVisible();
		await none.unmount();
		await activity(0, '/settings/security-activity?kind=failed', 'failed');
		await expect
			.element(page.getByRole('link', { name: m.common_filters_clear() }))
			.toHaveAttribute('href', '/settings/security-activity');
	});
});

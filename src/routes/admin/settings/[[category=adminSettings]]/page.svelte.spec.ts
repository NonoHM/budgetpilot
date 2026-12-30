import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../layout.css';
import { ADMIN_SETTINGS_CATEGORIES, type AdminSettingsCategory } from '$lib/domain/adminSettings';
import { INSTANCE_SETTING_NAMES, type InstanceSettingName } from '$lib/domain/instanceSettings';
import { ADMIN_SETTINGS_LABELS } from '$lib/navigation/adminSettings';
import * as m from '$lib/paraglide/messages';
import { SETTINGS } from '$lib/server/env/settings';
import Page from './+page.svelte';
import type { PageData } from './$types';

vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/settings') } }));
vi.mock('$app/forms', () => ({ enhance: () => () => {}, deserialize: JSON.parse }));

/** Every setting at its default, save the ones given. */
function build({
	aiConfigured = false,
	halted = false,
	values = {}
}: {
	aiConfigured?: boolean;
	halted?: boolean;
	values?: Partial<Record<InstanceSettingName, { value?: string; noServer?: boolean }>>;
} = {}): PageData {
	const rows = Object.fromEntries(
		INSTANCE_SETTING_NAMES.map((name) => {
			const fallback = String(SETTINGS[name].default);
			return [name, { value: fallback, fallback, fixed: false, ...values[name] }];
		})
	);
	return {
		settings: {
			rows,
			losses: { alertMembers: {} },
			access: { confirmed: false, methods: ['password'] },
			asksCode: false,
			panelOff: false,
			mail: null
		},
		inferenceHalt: halted ? { haltedAt: new Date(), haltedByEmail: null } : null,
		aiConfigured
	} as unknown as PageData;
}
const show = (category?: AdminSettingsCategory, data = build()) =>
	render(Page, { data, form: null, params: { category } });

const line = (id: AdminSettingsCategory) => page.getByRole('link', { name: labelOf(id) });
const labelOf = (id: AdminSettingsCategory) => ADMIN_SETTINGS_LABELS[id].label();
const registration = () =>
	page.getByRole('combobox', { name: new RegExp(`^${m.admin_settings_registration()},`) });
const headings = () =>
	[...document.querySelectorAll('h1')]
		.filter((h) => h.checkVisibility())
		.map((h) => h.textContent?.trim());

describe('Admin > Settings on a phone (#1878)', () => {
	beforeEach(() => page.viewport(390, 844));

	it('is a list of its pages, each saying what is in force', async () => {
		await show();

		for (const id of ADMIN_SETTINGS_CATEGORIES)
			await expect.element(line(id)).toHaveAttribute('href', `/admin/settings/${id}`);
		await expect
			.element(line('sign-up'))
			.toMatchTextContent(m.admin_settings_registration_invited());
		await expect.element(line('ai')).toMatchTextContent(m.admin_ai_state_off());
		expect(registration().elements()).toEqual([]);
		expect(headings()).toEqual([m.admin_heading()]);
	});

	it('names in the list only the alerts that can be sent', async () => {
		await show(
			undefined,
			build({ values: { BP_ALERT_GOTIFY: { noServer: true }, BP_ALERT_APPRISE: { value: 'off' } } })
		);
		await expect
			.element(line('alerts'))
			.toHaveTextContent(
				`${labelOf('alerts')} ${m.admin_settings_browser()}, ${m.admin_mail_title()}, ntfy`
			);
	});

	it('says nothing of the tokens in the list while the API is closed', async () => {
		await show(undefined, build({ values: { BP_API: { value: 'off' } } }));
		await expect
			.element(line('api'))
			.toHaveTextContent(`${labelOf('api')} ${m.admin_settings_disabled()}`);
	});

	it('opens a page alone, titled by its category, with the way back to the list', async () => {
		await show('sign-up');

		await expect.element(registration()).toBeVisible();
		expect(headings()).toEqual([labelOf('sign-up')]);
		await expect
			.element(page.getByRole('link', { name: m.admin_view_settings() }))
			.toHaveAttribute('href', '/admin/settings');
		expect(line('sign-in').elements()).toEqual([]);
	});
});

describe('Admin > Settings from 1024 (#1878)', () => {
	it.each([1024, 1280])('keeps the list beside the settings at %i', async (width) => {
		await page.viewport(width, 800);
		await show('sign-up');

		const list = line('sign-in').element().getBoundingClientRect();
		const setting = registration().element().getBoundingClientRect();
		expect(list.right).toBeLessThan(setting.left);
		expect(headings()).toEqual([m.admin_heading()]);
		await expect.element(line('sign-up')).toHaveAttribute('aria-current', 'page');
	});

	it('opens on the first page', async () => {
		await page.viewport(1280, 800);
		await show();
		await expect.element(registration()).toBeVisible();
	});
});

describe('the AI page', () => {
	it('stops AI as a secondary action while it is off, and in red once it runs', async () => {
		const halt = () => page.getByRole('button', { name: m.admin_ai_halt(), exact: true });
		const off = await show('ai');
		await expect.element(halt()).not.toHaveClass(/bg-rose-600/);
		await off.unmount();

		await show('ai', build({ aiConfigured: true }));
		await expect.element(halt()).toHaveClass(/bg-rose-600/);
	});

	it('offers to resume once stopped, which the list says too', async () => {
		await page.viewport(390, 844);
		await show(undefined, build({ aiConfigured: true, halted: true }));
		await expect.element(line('ai')).toMatchTextContent(m.admin_ai_state_halted());
	});
});

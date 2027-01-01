import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
	INSTANCE_SETTINGS,
	INSTANCE_SETTING_NAMES,
	type InstanceSettingName
} from '$lib/domain/instanceSettings';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { ADMIN_SETTINGS, type AdminSettingsCategory } from '$lib/domain/adminSettings';
import { createRawSnippet } from 'svelte';
import InstanceSettings from './InstanceSettings.svelte';

const at = vi.hoisted(() => ({ page: { url: new URL('http://localhost/admin/settings') } }));
vi.mock('$app/state', () => at);
vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}) }));

/** The settings of /admin (#1737), one page per category (#1878): what each change asks before it is sent, and what is locked. */
const DEFAULTS: Record<string, string> = {
	REGISTRATION_MODE: 'admin_only',
	INVITATION_TTL_HOURS: '72',
	BP_DEFAULT_CURRENCY: 'EUR',
	BP_PASSWORD_MIN_LENGTH: '12',
	SESSION_TTL_DAYS: '30',
	BP_SESSION_IDLE_TIMEOUT_HOURS: '168',
	BP_ACCESS_CONFIRMATION_MINUTES: '15',
	BP_SECURITY_EVENTS_RETENTION_DAYS: '180',
	BP_TEMPORARY_PASSWORD_HOURS: '24',
	BP_PASSWORD_RESET_MAIL: 'on',
	BP_SECURITY_MAIL: 'on',
	BP_EXCHANGE_RATES: 'ecb',
	BP_SECURITY_PRICES: 'off',
	BP_CRYPTO_PRICES: 'off',
	BP_ALERT_BROWSER: 'on',
	BP_ALERT_NTFY: 'on',
	BP_ALERT_GOTIFY: 'on',
	BP_ALERT_APPRISE: 'on',
	BP_REQUIRE_TWO_FACTOR: 'off',
	BP_API: 'on',
	BP_API_ASSISTANT: 'on',
	BP_API_TOKEN_MAX_DAYS: '365',
	BP_API_TOKEN_MIN_DAYS: '1',
	BP_API_TOKENS_PER_MEMBER: '20',
	BP_API_RATE_LIMIT_PER_MINUTE: '60',
	BP_API_CONCURRENT_REQUESTS: '3',
	BP_API_WRITES_PER_DAY: '200',
	BP_API_DELETIONS_PER_DAY: '50',
	BP_API_DELETE_DELAY_DAYS: '7',
	BP_RECEIPT_MAX_MB: '10',
	BP_RECEIPTS_MEMBER_QUOTA_MB: '1024',
	IMPORT_RATE_LIMIT_MAX_ATTEMPTS: '60',
	BP_EXPORTS_PER_15_MINUTES: '30',
	BP_IMPORT_MAX_ROWS: '1000',
	CSV_MAX_COLUMNS: '512',
	BP_BACKUP_MAX_MB: '20',
	COLUMN_MAPPINGS_PER_USER: '50',
	BP_TRANSFER_PAIR_WINDOW_DAYS: '5'
};
type Changed = Partial<
	Record<
		InstanceSettingName,
		{
			value?: string;
			fixed?: boolean;
			noServer?: boolean;
			missingKey?: string;
			most?: number;
			capped?: boolean;
		}
	>
>;

function show({
	category = 'sign-up',
	changed = {},
	confirmed = false,
	panelOff = false,
	sessions = 0,
	own = false,
	ntfyMembers = 0,
	asksCode = false
}: {
	category?: AdminSettingsCategory;
	changed?: Changed;
	confirmed?: boolean;
	panelOff?: boolean;
	sessions?: number;
	own?: boolean;
	ntfyMembers?: number;
	asksCode?: boolean;
} = {}) {
	const rows = Object.fromEntries(
		INSTANCE_SETTING_NAMES.map((name) => [
			name,
			{ value: DEFAULTS[name], fallback: DEFAULTS[name], fixed: panelOff, ...changed[name] }
		])
	) as Record<InstanceSettingName, { value: string; fallback: string; fixed: boolean }>;
	return render(InstanceSettings, {
		category,
		ai: createRawSnippet(() => ({ render: () => '<p>AI</p>' })),
		rows,
		losses: {
			SESSION_TTL_DAYS: { '1': { sessions, own } },
			BP_SESSION_IDLE_TIMEOUT_HOURS: {},
			BP_SECURITY_EVENTS_RETENTION_DAYS: {},
			BP_REQUIRE_TWO_FACTOR: {
				admins: { members: 1, tokens: 1 },
				everyone: { members: 3, tokens: 2 }
			},
			BP_API: { off: 4, read_only: 1 },
			BP_API_TOKEN_MAX_DAYS: { '30': 2, '90': 0 },
			alertMembers: {
				BP_ALERT_BROWSER: 2,
				BP_ALERT_MAIL: 1,
				BP_ALERT_NTFY: ntfyMembers,
				BP_ALERT_GOTIFY: 0,
				BP_ALERT_APPRISE: 0
			}
		},
		access: { confirmed, methods: ['password'] },
		asksCode,
		panelOff,
		mail: null
	});
}

const list = (label: string) => page.getByRole('combobox', { name: new RegExp(`^${label},`) });
/** `toHaveTextContent` compares the whole text, and collapses the no-break space of « 3 jours ». */
const text = (locator: Locator) => locator.query()?.textContent?.trim() ?? '';
const dialog = () => page.getByRole('dialog');
async function choose(label: string, option: string) {
	await list(label).click();
	await page.getByRole('option', { name: option }).click();
}
const unit = (n: number, name: string) =>
	new Intl.NumberFormat(getLocale(), { style: 'unit', unit: name, unitDisplay: 'long' }).format(n);
const day = (n: number) => unit(n, 'day');
const minutes = (n: number) => unit(n, 'minute');

let posted: Array<Record<string, FormDataEntryValue>>;
let answer: () => Promise<Response>;
beforeEach(() => {
	at.page.url = new URL('http://localhost/admin/settings');
	posted = [];
	answer = async () => Response.json({ type: 'success', status: 200, data: '[{}]' });
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		// Not relative: a change that waited its turn may leave once another page is open.
		expect(url).toBe('/admin/settings?/saveInstanceSetting');
		posted.push(Object.fromEntries((init.body as FormData).entries()));
		return answer();
	});
});

describe('a change', () => {
	it('asks to confirm access first, and cancelling puts the old value back', async () => {
		await show();

		await choose(m.admin_settings_invitation(), day(7));
		await expect.element(dialog()).toBeVisible();
		await expect
			.element(page.getByLabelText(m.login_password_label(), { exact: true }))
			.toBeVisible();
		await expect
			.element(page.getByLabelText(m.login_password_label(), { exact: true }))
			.toHaveFocus();
		await expect
			.poll(() => text(dialog()))
			.toContain(m.admin_settings_confirm_window({ minutes: minutes(15) }));
		await page.getByRole('button', { name: m.common_cancel() }).click();

		await expect.poll(() => text(list(m.admin_settings_invitation()))).toBe(day(3));
		expect(posted).toEqual([]);
	});

	it('is sent at once while access is confirmed, and says it is saved', async () => {
		await show({ category: 'exchange-rates', confirmed: true });

		await page.getByRole('switch', { name: m.admin_settings_rates() }).click();

		await expect.element(page.getByRole('status')).toHaveTextContent(m.common_saved());
		expect(posted).toEqual([{ name: 'BP_EXCHANGE_RATES', value: 'off' }]);
		expect(dialog().elements()).toEqual([]);
	});

	it('that sends codes to a price source says so first, with its terms, access confirmed or not', async () => {
		await show({ category: 'exchange-rates', confirmed: true });
		await choose(m.admin_settings_prices(), 'Yahoo Finance');
		await expect.poll(() => text(dialog())).toContain(m.admin_settings_prices_yahoo());
		expect(text(dialog())).toContain(m.admin_settings_prices_sent_what());
		expect(posted).toEqual([]);
	});

	it('that turns the prices of cryptocurrencies on says what CoinGecko gets', async () => {
		await show({ category: 'exchange-rates', confirmed: true });
		await page.getByRole('switch', { name: m.admin_settings_crypto() }).click();
		await expect
			.poll(() => text(dialog()))
			.toContain(m.admin_settings_prices_sent({ source: 'CoinGecko' }));
		expect(posted).toEqual([]);
	});

	it('to a price source whose key is missing is not offered', async () => {
		const missing = { value: 'off', missingKey: 'eodhd' };
		await show({ category: 'exchange-rates', changed: { BP_SECURITY_PRICES: missing } });
		await list(m.admin_settings_prices()).click();
		await expect.element(page.getByRole('option', { name: 'Yahoo Finance' })).toBeVisible();
		expect(page.getByRole('option', { name: 'EODHD' }).elements()).toEqual([]);
	});

	it('of who gets in asks every time, and says who can', async () => {
		await show({ confirmed: true });

		await choose(m.admin_settings_registration(), m.admin_settings_registration_open());

		await expect.poll(() => text(dialog())).toContain(m.admin_settings_outcome_anyone());
		await expect
			.element(page.getByLabelText(m.login_password_label(), { exact: true }))
			.toBeVisible();
		expect(posted).toEqual([]);
	});

	it('of the password length asks too, with nothing to announce', async () => {
		await show({ confirmed: true });

		await choose(m.admin_settings_password(), m.admin_settings_characters({ count: '15' }));

		await expect
			.element(page.getByLabelText(m.login_password_label(), { exact: true }))
			.toBeVisible();
		expect(posted).toEqual([]);
	});

	it.each([
		[4, true, true],
		[0, false, false]
	])('that ends %i sessions, own %s: says so %s', async (sessions, own, said) => {
		await show({ category: 'sign-in', sessions, own });

		await choose(m.admin_settings_session(), day(1));

		await expect.element(dialog()).toBeVisible();
		const text = dialog().element().textContent ?? '';
		expect(text.includes(m.admin_settings_outcome_sessions())).toBe(said);
		expect(text.includes(m.admin_settings_outcome_own())).toBe(said);
	});

	it('that stops the alerts of members says how many, even while access is confirmed', async () => {
		await show({ category: 'alerts', confirmed: true, ntfyMembers: 3 });

		await page.getByRole('switch', { name: 'Gotify' }).click();
		await expect.element(page.getByRole('status')).toHaveTextContent(m.common_saved());
		await page.getByRole('switch', { name: 'ntfy' }).click();

		await expect.poll(() => text(dialog())).toContain(`${m.admin_settings_outcome_alerts()} 3`);
		expect(posted).toEqual([{ name: 'BP_ALERT_GOTIFY', value: 'off' }]);
	});

	it('that closes browser notifications says how many members had them', async () => {
		await show({ category: 'alerts', confirmed: true });

		await page.getByRole('switch', { name: m.admin_settings_browser() }).click();
		await expect.poll(() => text(dialog())).toContain(`${m.admin_settings_outcome_alerts()} 2`);
	});

	it('that stops access tokens says how many, and asks even while access is confirmed', async () => {
		await show({ category: 'api', confirmed: true });

		await choose(m.admin_settings_token_max(), day(90));
		await expect.element(dialog()).toBeVisible();
		expect(text(dialog())).not.toContain(m.admin_settings_outcome_tokens());
		await page.getByRole('button', { name: m.common_cancel() }).click();
		await choose(m.admin_settings_token_max(), day(30));
		await expect.poll(() => text(dialog())).toContain(`${m.admin_settings_outcome_tokens()} 2`);
		await page.getByRole('button', { name: m.common_cancel() }).click();

		await choose(m.admin_settings_api(), m.admin_settings_api_read_only());
		await expect
			.poll(() => text(dialog()))
			.toContain(`${m.admin_settings_outcome_tokens_read()} 1`);
		await page.getByRole('button', { name: m.common_cancel() }).click();

		await choose(m.admin_settings_api(), m.admin_settings_disabled());
		await expect.poll(() => text(dialog())).toContain(`${m.admin_settings_outcome_tokens()} 4`);
		expect(posted).toEqual([]);
	});

	it('that requires two-factor says how many must set it up and how many tokens stop', async () => {
		await show({ category: 'sign-in', confirmed: true, asksCode: true });

		await choose(m.admin_settings_two_factor(), m.admin_settings_two_factor_everyone());

		const said = dialog();
		await expect.element(said).toBeVisible();
		await expect.poll(() => text(said)).toContain(`${m.admin_settings_outcome_two_factor()} 3`);
		expect(text(said)).toContain(`${m.admin_settings_outcome_tokens()} 2`);
	});

	// Loosened, the accounts already held back are not this change's doing.
	it('that asks two-factor of fewer accounts counts none of them', async () => {
		await show({
			category: 'sign-in',
			changed: { BP_REQUIRE_TWO_FACTOR: { value: 'everyone' } },
			confirmed: true,
			asksCode: true
		});

		await choose(m.admin_settings_two_factor(), m.admin_settings_two_factor_admins());

		await expect
			.element(dialog().getByRole('button', { name: m.admin_settings_apply() }))
			.toBeVisible();
		expect(text(dialog())).not.toContain(m.admin_settings_outcome_two_factor());
		expect(text(dialog())).not.toContain(m.admin_settings_outcome_tokens());
	});

	it('that requires two-factor is refused at once to an administrator without it, with the way there', async () => {
		await show({ category: 'sign-in', confirmed: true });

		await choose(m.admin_settings_two_factor(), m.admin_settings_two_factor_everyone());

		await expect
			.poll(() => text(page.getByRole('alert')))
			.toContain(m.admin_settings_two_factor_own_first());
		await expect
			.element(page.getByRole('link', { name: m.admin_settings_two_factor_own_link() }))
			.toHaveAttribute('href', '/settings?view=account');
		expect(dialog().elements()).toHaveLength(0);
		await expect
			.poll(() => text(list(m.admin_settings_two_factor())))
			.toBe(m.admin_settings_two_factor_off());
		expect(posted).toEqual([]);
	});

	it('waits for the save before it, dialog included and from another page too', async () => {
		let answerFirst = () => {};
		answer = () =>
			new Promise((resolve) => {
				answerFirst = () => resolve(Response.json({ type: 'success', status: 200, data: '[{}]' }));
			});
		const { rerender } = await show({ category: 'alerts', confirmed: true });

		await page.getByRole('switch', { name: 'ntfy' }).click();
		await rerender({ category: 'sign-up' });
		await choose(m.admin_settings_registration(), m.admin_settings_registration_open());
		await expect.poll(() => posted.length).toBe(1);
		expect(dialog().elements()).toEqual([]);

		answerFirst();
		await expect.element(dialog()).toBeVisible();
	});

	// Separates « beside the title of its own page » from « of the page open when the answer came »
	// and from « of every page ».
	it('is said saved beside the title of its page, not of the one opened since', async () => {
		let release = () => {};
		const ok = answer;
		answer = () => new Promise<void>((resolve) => (release = resolve)).then(ok);
		const { container, rerender } = await show({ category: 'exchange-rates', confirmed: true });
		const beside = () => container.querySelector('h1')!.parentElement!.textContent;

		await page.getByRole('switch', { name: m.admin_settings_rates() }).click();
		await expect.poll(() => posted.length).toBe(1);
		await rerender({ category: 'sign-up' });
		release();

		await expect.element(page.getByRole('status')).toHaveTextContent(m.common_saved());
		expect(beside()).not.toContain(m.common_saved());
		await rerender({ category: 'exchange-rates' });
		await expect.poll(beside).toContain(m.common_saved());
	});

	it('that takes a while turns a spinner beside it', async () => {
		let finish = () => {};
		answer = () =>
			new Promise((resolve) => {
				finish = () => resolve(Response.json({ type: 'success', status: 200, data: '[{}]' }));
			});
		const { container } = await show({ category: 'alerts', confirmed: true });

		await page.getByRole('switch', { name: 'ntfy' }).click();
		await expect.poll(() => container.querySelectorAll('.spinner-icon').length).toBe(1);

		finish();
		await expect.poll(() => container.querySelectorAll('.spinner-icon').length).toBe(0);
	});

	it('refused puts the old value back and says why under it', async () => {
		answer = async () =>
			Response.json({ type: 'failure', status: 409, data: '[{"settingError":1},"Refused."]' });
		await show({ category: 'exchange-rates', confirmed: true });

		await page.getByRole('switch', { name: m.admin_settings_rates() }).click();

		await expect.element(page.getByRole('alert')).toHaveTextContent('Refused.');
		await expect
			.element(page.getByRole('switch', { name: m.admin_settings_rates() }))
			.toHaveAttribute('aria-checked', 'true');
	});

	it('left without an answer offers to refresh, not to try again', async () => {
		answer = () => Promise.reject(new TypeError('network'));
		await show({ category: 'exchange-rates', confirmed: true });

		await page.getByRole('switch', { name: m.admin_settings_rates() }).click();

		await expect.poll(() => text(page.getByRole('alert'))).toContain(m.admin_settings_no_answer());
		await expect
			.element(page.getByRole('button', { name: m.admin_settings_refresh() }))
			.toBeVisible();
	});
});

describe('what cannot be changed here', () => {
	it('is plain text with where it is set, whatever its value', async () => {
		await show({
			category: 'sign-in',
			changed: { SESSION_TTL_DAYS: { value: '45', fixed: true } }
		});

		await expect.element(page.getByText(day(45))).toBeVisible();
		await expect.element(page.getByText(m.admin_settings_locked())).toBeVisible();
		expect(list(m.admin_settings_session()).elements()).toEqual([]);
	});

	it('names the missing server instead of a switch that would do nothing', async () => {
		await show({ category: 'alerts', changed: { BP_ALERT_GOTIFY: { noServer: true } } });

		await expect.element(page.getByText(m.admin_settings_no_server())).toBeVisible();
		expect(page.getByRole('switch', { name: 'Gotify' }).elements()).toEqual([]);
	});

	it('sends a forgotten password by email to the mail server it lacks', async () => {
		await show({ category: 'sign-in', changed: { BP_PASSWORD_RESET_MAIL: { noServer: true } } });

		await expect.element(page.getByText(m.admin_mail_off())).toBeVisible();
		expect(page.getByRole('switch', { name: m.admin_settings_reset_mail() }).elements()).toEqual(
			[]
		);
	});

	it('is said once when everything is, with no lock on each row', async () => {
		await show({ category: 'alerts', panelOff: true });

		await expect.element(page.getByText(m.admin_settings_panel_off())).toBeVisible();
		expect(page.getByText(m.admin_settings_locked()).elements()).toEqual([]);
		expect(page.getByRole('switch').elements()).toEqual([]);
	});
});

it('offers no inactivity longer than the session', async () => {
	await show({
		category: 'sign-in',
		changed: {
			SESSION_TTL_DAYS: { value: '7' },
			BP_SESSION_IDLE_TIMEOUT_HOURS: { value: '24' }
		}
	});

	await list(m.admin_settings_idle()).click();

	await expect.element(page.getByRole('option').first()).toBeVisible();
	expect(page.getByRole('option').elements()).toHaveLength(
		INSTANCE_SETTINGS.BP_SESSION_IDLE_TIMEOUT_HOURS.length - 1
	);
});

it('offers no backup larger than the requests this server takes', async () => {
	await show({ category: 'imports', changed: { BP_BACKUP_MAX_MB: { most: 30 } } });
	await list(m.admin_settings_backup()).click();
	await expect.element(page.getByRole('option').first()).toBeVisible();
	expect(page.getByRole('option').elements()).toHaveLength(2);
});

it('names the lower limit of the server where it decides the size of a backup', async () => {
	await show({
		category: 'imports',
		changed: { BP_BACKUP_MAX_MB: { value: '9', fixed: true, capped: true } }
	});
	await expect.element(page.getByText(/^9\sMo/)).toBeVisible();
	await expect
		.element(page.getByRole('button', { name: m.admin_settings_capped_info() }))
		.toBeVisible();
});

it('offers no longest life of a token under the shortest, nor the other way round', async () => {
	const labels = async () => {
		await expect.element(page.getByRole('listbox')).toBeVisible();
		return page
			.getByRole('option')
			.elements()
			.map((option) => option.textContent?.trim());
	};
	const { unmount } = await show({
		category: 'api',
		changed: { BP_API_TOKEN_MIN_DAYS: { value: '60' } }
	});
	await list(m.admin_settings_token_max()).click();
	expect(await labels()).not.toContain(day(30));
	await unmount();

	await show({ category: 'api', changed: { BP_API_TOKEN_MAX_DAYS: { value: '7' } } });
	await list(m.admin_settings_token_min()).click();
	expect(await labels()).not.toContain(day(30));
});

it('sets the currency of a new member from the shared picker, and puts it back when cancelled', async () => {
	const picker = page.getByRole('combobox', { name: m.admin_settings_currency(), exact: true });
	const pick = async () => {
		await page.getByRole('button', { name: m.common_combobox_open_list_aria() }).click();
		await picker.fill('CHF');
		await page.getByRole('option', { name: /^CHF/ }).click();
	};
	const { unmount } = await show();
	await expect.element(picker).toHaveValue(expect.stringMatching(/^EUR/));
	await pick();
	await page.getByRole('button', { name: m.common_cancel() }).click();
	await expect.element(picker).toHaveValue(expect.stringMatching(/^EUR/));
	expect(posted).toEqual([]);
	await unmount();

	await show({ confirmed: true });
	await pick();
	await expect.poll(() => posted).toEqual([{ name: 'BP_DEFAULT_CURRENCY', value: 'CHF' }]);
});

it('says nothing of the changes by token while the API only reads', async () => {
	await show({ category: 'api', changed: { BP_API: { value: 'read_only' } } });

	await page.getByRole('button', { name: m.admin_settings_group_limits() }).click();
	await expect.element(list(m.admin_settings_api_rate())).toBeVisible();
	expect(list(m.admin_settings_api_writes()).elements()).toEqual([]);
	expect(list(m.admin_settings_api_deletions()).elements()).toEqual([]);
	expect(list(m.admin_settings_api_delay()).elements()).toEqual([]);
});

it('sets what AI assistants may do, right under the access by token (#1636)', async () => {
	await show({ category: 'api' });
	await list(m.admin_settings_assistant()).click();
	const options = page.getByRole('option');
	expect(options.elements().map((each) => each.textContent?.trim())).toEqual([
		expect.stringContaining(m.admin_settings_enabled()),
		m.admin_settings_api_read_only(),
		m.admin_settings_disabled()
	]);
	await options.nth(1).click();
	await expect.element(dialog()).toBeVisible();
});

it('keeps its first line alone while the API is closed', async () => {
	await show({ category: 'api', changed: { BP_API: { value: 'off' } } });

	await expect.element(list(m.admin_settings_api())).toBeVisible();
	expect(list(m.admin_settings_tokens()).elements()).toEqual([]);
});

describe('the limits, folded at the end of their page (#1878)', () => {
	const limits = (name = m.admin_settings_group_limits()) => page.getByRole('button', { name });

	it('open on a press, and say while folded that something in them was changed', async () => {
		await show({ category: 'api', changed: { BP_API_WRITES_PER_DAY: { value: '1000' } } });

		const changed = m.admin_settings_advanced_changed({ title: m.admin_settings_group_limits() });
		await expect.element(limits(changed)).toHaveAttribute('aria-expanded', 'false');
		expect(list(m.admin_settings_api_writes()).elements()).toEqual([]);
		await limits(changed).click();
		await expect.element(list(m.admin_settings_api_writes())).toBeVisible();
	});

	it('open by themselves for an address that names one of them', async () => {
		at.page.url = new URL('http://localhost/admin/settings/api#setting-BP_API_CONCURRENT_REQUESTS');
		await show({ category: 'api' });

		await expect.element(list(m.admin_settings_api_concurrent())).toBeInViewport();
	});

	it('are on no other page', async () => {
		await show({ category: 'imports' });
		await expect.element(list(m.admin_settings_rows())).toBeVisible();
		expect(limits().elements()).toEqual([]);
	});
});

// The general search opens a setting by its address, whether or not it can be changed there.
it('gives a locked setting, and one with no server, the same address as the others', async () => {
	const { container } = await show({
		category: 'alerts',
		changed: { BP_ALERT_NTFY: { fixed: true }, BP_ALERT_GOTIFY: { noServer: true } }
	});
	for (const name of ADMIN_SETTINGS.alerts)
		expect(container.querySelectorAll(`#setting-${name}`), name).toHaveLength(1);
});

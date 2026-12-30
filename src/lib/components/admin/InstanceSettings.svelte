<script lang="ts">
	import { tick, type ComponentProps } from 'svelte';
	import { fade } from 'svelte/transition';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		INSTANCE_SETTINGS,
		SECURITY_SETTINGS,
		type InstanceSettingName
	} from '$lib/domain/instanceSettings';
	import type { AccessMethod } from '$lib/domain/reauthFields';
	import { createDelayedFlag } from '$lib/delayedFlag.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { PanelSetting, SettingLosses } from '$lib/server/instance/settings';
	import { easeIn, easeOut, MOTION, motionDuration } from '$lib/motion';
	import { cardBase, sectionTitle } from '$lib/styles';
	import MailServer from '$lib/components/admin/MailServer.svelte';
	import AccessConfirmDialog from '$lib/components/AccessConfirmDialog.svelte';
	import Button from '$lib/components/Button.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import SettingRow from '$lib/components/ui/SettingRow.svelte';
	import Spinner from '$lib/components/ui/Spinner.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';

	/** The instance settings an administrator changes from the app (#1737), saved on each change. */
	let {
		rows,
		losses,
		access,
		asksCode,
		panelOff,
		mail
	}: {
		rows: Record<InstanceSettingName, PanelSetting>;
		losses: SettingLosses;
		access: { confirmed: boolean; methods: AccessMethod[] };
		asksCode: boolean;
		/** `BP_ADMIN_SETTINGS=off`: everything is read-only, said once instead of on each row. */
		panelOff: boolean;
		mail: ComponentProps<typeof MailServer>['mail'];
	} = $props();

	type Unit = 'day' | 'hour' | 'minute';
	const quantity = (value: string, unit: Unit) =>
		new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'long' }).format(
			Number(value)
		);
	const count = (value: string) => new Intl.NumberFormat(getLocale()).format(Number(value));
	const days = (value: string) => quantity(value, 'day');
	const size = (value: string) =>
		new Intl.NumberFormat(getLocale(), { style: 'unit', unit: 'megabyte' }).format(Number(value));
	const onOff = (value: string) =>
		value === 'off' ? m.admin_settings_disabled() : m.admin_settings_enabled();
	/** Whole days read as days: « 7 days » rather than « 168 hours ». */
	const hours = (value: string) =>
		Number(value) % 24 === 0 ? days(String(Number(value) / 24)) : quantity(value, 'hour');

	type Row = {
		name: InstanceSettingName;
		label: string;
		info?: string;
		show: (value: string) => string;
		/** Drawn as a switch: the value that is on, then the one that is off. */
		toggle?: [on: string, off: string];
		/** What a way out for alerts lacks when it has no server, unless it is a push service. */
		noServer?: { says: string; info: string };
		/** Searched for in the list of currencies, too long for a plain list. */
		currency?: true;
	};
	type Group = { id: string; title: string; rows: Row[] };

	const groups: Group[] = [
		{
			id: 'signup',
			title: m.admin_settings_group_signup(),
			rows: [
				{
					name: 'REGISTRATION_MODE',
					label: m.admin_settings_registration(),
					info: m.admin_settings_registration_info(),
					show: (value) =>
						value === 'open'
							? m.admin_settings_registration_open()
							: m.admin_settings_registration_invited()
				},
				{
					name: 'INVITATION_TTL_HOURS',
					label: m.admin_settings_invitation(),
					show: hours
				},
				{
					name: 'BP_DEFAULT_CURRENCY',
					label: m.admin_settings_currency(),
					info: m.admin_settings_currency_info(),
					show: (value) => value,
					currency: true
				},
				{
					name: 'BP_PASSWORD_MIN_LENGTH',
					label: m.admin_settings_password(),
					show: (value) => m.admin_settings_characters({ count: value })
				}
			]
		},
		{
			id: 'signin',
			title: m.admin_settings_group_signin(),
			rows: [
				{
					name: 'BP_REQUIRE_TWO_FACTOR',
					label: m.admin_settings_two_factor(),
					info: m.admin_settings_two_factor_info(),
					show: (value) =>
						value === 'everyone'
							? m.admin_settings_two_factor_everyone()
							: value === 'admins'
								? m.admin_settings_two_factor_admins()
								: m.admin_settings_two_factor_off()
				},
				{ name: 'SESSION_TTL_DAYS', label: m.admin_settings_session(), show: days },
				{
					name: 'BP_SESSION_IDLE_TIMEOUT_HOURS',
					label: m.admin_settings_idle(),
					info: m.admin_settings_idle_info(),
					show: hours
				},
				{
					name: 'BP_ACCESS_CONFIRMATION_MINUTES',
					label: m.admin_settings_confirmation(),
					info: m.admin_settings_confirmation_info(),
					show: (value) => quantity(value, 'minute')
				},
				{
					name: 'BP_SECURITY_EVENTS_RETENTION_DAYS',
					label: m.admin_settings_activity(),
					show: days
				}
			]
		},
		{
			id: 'services',
			title: m.admin_settings_group_services(),
			rows: [
				{
					name: 'BP_EXCHANGE_RATES',
					label: m.admin_settings_rates(),
					info: m.admin_settings_rates_info(),
					show: onOff,
					toggle: ['ecb', 'off']
				}
			]
		},
		{
			id: 'alerts',
			title: m.admin_settings_group_alerts(),
			rows: [
				{
					name: 'BP_ALERT_BROWSER',
					label: m.admin_settings_browser(),
					info: m.admin_settings_browser_info(),
					show: onOff,
					toggle: ['on', 'off']
				},
				{
					name: 'BP_ALERT_MAIL',
					label: m.admin_mail_title(),
					info: m.admin_settings_mail_info(),
					show: onOff,
					toggle: ['on', 'off'],
					noServer: { says: m.admin_mail_off(), info: m.admin_mail_off_info() }
				},
				{
					name: 'BP_ALERT_NTFY',
					label: 'ntfy',
					info: m.admin_settings_ntfy_info(),
					show: onOff,
					toggle: ['on', 'off']
				},
				{
					name: 'BP_ALERT_GOTIFY',
					label: 'Gotify',
					info: m.admin_settings_gotify_info(),
					show: onOff,
					toggle: ['on', 'off']
				},
				{
					name: 'BP_ALERT_APPRISE',
					label: 'Apprise',
					info: m.admin_settings_apprise_info(),
					show: onOff,
					toggle: ['on', 'off']
				}
			]
		},
		{
			id: 'api',
			title: m.api_title(),
			rows: [
				{
					name: 'BP_API',
					label: m.admin_settings_api(),
					info: m.api_info(),
					show: (value) => (value === 'read_only' ? m.admin_settings_api_read_only() : onOff(value))
				},
				{ name: 'BP_API_TOKEN_MAX_DAYS', label: m.admin_settings_token_max(), show: days },
				{ name: 'BP_API_TOKEN_MIN_DAYS', label: m.admin_settings_token_min(), show: days },
				{ name: 'BP_API_TOKENS_PER_MEMBER', label: m.admin_settings_tokens(), show: count },
				{
					name: 'BP_API_WRITES_PER_DAY',
					label: m.admin_settings_api_writes(),
					info: m.admin_settings_api_writes_info(),
					show: count
				},
				{
					name: 'BP_API_DELETIONS_PER_DAY',
					label: m.admin_settings_api_deletions(),
					info: m.admin_settings_api_writes_info(),
					show: count
				},
				{
					name: 'BP_API_DELETE_DELAY_DAYS',
					label: m.admin_settings_api_delay(),
					info: m.admin_settings_api_delay_info(),
					show: days
				}
			]
		},
		{
			id: 'receipts',
			title: m.receipts_heading(),
			rows: [
				{ name: 'BP_RECEIPT_MAX_MB', label: m.admin_settings_receipt_size(), show: size },
				{
					name: 'BP_RECEIPTS_MEMBER_QUOTA_MB',
					label: m.admin_settings_receipt_room(),
					info: m.admin_settings_receipt_room_info(),
					show: size
				}
			]
		}
	];
	const advanced: Group = {
		id: 'advanced',
		title: m.admin_settings_group_advanced(),
		rows: [
			{ name: 'IMPORT_RATE_LIMIT_MAX_ATTEMPTS', label: m.admin_settings_uploads(), show: count },
			{ name: 'BP_EXPORTS_PER_15_MINUTES', label: m.admin_settings_exports(), show: count },
			{
				name: 'BP_IMPORT_MAX_ROWS',
				label: m.admin_settings_rows(),
				info: m.admin_settings_rows_info(),
				show: count
			},
			{ name: 'CSV_MAX_COLUMNS', label: m.admin_settings_columns(), show: count },
			{ name: 'COLUMN_MAPPINGS_PER_USER', label: m.admin_settings_mappings(), show: count },
			{
				name: 'BP_BACKUP_MAX_MB',
				label: m.admin_settings_backup(),
				info: m.admin_settings_backup_info(),
				show: size
			},
			{
				name: 'BP_TRANSFER_PAIR_WINDOW_DAYS',
				label: m.admin_settings_transfer(),
				info: m.admin_settings_transfer_info(),
				show: days
			},
			{ name: 'BP_API_RATE_LIMIT_PER_MINUTE', label: m.admin_settings_api_rate(), show: count },
			{ name: 'BP_API_CONCURRENT_REQUESTS', label: m.admin_settings_api_concurrent(), show: count }
		]
	};

	/** What was just chosen and is not in force yet, shown at once and dropped when it is refused. */
	let chosen = $state<Partial<Record<InstanceSettingName, string>>>({});
	const shown = (name: InstanceSettingName) => chosen[name] ?? rows[name].value;

	let confirming = $state<{ row: Row; group: string; value: string } | null>(null);
	let failure = $state<{
		name: InstanceSettingName;
		message: string;
		answered: boolean;
		/** The administrator's own two-factor is what is missing: the line links to it. */
		ownFactor?: boolean;
	} | null>(null);
	let saving = $state<InstanceSettingName | null>(null);
	const slow = createDelayedFlag();
	// Two effects: `set` reads `shown`, so a cleanup in the same one would drop the timer it starts.
	$effect(() => {
		slow.set(saving !== null);
	});
	$effect(() => () => slow.destroy());

	const saved = createFlash();
	let savedGroup = $state('');
	let advancedOpen = $state(false);
	const advancedChanged = $derived(
		advanced.rows.some(({ name }) => rows[name].value !== rows[name].fallback)
	);

	/** With the API closed, what its tokens may do has nothing to say; read-only, nor how much they change. */
	const openRows = (group: Group) => {
		if (group.id !== 'api' || shown('BP_API') === 'on') return group.rows;
		if (shown('BP_API') === 'off') return group.rows.slice(0, 1);
		return group.rows.filter(({ name }) => name !== 'BP_API_WRITES_PER_DAY');
	};

	/** What the change ends or opens to others, which the administrator reads before making it. */
	function outcomes(row: Row, value: string): { what: string; becomes: string }[] {
		if (row.name === 'REGISTRATION_MODE') {
			return value === 'open'
				? [{ what: m.admin_settings_outcome_who(), becomes: m.admin_settings_outcome_anyone() }]
				: [];
		}
		if (row.name === 'SESSION_TTL_DAYS' || row.name === 'BP_SESSION_IDLE_TIMEOUT_HOURS') {
			const { sessions, own } = losses[row.name][value] ?? { sessions: 0, own: false };
			return [
				...(sessions > 0
					? [{ what: m.admin_settings_outcome_sessions(), becomes: count(String(sessions)) }]
					: []),
				...(own
					? [{ what: m.admin_settings_outcome_own(), becomes: m.admin_settings_outcome_ended() }]
					: [])
			];
		}
		if (row.name === 'BP_REQUIRE_TWO_FACTOR') {
			const heldBack = (by: string) =>
				losses.BP_REQUIRE_TWO_FACTOR[by as 'admins' | 'everyone'] ?? { members: 0, tokens: 0 };
			// Those the value in force already holds back are not this change's doing.
			const [next, already] = [heldBack(value), heldBack(rows[row.name].value)];
			const members = next.members - already.members;
			const tokens = next.tokens - already.tokens;
			return [
				...(members > 0
					? [{ what: m.admin_settings_outcome_two_factor(), becomes: count(String(members)) }]
					: []),
				...(tokens > 0
					? [{ what: m.admin_settings_outcome_tokens(), becomes: count(String(tokens)) }]
					: [])
			];
		}
		if (row.name === 'BP_API') {
			// Reopened to reading, a closed API takes nothing away.
			if (value === 'on' || rows.BP_API.value === 'off') return [];
			const [what, tokens] =
				value === 'off'
					? [m.admin_settings_outcome_tokens(), losses.BP_API.off]
					: [m.admin_settings_outcome_tokens_read(), losses.BP_API.read_only];
			return tokens > 0 ? [{ what, becomes: count(String(tokens)) }] : [];
		}
		if (row.name === 'BP_API_TOKEN_MAX_DAYS') {
			const ended = losses.BP_API_TOKEN_MAX_DAYS[value] ?? 0;
			return ended > 0
				? [{ what: m.admin_settings_outcome_tokens(), becomes: count(String(ended)) }]
				: [];
		}
		if (row.name === 'BP_SECURITY_EVENTS_RETENTION_DAYS') {
			const erased = losses[row.name][value] ?? 0;
			return erased > 0
				? [{ what: m.admin_settings_outcome_erased(), becomes: count(String(erased)) }]
				: [];
		}
		if (value === 'off' && row.name in losses.alertMembers) {
			const members = losses.alertMembers[row.name as keyof typeof losses.alertMembers];
			return members > 0
				? [{ what: m.admin_settings_outcome_alerts(), becomes: count(String(members)) }]
				: [];
		}
		return [];
	}

	function options(row: Row) {
		const { fallback } = rows[row.name];
		const offered = INSTANCE_SETTINGS[row.name] as readonly string[];
		const { most = Infinity } = rows[row.name];
		const fits = (value: string) => {
			if (Number(value) > most) return false;
			// A session cannot sit unused for longer than it lasts.
			if (row.name === 'BP_SESSION_IDLE_TIMEOUT_HOURS')
				return Number(value) <= Number(shown('SESSION_TTL_DAYS')) * 24;
			if (row.name === 'BP_API_TOKEN_MIN_DAYS')
				return Number(value) <= Number(shown('BP_API_TOKEN_MAX_DAYS'));
			if (row.name === 'BP_API_TOKEN_MAX_DAYS')
				return Number(value) >= Number(shown('BP_API_TOKEN_MIN_DAYS'));
			return true;
		};
		return offered
			.filter((value) => fits(value) || value === shown(row.name))
			.map((value) => ({
				value,
				label: row.show(value),
				hint: value === fallback ? m.admin_settings_default() : undefined
			}));
	}

	// The whole path: a change that waited its turn may leave after the page did.
	const SAVE = `${resolve('/admin')}?/saveInstanceSetting`;
	// One change at a time, its dialog included: each answer carries the cookie the next one presents.
	let queue: Promise<void> = Promise.resolve();
	let confirmed = () => {};

	/** Opens the dialog, and ends when it closes. */
	function confirm(row: Row, group: string, value: string): Promise<void> {
		confirming = { row, group, value };
		return new Promise((resolve) => (confirmed = resolve));
	}

	function change(row: Row, group: string, value: string): void {
		if (value === shown(row.name)) return;
		failure = null;
		// The server refuses it too: said at once, before a password is asked for nothing.
		if (row.name === 'BP_REQUIRE_TWO_FACTOR' && value !== 'off' && !asksCode) {
			const message = m.admin_settings_two_factor_own_first();
			failure = { name: row.name, message, answered: true, ownFactor: true };
			// Shown, then put back: a value that never moved would leave the list on the refused one.
			chosen[row.name] = value;
			void tick().then(() => delete chosen[row.name]);
			return;
		}
		chosen[row.name] = value;
		queue = queue.then(() => {
			const asks =
				SECURITY_SETTINGS.includes(row.name) ||
				!access.confirmed ||
				outcomes(row, value).length > 0;
			return asks ? confirm(row, group, value) : save(row, group, value);
		});
	}

	async function save(row: Row, group: string, value: string): Promise<void> {
		saving = row.name;
		try {
			const body = new FormData();
			body.set('name', row.name);
			body.set('value', value);
			const response = await fetch(SAVE, {
				method: 'POST',
				signal: AbortSignal.timeout(30_000),
				headers: { 'x-sveltekit-action': 'true' },
				body
			});
			const result = deserialize(await response.text());
			await invalidateAll();
			// A session that ended, or the server's own error page: the value may be stored or not.
			if (result.type === 'redirect' || result.type === 'error') throw new Error(result.type);
			if (result.type === 'success') return done(group);
			// The confirmation ended since the page was read: ask for it, on the same change.
			if (!access.confirmed) {
				saving = null;
				return await confirm(row, group, value);
			}
			const message = result.data?.settingError;
			failure = {
				name: row.name,
				message: typeof message === 'string' ? message : m.error_generic_description(),
				answered: true
			};
		} catch {
			failure = { name: row.name, message: m.admin_settings_no_answer(), answered: false };
		} finally {
			saving = null;
			// Unless it was changed again meanwhile and waits its turn.
			if (chosen[row.name] === value) delete chosen[row.name];
		}
	}

	function done(group: string): void {
		savedGroup = group;
		saved.show();
	}

	async function closed(): Promise<void> {
		const name = confirming?.row.name;
		confirming = null;
		confirmed();
		if (!name) return;
		delete chosen[name];
		await tick();
		document.getElementById(`setting-${name}`)?.focus();
	}
</script>

{#snippet title(group: Group)}
	<div class="flex items-center gap-2">
		<h2 class={sectionTitle}>{group.title}</h2>
		{@render mark(group.id)}
	</div>
{/snippet}

{#snippet mark(id: string)}
	{#if saved.on && savedGroup === id}
		<span
			class="flex items-center gap-1 text-sm text-emerald-700"
			aria-hidden="true"
			out:fade={{ duration: motionDuration(MOTION.popoverOutMs), easing: easeIn }}
		>
			<Icon name="check" draw />{m.common_saved()}
		</span>
	{/if}
{/snippet}

{#snippet setting(row: Row, group: string)}
	{@const { fixed, capped, noServer } = rows[row.name]}
	<SettingRow
		id={fixed || noServer ? undefined : `setting-${row.name}`}
		label={row.label}
		info={noServer ? undefined : row.info}
		{control}
		{below}
	/>
	{#snippet control()}
		{#if noServer}
			<span class="flex shrink-0 items-center text-sm text-zinc-500">
				{row.noServer?.says ?? m.admin_settings_no_server()}
				<span class="-mr-3">
					<InfoTip text={row.noServer?.info ?? m.admin_settings_no_server_info()} />
				</span>
			</span>
		{:else if fixed}
			<span class="flex shrink-0 items-center text-sm text-zinc-900">
				{row.show(shown(row.name))}
				{#if !panelOff}
					<span class="ml-3 inline-flex items-center gap-1 text-xs text-zinc-500">
						<Icon name="lock" class="h-3.5 w-3.5" />{m.admin_settings_locked()}
					</span>
					<span class="-mr-3">
						<InfoTip
							text={capped
								? m.admin_settings_capped_info()
								: m.admin_settings_locked_info({ name: row.name })}
						/>
					</span>
				{/if}
			</span>
		{:else}
			<span class="flex shrink-0 items-center gap-2" aria-busy={saving === row.name}>
				{#if saving === row.name && slow.shown}<Spinner size={14} />{/if}
				{#if row.toggle}
					{@const [on, off] = row.toggle}
					<Switch
						id="setting-{row.name}"
						checked={shown(row.name) === on}
						ariaLabel={row.label}
						onchange={(next) => change(row, group, next ? on : off)}
					/>
				{:else if row.currency}
					<CurrencyPicker
						id="setting-{row.name}"
						class="w-36 sm:w-48"
						value={shown(row.name)}
						ariaLabel={row.label}
						onValueChange={(value) => change(row, group, value)}
					/>
				{:else}
					<Select
						id="setting-{row.name}"
						class="!w-36 sm:!w-48"
						options={options(row)}
						value={shown(row.name)}
						ariaLabel="{row.label}, {row.show(shown(row.name))}"
						onValueChange={(value) => change(row, group, value)}
					/>
				{/if}
			</span>
		{/if}
	{/snippet}
	{#snippet below()}
		{#if failure?.name === row.name}
			<p
				role="alert"
				in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
				class="flex flex-wrap items-center gap-x-2 pb-3 text-sm text-rose-700"
			>
				{failure.message}
				{#if !failure.answered}
					<TapLink onclick={() => location.reload()}>{m.admin_settings_refresh()}</TapLink>
				{/if}
				{#if failure.ownFactor}
					<TapLink href="{resolve('/settings')}?view=account">
						{m.admin_settings_two_factor_own_link()}
					</TapLink>
				{/if}
			</p>
		{/if}
	{/snippet}
{/snippet}

<p role="status" class="sr-only">{saved.on ? m.common_saved() : ''}</p>

<div class="max-w-3xl space-y-6">
	{#if panelOff}
		<p class="text-sm text-zinc-600">{m.admin_settings_panel_off()}</p>
	{/if}

	{#each groups as group (group.id)}
		<section class="space-y-2">
			{@render title(group)}
			<div class="{cardBase} divide-y divide-zinc-100 px-5 py-1">
				{#each openRows(group) as row (row.name)}
					{@render setting(row, group.id)}
				{/each}
			</div>
		</section>
		{#if group.id === 'alerts'}<MailServer {mail} />{/if}
	{/each}

	<section class="space-y-2">
		<h2 class={sectionTitle}>{m.settings_export_heading()}</h2>
		<div class="{cardBase} px-5 py-1">
			<SettingRow label={m.pdf_style_title()} info={m.pdf_style_everyone_info()}>
				{#snippet control()}
					<Button href={resolve('/admin/pdf')} variant="secondary" size="sm" class="max-lg:h-11">
						{m.pdf_style_customize()}
					</Button>
				{/snippet}
			</SettingRow>
		</div>
	</section>

	<section class="relative">
		<div class="pointer-events-none absolute top-0 right-8 flex h-11 items-center">
			{@render mark(advanced.id)}
		</div>
		<Collapsible
			label={advancedChanged
				? m.admin_settings_advanced_changed({ title: advanced.title })
				: advanced.title}
			open={advancedOpen}
			ontoggle={() => (advancedOpen = !advancedOpen)}
			class="min-h-11 !px-0 !text-sm"
		>
			<div
				in:fade|global={{ duration: motionDuration(MOTION.pageFadeMs), easing: easeOut }}
				class="mt-2 {cardBase} divide-y divide-zinc-100 px-5 py-1"
			>
				{#each advanced.rows as row (row.name)}
					{@render setting(row, advanced.id)}
				{/each}
			</div>
		</Collapsible>
	</section>
</div>

{#if confirming}
	{@const { row, group, value } = confirming}
	{@const security = SECURITY_SETTINGS.includes(row.name)}
	{@const consequences = outcomes(row, value)}
	{#snippet details()}<OutcomeList rows={consequences} />{/snippet}
	<AccessConfirmDialog
		open
		action={security ? '?/saveSecuritySetting' : '?/saveInstanceSetting'}
		errorKey="settingError"
		title={m.admin_settings_change_title({
			label: row.label,
			from: row.show(rows[row.name].value),
			to: row.show(value)
		})}
		description={security || access.confirmed
			? undefined
			: m.admin_settings_confirm_window({
					minutes: quantity(rows.BP_ACCESS_CONFIRMATION_MINUTES.value, 'minute')
				})}
		confirmLabel={m.admin_settings_apply()}
		tone={consequences.length > 0 ? 'danger' : 'default'}
		{access}
		full={security ? { asksCode } : undefined}
		fields={{ name: row.name, value }}
		details={consequences.length > 0 ? details : undefined}
		onSaved={async () => {
			await invalidateAll();
			done(group);
		}}
		onClose={closed}
	/>
{/if}

<script lang="ts">
	import { tick, type ComponentProps, type Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		ADMIN_SETTINGS,
		ADMIN_SETTINGS_CATEGORIES,
		FOLDED_SETTINGS,
		type AdminSettingsCategory
	} from '$lib/domain/adminSettings';
	import {
		INSTANCE_SETTINGS,
		SECURITY_SETTINGS,
		type InstanceSettingName
	} from '$lib/domain/instanceSettings';
	import { CRYPTO_SOURCE, isPriceSource, PRICE_SOURCE_NAMES } from '$lib/domain/priceSources';
	import type { AccessMethod } from '$lib/domain/reauthFields';
	import { createDelayedFlag } from '$lib/delayedFlag.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import * as m from '$lib/paraglide/messages';
	import { ADMIN_SETTINGS_LABELS } from '$lib/navigation/adminSettings';
	import type { PanelSetting, SettingLosses } from '$lib/server/instance/settings';
	import { easeIn, easeOut, MOTION, motionDuration } from '$lib/motion';
	import { cardBase, pageTitle, sectionTitle } from '$lib/styles';
	import { count, quantity, SETTING_ROWS, type SettingRowText } from './settingRows';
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
		mail,
		category,
		ai
	}: {
		rows: Record<InstanceSettingName, PanelSetting>;
		losses: SettingLosses;
		access: { confirmed: boolean; methods: AccessMethod[] };
		asksCode: boolean;
		/** `BP_ADMIN_SETTINGS=off`: everything is read-only, said once instead of on each row. */
		panelOff: boolean;
		mail: ComponentProps<typeof MailServer>['mail'];
		/** The page drawn. One instance draws them all, so a change under way outlives the move. */
		category: AdminSettingsCategory;
		/** The page about AI, whose stop is not one of these settings. */
		ai: Snippet;
	} = $props();

	type Row = SettingRowText & { name: InstanceSettingName };

	/** What was just chosen and is not in force yet, shown at once and dropped when it is refused. */
	let chosen = $state<Partial<Record<InstanceSettingName, string>>>({});
	const shown = (name: InstanceSettingName) => chosen[name] ?? rows[name].value;
	const categoryOf = (name: InstanceSettingName) =>
		ADMIN_SETTINGS_CATEGORIES.find((id) =>
			(ADMIN_SETTINGS[id] as readonly InstanceSettingName[]).includes(name)
		)!;

	let confirming = $state<{ row: Row; value: string } | null>(null);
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
	let savedOn = $state<AdminSettingsCategory | null>(null);

	const row = (name: InstanceSettingName): Row => ({ name, ...SETTING_ROWS[name] });
	const TOKEN_CHANGES: readonly InstanceSettingName[] = [
		'BP_API_WRITES_PER_DAY',
		'BP_API_DELETIONS_PER_DAY',
		'BP_API_DELETE_DELAY_DAYS'
	];
	/** With the API closed, what its tokens may do has nothing to say; read-only, nor how much they change. */
	const drawn = $derived.by(() => {
		const names: readonly InstanceSettingName[] = ADMIN_SETTINGS[category];
		if (category !== 'api' || shown('BP_API') === 'on') return names;
		if (shown('BP_API') === 'off') return names.slice(0, 1);
		return names.filter((name) => !TOKEN_CHANGES.includes(name));
	});
	const folded = $derived(drawn.filter((name) => FOLDED_SETTINGS.includes(name)));
	const foldedChanged = $derived(folded.some((name) => rows[name].value !== rows[name].fallback));
	let limitsOpen = $state(false);
	// An address that names a folded setting opens the fold, then lands on it.
	$effect(() => {
		const target = page.url.hash.slice(1);
		if (!FOLDED_SETTINGS.some((name) => target === `setting-${name}`)) return;
		limitsOpen = true;
		void tick().then(() => document.getElementById(target)?.scrollIntoView({ block: 'center' }));
	});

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
		if (row.name === 'BP_SECURITY_PRICES' || row.name === 'BP_CRYPTO_PRICES') {
			if (!isPriceSource(value)) return [];
			const source = PRICE_SOURCE_NAMES[value];
			return [
				{
					what: m.admin_settings_prices_sent({ source }),
					becomes: m.admin_settings_prices_sent_what()
				},
				...(value === CRYPTO_SOURCE
					? []
					: [
							{
								what: m.admin_settings_prices_terms({ source }),
								becomes:
									value === 'yahoo'
										? m.admin_settings_prices_yahoo()
										: m.admin_settings_prices_eodhd()
							}
						])
			];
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
		const { most = Infinity, missingKey } = rows[row.name];
		const fits = (value: string) => {
			if (value === missingKey) return false;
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
	const SAVE = `${resolve('/admin/settings/[[category=adminSettings]]', {})}?/saveInstanceSetting`;
	// One change at a time, its dialog included: each answer carries the cookie the next one presents.
	let queue: Promise<void> = Promise.resolve();
	let confirmed = () => {};

	/** Opens the dialog, and ends when it closes. */
	function confirm(row: Row, value: string): Promise<void> {
		confirming = { row, value };
		return new Promise((resolve) => (confirmed = resolve));
	}

	function change(row: Row, value: string): void {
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
			return asks ? confirm(row, value) : save(row, value);
		});
	}

	async function save(row: Row, value: string): Promise<void> {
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
			if (result.type === 'success') return done(row.name);
			// The confirmation ended since the page was read: ask for it, on the same change.
			if (!access.confirmed) {
				saving = null;
				return await confirm(row, value);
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

	/** Said beside the title of the page the setting is on, which may no longer be the one open. */
	function done(name: InstanceSettingName): void {
		savedOn = categoryOf(name);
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

{#snippet setting(row: Row)}
	{@const { fixed, capped, noServer } = rows[row.name]}
	<SettingRow
		id={fixed || noServer ? undefined : `setting-${row.name}`}
		label={row.label()}
		info={noServer ? undefined : row.info?.()}
		{control}
		{below}
	/>
	{#snippet control()}
		{#if noServer}
			<span id="setting-{row.name}" class="flex shrink-0 items-center text-sm text-zinc-500">
				{row.noServer?.says() ?? m.admin_settings_no_server()}
				<span class="-mr-3">
					<InfoTip text={row.noServer?.info() ?? m.admin_settings_no_server_info()} />
				</span>
			</span>
		{:else if fixed}
			<span id="setting-{row.name}" class="flex shrink-0 items-center text-sm text-zinc-900">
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
						ariaLabel={row.label()}
						onchange={(next) => change(row, next ? on : off)}
					/>
				{:else if row.currency}
					<CurrencyPicker
						id="setting-{row.name}"
						class="w-36 sm:w-48"
						value={shown(row.name)}
						ariaLabel={row.label()}
						onValueChange={(value) => change(row, value)}
					/>
				{:else}
					<Select
						id="setting-{row.name}"
						class="!w-36 sm:!w-48"
						options={options(row)}
						value={shown(row.name)}
						ariaLabel="{row.label()}, {row.show(shown(row.name))}"
						onValueChange={(value) => change(row, value)}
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

<div class="max-w-3xl space-y-2">
	<div class="flex items-center gap-2 lg:min-h-11">
		<!-- On a phone the category is the page; from `lg` it is a section beside the list. -->
		<h1 class="{pageTitle} lg:hidden">{ADMIN_SETTINGS_LABELS[category].label()}</h1>
		<h2 class="{sectionTitle} hidden lg:block">{ADMIN_SETTINGS_LABELS[category].label()}</h2>
		{#if saved.on && savedOn === category}
			<span
				class="flex items-center gap-1 text-sm text-emerald-700"
				aria-hidden="true"
				out:fade={{ duration: motionDuration(MOTION.popoverOutMs), easing: easeIn }}
			>
				<Icon name="check" draw />{m.common_saved()}
			</span>
		{/if}
	</div>
	{#if category === 'ai'}
		{@render ai()}
	{:else}
		{#if panelOff}
			<p class="text-sm text-zinc-600">{m.admin_settings_panel_off()}</p>
		{/if}
		<div class="{cardBase} divide-y divide-zinc-100 px-5 py-1">
			{#each drawn as name (name)}
				{#if !folded.includes(name)}{@render setting(row(name))}{/if}
			{/each}
			{#if category === 'receipts'}{@render pdfStyle()}{/if}
		</div>
		{#if category === 'alerts'}
			<div class="pt-4"><MailServer {mail} /></div>
		{/if}
		{#if folded.length > 0}
			<Collapsible
				label={foldedChanged
					? m.admin_settings_advanced_changed({ title: m.admin_settings_group_limits() })
					: m.admin_settings_group_limits()}
				open={limitsOpen}
				ontoggle={() => (limitsOpen = !limitsOpen)}
				class="min-h-11 !px-0 !text-sm"
			>
				<div
					in:fade|global={{ duration: motionDuration(MOTION.pageFadeMs), easing: easeOut }}
					class="mt-2 {cardBase} divide-y divide-zinc-100 px-5 py-1"
				>
					{#each folded as name (name)}
						{@render setting(row(name))}
					{/each}
				</div>
			</Collapsible>
		{/if}
	{/if}
</div>

{#snippet pdfStyle()}
	<SettingRow label={m.pdf_style_title()} info={m.pdf_style_everyone_info()}>
		{#snippet control()}
			<Button href={resolve('/admin/pdf')} variant="secondary" size="sm" class="max-lg:h-11">
				{m.pdf_style_customize()}
			</Button>
		{/snippet}
	</SettingRow>
{/snippet}

{#if confirming}
	{@const { row, value } = confirming}
	{@const security = SECURITY_SETTINGS.includes(row.name)}
	{@const consequences = outcomes(row, value)}
	{#snippet details()}<OutcomeList rows={consequences} />{/snippet}
	<AccessConfirmDialog
		open
		action={security ? '?/saveSecuritySetting' : '?/saveInstanceSetting'}
		errorKey="settingError"
		title={m.admin_settings_change_title({
			label: row.label(),
			from: row.show(rows[row.name].value),
			to: row.show(value)
		})}
		description={security || access.confirmed
			? undefined
			: m.admin_settings_confirm_window({
					minutes: quantity(rows.BP_ACCESS_CONFIRMATION_MINUTES.value, 'minute')
				})}
		confirmLabel={m.admin_settings_apply()}
		tone={consequences.length > 0 && !row.name.endsWith('_PRICES') ? 'danger' : 'default'}
		{access}
		full={security ? { asksCode } : undefined}
		fields={{ name: row.name, value }}
		details={consequences.length > 0 ? details : undefined}
		onSaved={async () => {
			await invalidateAll();
			done(row.name);
		}}
		onClose={closed}
	/>
{/if}

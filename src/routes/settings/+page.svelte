<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { getAssistantOpener, keepChoice } from '$lib/assistant/access';
	import { enhance } from '$lib/forms/enhance';
	import { tick } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import EmailDialog from '$lib/components/EmailDialog.svelte';
	import ProfileDialog from '$lib/components/ProfileDialog.svelte';
	import RecoveryCodes from '$lib/components/RecoveryCodes.svelte';
	import TotpSetupFields from '$lib/components/TotpSetupFields.svelte';
	import SecurityActivityList from '$lib/components/SecurityActivityList.svelte';
	import SessionList from '$lib/components/SessionList.svelte';
	import EndSessionDialog, { type EndedSession } from '$lib/components/EndSessionDialog.svelte';
	import SeeAll from '$lib/components/ui/SeeAll.svelte';
	import ReceiptReturn from '$lib/components/ReceiptReturn.svelte';
	import {
		BACKUP_JSON_NAME,
		readBackupArchive,
		type BackupArchive
	} from '$lib/domain/receipts/archive';
	import { megabytesDown } from '$lib/domain/megabytes';
	import { photoWeightCookie } from '$lib/domain/receipts/photoFormats';
	import { isZip } from '$lib/zip/read';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import BannerLines from '$lib/components/ui/BannerLines.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import FileDropZone from '$lib/components/ui/FileDropZone.svelte';
	import NewPasswordField from '$lib/components/ui/NewPasswordField.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
	import Switch from '$lib/components/Switch.svelte';
	import SwitchSetting from '$lib/components/ui/SwitchSetting.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import {
		cardBase,
		inputBase,
		pageShell,
		pageTitle,
		sectionTitle,
		transitionHover
	} from '$lib/styles';
	import { emailLinkCode } from '$lib/domain/emailLink';
	import { pageOf, shownCount } from '$lib/domain/paging';
	import Badge from '$lib/components/ui/Badge.svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getEmailInitials } from '$lib/domain/initials';
	import { nameInitials } from '$lib/domain/personName';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import { shownIdentity } from '$lib/shownIdentity';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import ExportDialog from '$lib/components/export/ExportDialog.svelte';
	import { EXPORT_FORMAT_TEXT } from '$lib/components/export/formatText';
	import { EXPORT_FORMATS } from '$lib/domain/exportFormats';
	import * as m from '$lib/paraglide/messages';
	import { getLocale, setLocale, locales, type Locale } from '$lib/paraglide/runtime';
	import {
		isPrimaryLook,
		isTheme,
		THEME_COLORS,
		themeColorMedia,
		PRIMARY_LOOKS,
		THEMES,
		type PrimaryLook,
		type Theme
	} from '$lib/domain/appearance';
	import type { PageProps } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';

	const LOCALE_LABELS: Record<Locale, () => string> = {
		fr: m.settings_language_fr,
		en: m.settings_language_en
	};

	const PRIMARY_LOOK_LABELS: Record<PrimaryLook, () => string> = {
		lime: m.settings_primary_look_lime,
		classic: m.settings_primary_look_classic
	};

	let profileOpen = $state(false);
	let emailOpen = $state(false);
	/** The code of the mail's link, or whether this browser has nothing waiting for it. */
	let emailCode = $state('');
	let emailLinkElsewhere = $state(false);
	async function readEmailLink(): Promise<void> {
		const code = emailLinkCode(location.hash);
		if (!code) return;
		// Once the router has started, which the first call does not wait for.
		await tick();
		replaceState(resolve('/settings?view=account'), {});
		emailLinkElsewhere = data.pendingEmail === null;
		if (emailLinkElsewhere) return;
		emailCode = code;
		emailOpen = true;
	}
	afterNavigate(readEmailLink);
	let exportOpen = $state(false);
	const exportFormatNames = new Intl.ListFormat(getLocale()).format(
		EXPORT_FORMATS.map((id) => EXPORT_FORMAT_TEXT[id].label)
	);

	// One radio tile for both appearance choices, so the two rows read as one control family.
	const choiceTile =
		'flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-700 transition-colors hover:border-zinc-300 has-checked:border-zinc-900 has-checked:text-zinc-950 has-checked:ring-1 has-checked:ring-zinc-900 has-checked:hover:border-zinc-900 has-focus-visible:ring-2 has-focus-visible:ring-zinc-900 has-focus-visible:ring-offset-2';

	const THEME_LABELS: Record<Theme, () => string> = {
		system: m.settings_theme_system,
		light: m.settings_theme_light,
		dark: m.settings_theme_dark
	};

	let { data, form }: PageProps = $props();
	let backupRefused = $derived(data.backupRefused);
	let backupStarted = $state(false);
	const view = $derived(data.view);
	const views = $derived([
		{ id: 'preferences', label: m.settings_view_preferences() },
		{ id: 'account', label: m.settings_view_account() },
		{ id: 'data', label: m.settings_view_data() }
	] as const);

	let primaryLookForm = $state<HTMLFormElement | null>(null);
	let baseCurrencyForm = $state<HTMLFormElement | null>(null);
	// The checked radio. Follows the server's answer, and falls back to it when a post fails, so the
	// radios never show a look the page does not have.
	let chosenLook = $derived(data.primaryLook);
	let themeForm = $state<HTMLFormElement | null>(null);
	let chosenTheme = $derived(data.theme);
	let lighterPhotos = $derived(data.lighterPhotos);

	const openAssistant = getAssistantOpener();
	let assistantUnsaved = $state(false);
	async function chooseAssistant(on: boolean): Promise<void> {
		const host = data.assistant!.host;
		// An AI that runs elsewhere is agreed to where it says what it receives.
		if (on && host !== null) return openAssistant?.();
		assistantUnsaved = !(await keepChoice(on ? 'on' : 'off', host));
	}

	const shown = (count: number) => shownCount(pageOf(count, null), getLocale());
	const listRows = (counts: NonNullable<PageProps['data']['lists']>) => {
		return [
			{
				id: 'tags',
				href: resolve('/settings/tags'),
				label: m.tags_settings_heading(),
				count: shown(counts.tags)
			},
			{
				id: 'comptes',
				href: resolve('/settings/accounts'),
				label: m.accounts_settings_heading(),
				count: shown(counts.accounts)
			},
			{
				id: 'column-mappings',
				href: resolve('/settings/remembered-columns'),
				label: m.settings_mappings_heading(),
				count: shown(counts.columnMappings)
			},
			{
				id: 'remembered-accounts',
				href: resolve('/settings/remembered-accounts'),
				label: m.settings_remembered_accounts_heading(),
				count: shown(counts.rememberedAccounts)
			}
		];
	};

	const dateTimeFormatter = new Intl.DateTimeFormat(getLocale(), {
		dateStyle: 'medium',
		timeStyle: 'short'
	});

	function formatDate(value: Date | string | null): string {
		if (!value) return '—';
		return dateTimeFormatter.format(new Date(value));
	}

	// Password modal
	let passwordModalOpen = $state(false);
	let newPasswordValue = $state('');
	let confirmPasswordValue = $state('');
	let confirmPasswordTouched = $state(false);

	// Inline errors (triggered on blur)
	const passwordMismatch = $derived(
		confirmPasswordTouched &&
			confirmPasswordValue.length > 0 &&
			newPasswordValue !== confirmPasswordValue
	);
	// Disabled state independent of blur (current value)
	const submitDisabled = $derived(
		(newPasswordValue.length > 0 && [...newPasswordValue].length < data.passwordMinLength) ||
			(newPasswordValue.length > 0 &&
				confirmPasswordValue.length > 0 &&
				newPasswordValue !== confirmPasswordValue)
	);

	function openPasswordModal() {
		newPasswordValue = '';
		confirmPasswordValue = '';
		confirmPasswordTouched = false;
		passwordModalOpen = true;
	}

	function closePasswordModal() {
		passwordModalOpen = false;
		newPasswordValue = '';
		confirmPasswordValue = '';
		confirmPasswordTouched = false;
	}

	// TOTP modal (enabling)
	let mfaSetupModalOpen = $state(false);
	let mfaSetupForm = $state<HTMLFormElement | undefined>(undefined);
	let mfaCodeValue = $state('');
	let mfaSetupPasswordValue = $state('');
	// Sent twice, the second answer would replace the one that shows the recovery codes.
	let mfaSetupSending = $state(false);

	function closeMfaSetupModal() {
		mfaSetupModalOpen = false;
		mfaCodeValue = '';
		mfaSetupPasswordValue = '';
	}

	$effect(() => {
		if (form?.totpSetupPending || form?.recoveryCodes) {
			mfaSetupModalOpen = true;
			mfaCodeValue = '';
			mfaSetupPasswordValue = '';
		}
	});

	const accessChanged = $derived(
		form?.passwordSuccess ??
			form?.totpDisableSuccess ??
			(form?.emailChanged ? m.email_change_done() : undefined)
	);

	// TOTP modal (disabling)
	let mfaDisableModalOpen = $state(false);
	// The account has a second factor, readable or not (#904): an unreadable one is still asked for,
	// and still turned off rather than enrolled over.
	const hasSecondFactor = $derived(data.mfa.status !== 'disabled');
	const factorUnreadable = $derived(data.mfa.status === 'unreadable');
	// Turning two-factor on or off ends every other session (#949), so both dialogs say so (#951).
	// Below lg the sentence is a paragraph of its own (appended, it was the fourth line of the French
	// disable dialog at 390 px); in Modal's header at lg it is appended, which stays at three lines.
	const disableModalInstruction = $derived(
		factorUnreadable
			? m.settings_mfa_disable_modal_description_unreadable()
			: m.settings_mfa_disable_modal_description()
	);
	/**
	 * What ends with every other session: access tokens (#1523), alerts sent elsewhere (#1886), each
	 * named only when there are some.
	 */
	const otherSessionsNotice = $derived(
		[
			data.accessTokens > 0
				? m.settings_other_sessions_and_tokens_notice()
				: m.settings_other_sessions_logged_out_notice(),
			...(data.otherAlertAddress ? [m.settings_alert_address_notice()] : [])
		].join(' ')
	);
	const disableModalDescription = $derived(`${disableModalInstruction} ${otherSessionsNotice}`);
	// Required by the instance (#1740), the factor is not turned off but replaced, in the same dialog
	// as the first set-up. The old one works until the new one has answered.
	const replacing = $derived(data.mfa.required && hasSecondFactor);
	const setupModalTitle = $derived(
		replacing ? m.settings_mfa_replace_title() : m.settings_mfa_setup_modal_title()
	);
	const setupModalInstruction = $derived(
		!replacing
			? m.settings_mfa_setup_modal_description()
			: factorUnreadable
				? m.settings_mfa_replace_description_unreadable()
				: m.settings_mfa_replace_description()
	);
	const setupModalDescription = $derived(`${setupModalInstruction} ${otherSessionsNotice}`);

	function closeMfaDisableModal() {
		mfaDisableModalOpen = false;
	}

	$effect(() => {
		if (form?.totpDisableError) mfaDisableModalOpen = true;
		if (form?.totpDisableSuccess) mfaDisableModalOpen = false;
	});

	let ending = $state<EndedSession>(null);

	// Danger zone (controlled button, not <details>/<summary>)
	let dangerOpen = $state(false);
	let dangerConfirmValue = $state('');
	const deleteConfirmValid = $derived(
		dangerConfirmValue === m.settings_delete_confirmation_phrase()
	);

	// A failed delete (wrong phrase, wrong password/code, rate limited) reloads the page via a plain
	// POST, which resets dangerOpen to false and would hide the error inside the collapsed panel.
	// Reopen it so the message is visible, mirroring the restore/password effects above.
	$effect(() => {
		if (form?.deleteError) dangerOpen = true;
	});

	// Backup restore (controlled button)
	let restoreOpen = $state(false);
	let restoreFiles = $state<FileList | undefined>(undefined);
	let restoreConfirmOpen = $state(false);
	const restoreDialog = new ReauthDialog(
		() => 'restoreError',
		() => (restoreConfirmOpen = false)
	);
	// A backup with receipts is an archive, opened here: its data goes with the form, and its receipts
	// one by one once the data is back (#1459).
	type RestoreSource = 'reading' | 'unreadable' | 'too_large' | 'plain' | BackupArchive;
	let restoreSource = $state.raw<RestoreSource>('plain');
	let receiptReturn = $state<ReturnType<typeof ReceiptReturn>>();
	$effect(() => {
		const file = restoreFiles?.[0];
		restoreSource = file ? 'reading' : 'plain';
		if (!file) return;
		let current = true;
		void (async () => {
			let source: RestoreSource;
			try {
				source = (await isZip(file)) ? ((await readBackupArchive(file)) ?? 'unreadable') : 'plain';
			} catch {
				source = 'unreadable';
			}
			// Said before it is sent: past the limit the server closes the connection on it.
			const bytes = typeof source === 'object' ? source.json.size : file.size;
			if (source !== 'unreadable' && bytes > data.backupMaxBytes) source = 'too_large';
			if (current) restoreSource = source;
		})();
		return () => (current = false);
	});
	const hasRestoreFile = $derived(
		(restoreFiles?.length ?? 0) > 0 &&
			(restoreSource === 'plain' || typeof restoreSource === 'object')
	);
	const submitRestore: SubmitFunction = async (input) => {
		const archive = typeof restoreSource === 'object' ? restoreSource : null;
		if (archive) input.formData.set('backupFile', archive.json, BACKUP_JSON_NAME);
		const answer = await restoreDialog.submit(input);
		return async (opts) => {
			await answer?.(opts);
			if (archive && opts.result.type === 'success') await receiptReturn?.send(archive);
		};
	};

	$effect(() => {
		if (form?.restoreError) restoreOpen = true;
	});

	// Reopen the modal only on error; close + show success inline
	$effect(() => {
		if (form?.passwordError) passwordModalOpen = true;
		if (form?.passwordSuccess) closePasswordModal();
	});

	// Common card chrome (pattern already used by /rules, /categories):
	// see cardBase in $lib/styles.
	const card = `${cardBase} p-5`;
</script>

<!-- The link opened in a tab already on this page. -->
<svelte:window onhashchange={readEmailLink} />
<svelte:head>
	<title>{m.settings_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-5xl space-y-4">
		<!-- Titre -->
		<h1 class={pageTitle}>{m.settings_heading()}</h1>
		<nav aria-label={m.settings_heading()}>
			<ul class="flex gap-5 border-b border-zinc-200">
				{#each views as option (option.id)}
					<li>
						<a
							href="{resolve('/settings')}{option.id === 'preferences' ? '' : `?view=${option.id}`}"
							aria-current={view === option.id ? 'page' : undefined}
							class="inline-flex min-h-11 items-center border-b-2 text-sm font-medium transition-colors {view ===
							option.id
								? 'border-zinc-900 text-zinc-900'
								: 'border-transparent text-zinc-500 hover:text-zinc-900'}"
						>
							{option.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		<!-- A change of password or of second factor, its dialog closed. Turning the factor on answers
		     with its recovery codes, so only what else it did is said here. -->
		{#if accessChanged || form?.alertAddressErased}
			{#if form?.alertAddressErased}
				<!-- Stays until closed: the alerts have to be turned on again by hand. The link is in the
				     text and not in the banner's own action slot, which keeps it on the first line: at
				     320 that left the sentence a third of the width. -->
				<AlertBanner variant="success" autoDismissMs={Infinity}>
					<span class="flex flex-col items-start sm:flex-row sm:justify-between sm:gap-4">
						<span>{accessChanged} {m.settings_alert_address_erased()}</span>
						<a
							href={resolve('/settings/alerts')}
							class="-mx-1.5 -mb-2.5 inline-flex min-h-11 shrink-0 items-center rounded px-1.5 font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none focus-visible:ring-inset sm:-my-3"
						>
							{m.settings_alert_address_again()}
						</a>
					</span>
				</AlertBanner>
			{:else}
				<AlertBanner variant="success">{accessChanged}</AlertBanner>
			{/if}
		{/if}

		{#if emailLinkElsewhere}
			<AlertBanner variant="info">{m.email_change_link_elsewhere()}</AlertBanner>
		{/if}

		{#if view === 'account'}
			<!-- LIGNE 1 : COMPTE (1/3) + STATUT SÉCURITÉ (2/3) -->
			<div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
				<!-- Compte -->
				<div class={card}>
					<h2 class="{sectionTitle} text-zinc-900">
						{m.settings_account_heading()}
					</h2>
					<div class="mt-4 flex items-center gap-3">
						<div
							class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-inverse text-sm font-semibold text-on-inverse"
							aria-hidden="true"
						>
							{#if amountsHidden()}
								<Icon name="user" class="h-5 w-5" />
							{:else}
								{data.account.name
									? nameInitials(data.account.name)
									: getEmailInitials(data.account.email)}
							{/if}
						</div>
						<div class="min-w-0">
							{#if data.account.name}
								<div class="truncate text-sm font-semibold text-zinc-900">
									{shownIdentity(data.account.name)}
								</div>
								<div class="truncate text-sm text-zinc-500">
									{shownIdentity(data.account.email)}
								</div>
							{:else}
								<div class="truncate text-sm font-semibold text-zinc-900">
									{shownIdentity(data.account.email)}
								</div>
							{/if}
						</div>
					</div>
					<dl class="mt-4 space-y-3 border-t border-zinc-100 py-4 text-sm">
						{#if data.account.birthDate}
							<div class="flex items-center justify-between gap-3">
								<dt class="text-zinc-500">{m.profile_birth_short()}</dt>
								<dd class="whitespace-nowrap text-zinc-900 tabular-nums">
									{shownIdentity(formatShortDate(data.account.birthDate, getLocale()))}
								</dd>
							</div>
						{/if}
						<div class="flex items-center justify-between">
							<dt class="text-zinc-500">{m.settings_role_label()}</dt>
							<dd>
								<span
									class="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-600 uppercase"
								>
									{data.account.role === 'ADMIN' ? m.admin_role_admin() : m.admin_role_user()}
								</span>
							</dd>
						</div>
					</dl>
					<button
						type="button"
						id="profile"
						onclick={() => (profileOpen = true)}
						class="flex min-h-12 w-full items-center justify-between gap-3 border-t border-zinc-100 pt-1 text-left text-sm font-medium text-zinc-900 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
					>
						{m.profile_edit()}
						<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
					</button>
					<button
						type="button"
						id="email"
						onclick={() => (emailOpen = true)}
						class="-mb-3 flex min-h-12 w-full items-center gap-3 border-t border-zinc-100 pt-1 text-left text-sm font-medium text-zinc-900 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
					>
						<span class="flex-1">{m.email_change_title()}</span>
						{#if data.pendingEmail}
							<span class="text-xs font-normal text-zinc-500">{m.email_change_pending()}</span>
						{/if}
						<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400 rtl:-scale-x-100" />
					</button>
				</div>

				<!-- Statut sécurité -->
				<div class="{card} lg:col-span-2">
					<h2 class="{sectionTitle} text-zinc-900">
						{m.settings_security_status_heading()}
					</h2>
					<div class="mt-4 grid grid-cols-2 gap-x-6 gap-y-4">
						<!-- Auth : toujours active sur cette page — texte neutre, pas de dot -->
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_auth_label()}</div>
							<div class="text-xs text-zinc-500">{m.settings_auth_value()}</div>
						</div>
						<!-- Informational, no dot, like the environment row it sits next to. Placed there
					     because that block is already the page's answer to "what is this instance", and
					     a version is the same question. The app displayed its version nowhere, which
					     left "which version am I running" unanswerable from inside the product. -->
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_version_label()}</div>
							<div class="text-xs text-zinc-500 tabular-nums">{data.security.version}</div>
						</div>
						<!-- Environnement : informatif, pas de dot -->
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_environment_label()}</div>
							<div class="text-xs text-zinc-500">
								{data.security.runtime === 'docker'
									? m.settings_environment_docker()
									: m.settings_environment_local()}
							</div>
						</div>
						<!-- Dernière session : informatif, pas de dot -->
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_last_session_label()}</div>
							<div class="text-xs text-zinc-500 tabular-nums">
								{formatDate(data.security.latestSessionCreatedAt)}
							</div>
						</div>
					</div>
				</div>
			</div>
		{/if}

		{#if view === 'preferences'}
			<!-- LANGUE + APPARENCE: one row at 1280, each card holds one short control. -->
			<div class="grid gap-4 lg:grid-cols-2">
				<div id="language" class={card}>
					<h2 class="{sectionTitle} text-zinc-900">
						{m.settings_language_heading()}
					</h2>
					<div class="mt-3 lg:max-w-xs">
						<p class="mb-1.5 text-sm font-medium text-zinc-600">{m.settings_language_label()}</p>
						<Select
							value={getLocale()}
							ariaLabel={m.settings_language_label()}
							options={locales.map((locale) => ({ value: locale, label: LOCALE_LABELS[locale]() }))}
							onValueChange={(value) => setLocale(value as Locale)}
						/>
					</div>
					<!-- BASE CURRENCY (#1451): every total is in it. Posted on change, like the look below;
				     the server checks the code against the ISO 4217 table. -->
					<form
						method="POST"
						action="?/setBaseCurrency"
						id="base-currency"
						class="mt-4 lg:max-w-xs"
						bind:this={baseCurrencyForm}
						use:enhance={() =>
							async ({ update }) => {
								await update({ reset: false });
							}}
					>
						<p class="mb-0.5 text-sm font-medium text-zinc-600">
							{m.settings_base_currency_label()}
						</p>
						<p id="base-currency-hint" class="mb-1.5 text-xs text-zinc-500">
							{m.settings_base_currency_hint()}
						</p>
						<CurrencyPicker
							name="currency"
							value={data.baseCurrency}
							ariaLabel={m.settings_base_currency_label()}
							aria-describedby="base-currency-hint"
							onValueChange={async () => {
								await tick();
								baseCurrencyForm?.requestSubmit();
							}}
						/>
						{#if form?.baseCurrencyError}
							<AlertBanner variant="error" class="mt-3">{form.baseCurrencyError}</AlertBanner>
						{/if}
					</form>
					<!-- #1452: the rates every conversion reads, fetched or typed, on a page of their own. -->
					<a
						href={resolve('/settings/exchange-rates')}
						class="mt-4 flex min-h-12 items-center justify-between gap-3 border-t border-zinc-100 pt-1 text-sm font-medium text-zinc-900 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
					>
						{m.rates_link()}
						<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
					</a>
					<!-- #1458: which alerts the member gets, on a page of their own. -->
					<a
						href={resolve('/settings/alerts')}
						class="flex min-h-12 items-center justify-between gap-3 border-t border-zinc-100 text-sm font-medium text-zinc-900 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
					>
						{m.nav_alerts()}
						<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
					</a>
					<!-- #1848: read by the browser that does the work, so it is kept there. -->
					<div class="border-t border-zinc-100">
						<SwitchSetting
							id="lighter-photos"
							label={m.receipts_lighter()}
							info={m.receipts_lighter_info()}
							checked={lighterPhotos}
							onchange={(on) => {
								lighterPhotos = on;
								document.cookie = photoWeightCookie(on, location.protocol === 'https:');
							}}
						/>
					</div>
					{#if data.assistant}
						<div class="border-t border-zinc-100">
							<SwitchSetting
								id="assistant"
								label={m.assistant_title()}
								info={data.assistant.host === null
									? m.assistant_setting_info()
									: m.assistant_setting_info_remote({ host: data.assistant.host })}
								checked={data.assistant.state === 'on'}
								onchange={chooseAssistant}
							/>
							{#if assistantUnsaved}
								<p role="alert" class="pb-3 text-xs text-rose-600">{m.assistant_choice_failed()}</p>
							{/if}
						</div>
					{/if}
				</div>

				<!-- APPEARANCE (#1237, #1462): the theme and the look of the primary action, per browser. One
		     tap: each choice posts on change, and the enhanced result repaints this page through the
		     root attribute. -->
				<div id="appearance" class={card}>
					<h2 class="{sectionTitle} text-zinc-900">
						{m.settings_appearance_heading()}
					</h2>
					<p id="appearance-scope" class="mt-0.5 text-xs text-zinc-500">
						{m.settings_primary_look_scope()}
					</p>
					<form
						method="POST"
						action="?/setTheme"
						class="mt-3"
						bind:this={themeForm}
						use:enhance={() =>
							async ({ result, update }) => {
								if (result.type === 'success' && isTheme(result.data?.theme)) {
									document.documentElement.dataset.theme = result.data.theme;
									const barMedia = themeColorMedia(result.data.theme);
									for (const side of ['light', 'dark'] as const) {
										document.head
											.querySelector(`meta[content="${THEME_COLORS[side]}"]`)
											?.setAttribute('media', barMedia[side]);
									}
								} else {
									chosenTheme = data.theme;
								}
								await update({ reset: false });
							}}
					>
						<fieldset class="@container" aria-describedby="appearance-scope">
							<legend class="mb-1.5 text-sm font-medium text-zinc-600">
								{m.settings_theme_label()}
							</legend>
							<div class="grid grid-cols-3 gap-2 lg:max-w-md" data-testid="theme">
								{#each THEMES as theme (theme)}
									<!-- On a phone, or beside the assistant, three tiles leave no room for a sample and a name side by side: stack them. -->
									<label
										class="{choiceTile} min-w-0 @max-sm:h-auto @max-sm:flex-col @max-sm:gap-1 @max-sm:py-2"
									>
										<input
											type="radio"
											name="theme"
											value={theme}
											bind:group={chosenTheme}
											class="sr-only"
											onchange={() => themeForm?.requestSubmit()}
										/>
										<!-- A sample painted in that theme: the nested attribute repaints its subtree. System
									     shows both halves, so it says « follows the device » whatever the device is now. -->
										{#if theme === 'system'}
											<span
												class="inline-flex h-6 w-7 shrink-0 overflow-hidden rounded-md text-xs font-semibold ring-1 ring-zinc-300"
												aria-hidden="true"
											>
												<span
													data-theme="light"
													class="flex w-1/2 items-center justify-end bg-white text-zinc-950"
												>
													A
												</span><span
													data-theme="dark"
													class="flex w-1/2 items-center bg-white text-zinc-950"
												>
													a
												</span>
											</span>
										{:else}
											<span
												data-theme={theme}
												class="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-md bg-white text-xs font-semibold text-zinc-950 ring-1 ring-zinc-300"
												aria-hidden="true"
											>
												Aa
											</span>
										{/if}
										<span class="truncate">{THEME_LABELS[theme]()}</span>
									</label>
								{/each}
							</div>
						</fieldset>
						<noscript>
							<Button variant="secondary" type="submit" size="sm" class="mt-3">
								{m.common_save()}
							</Button>
						</noscript>
					</form>
					<form
						method="POST"
						action="?/setPrimaryLook"
						class="mt-4"
						bind:this={primaryLookForm}
						use:enhance={() =>
							async ({ result, update }) => {
								if (result.type === 'success' && isPrimaryLook(result.data?.primaryLook)) {
									document.documentElement.dataset.primary = result.data.primaryLook;
								} else {
									chosenLook = data.primaryLook;
								}
								await update({ reset: false });
							}}
					>
						<fieldset aria-describedby="appearance-scope">
							<legend class="mb-1.5 text-sm font-medium text-zinc-600">
								{m.settings_primary_look_label()}
							</legend>
							<div class="grid grid-cols-2 gap-2 lg:max-w-xs" data-testid="primary-look">
								{#each PRIMARY_LOOKS as look (look)}
									<label data-primary={look} class={choiceTile}>
										<input
											type="radio"
											name="look"
											value={look}
											bind:group={chosenLook}
											class="sr-only"
											onchange={() => primaryLookForm?.requestSubmit()}
										/>
										<!-- A sample of what the look paints, fill AND label: /settings has no primary of its own. -->
										<span
											class="inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded-lg bg-primary px-2 text-xs font-semibold text-on-primary"
											aria-hidden="true"
										>
											Aa
										</span>
										{PRIMARY_LOOK_LABELS[look]()}
									</label>
								{/each}
							</div>
						</fieldset>
						<!-- Without script the radios cannot post on change; this is the only way to send them. -->
						<noscript>
							<Button variant="secondary" type="submit" size="sm" class="mt-3">
								{m.common_save()}
							</Button>
						</noscript>
					</form>
				</div>
			</div>
		{/if}

		{#if view === 'account'}
			<!-- SÉCURITÉ -->
			<div id="password" class={card}>
				<h2 class="{sectionTitle} text-zinc-900">
					{m.settings_security_heading()}
				</h2>
				<div
					class="mt-3 flex flex-col items-start gap-4 rounded-xl border border-zinc-200 bg-zinc-50/50 px-4 py-3.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between"
				>
					<div class="flex items-start gap-3">
						<span
							class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-zinc-500 ring-1 ring-zinc-200"
						>
							<Icon name="lock" class="h-5 w-5" />
						</span>
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_password_label()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">
								{m.settings_password_description()}
							</div>
						</div>
					</div>
					<Button
						variant="secondary"
						type="button"
						size="sm"
						class="h-11 w-full shrink-0 lg:h-auto lg:w-auto"
						onclick={openPasswordModal}
					>
						{m.settings_change_password()}
					</Button>
				</div>
			</div>

			<!-- MFA (TOTP) -->
			<div id="two-factor" class={card}>
				<div class="-my-2 flex items-center">
					<h2 class="{sectionTitle} text-zinc-900">{m.settings_mfa_heading()}</h2>
					<InfoTip text={m.two_factor_against_reset()} />
				</div>
				<div
					class="mt-3 flex flex-col items-start gap-4 rounded-xl border border-zinc-200 bg-zinc-50/50 px-4 py-3.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between"
				>
					<div class="flex items-start gap-3">
						<span
							class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-zinc-500 ring-1 ring-zinc-200"
						>
							<Icon name="phone" class="h-5 w-5" />
						</span>
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_mfa_title()}</div>
							<!-- #904: a secret the server can no longer decrypt is still a factor (the switch stays
						     on), and no code can pass it; the line says the one way back. -->
							{#if data.mfa.status === 'unreadable'}
								<div class="mt-0.5 text-sm text-amber-700">
									{data.mfa.required
										? m.settings_mfa_status_unreadable_required()
										: m.settings_mfa_status_unreadable()}
								</div>
							{:else}
								<div class="mt-0.5 text-sm text-zinc-500">
									{data.mfa.status === 'enabled'
										? data.mfa.required
											? m.settings_mfa_description_required()
											: m.settings_mfa_description_enabled()
										: m.settings_mfa_description_disabled()}
								</div>
							{/if}
						</div>
					</div>
					{#if data.mfa.required}
						<form
							method="POST"
							action="?view=account&/startTotpSetup"
							class="flex w-full items-center justify-between gap-3 lg:w-auto"
						>
							<span class="flex items-center">
								<Badge tone="neutral">{m.settings_mfa_required()}</Badge>
								<InfoTip text={m.settings_mfa_required_info()} />
							</span>
							<Button type="submit" variant="secondary" size="sm" class="h-11 lg:h-auto">
								{m.settings_mfa_replace()}
							</Button>
						</form>
					{:else}
						<form
							method="POST"
							action="?view=account&/startTotpSetup"
							class="shrink-0"
							bind:this={mfaSetupForm}
						>
							<Switch
								checked={hasSecondFactor}
								ariaLabel={m.settings_mfa_switch_aria()}
								onchange={(next) => {
									if (next) mfaSetupForm?.requestSubmit();
									else mfaDisableModalOpen = true;
								}}
							/>
						</form>
					{/if}
				</div>
			</div>

			<!-- SESSIONS (#1640): one row per live session, the same at every width -->
			<section class={card} aria-labelledby="sessions-heading">
				<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
					<h2 id="sessions-heading" class="{sectionTitle} text-zinc-900">
						{m.settings_sessions_heading()}
					</h2>
					{#if data.sessions.length > 1}
						<Button
							type="button"
							variant="secondary"
							size="sm"
							class="max-lg:h-11"
							aria-label={m.settings_logout_other_sessions()}
							onclick={() => (ending = 'others')}
						>
							{m.settings_logout_others()}
						</Button>
					{/if}
				</div>

				{#if form?.sessionsSuccess}
					<AlertBanner variant="success" class="mt-3">{form.sessionsSuccess}</AlertBanner>
				{/if}
				{#if form?.sessionsError}
					<AlertBanner variant="error" class="mt-3">{form.sessionsError}</AlertBanner>
				{/if}

				<div class="mt-3 overflow-hidden rounded-xl border border-zinc-200">
					<SessionList sessions={data.sessions} onEnd={(session) => (ending = session)} />
					{#if data.sessionCount > data.sessions.length}
						<SeeAll foot href={resolve('/settings/sessions')} count={shown(data.sessionCount)} />
					{/if}
				</div>
			</section>

			<!-- API ACCESS (#1523): tokens, on a page of their own -->
			{#if data.apiOn}
				<a
					href={resolve('/settings/api')}
					class="{card} flex min-h-14 items-center justify-between gap-3 text-sm font-medium text-zinc-900 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
				>
					{m.api_title()}
					<span class="flex items-center gap-2">
						{#if data.accessTokens > 0}
							<span class="font-normal text-zinc-500 tabular-nums">
								{data.accessTokens === 1
									? m.api_count_one()
									: m.api_count_other({ count: data.accessTokens })}
							</span>
						{/if}
						<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
					</span>
				</a>
			{/if}

			<!-- ACTIVITÉ DE SÉCURITÉ RÉCENTE (#1192) -->
			<section class={card} aria-labelledby="security-activity-heading">
				<div class="flex flex-wrap items-baseline justify-between gap-x-3">
					<h2 id="security-activity-heading" class="{sectionTitle} text-zinc-900">
						{m.settings_activity_heading()}
					</h2>
					<span class="text-xs text-zinc-500">
						{m.settings_activity_kept({ days: data.securityActivityRetentionDays })}
					</span>
				</div>
				{#if data.securityActivity.length > 0}
					<div class="mt-3 overflow-hidden rounded-xl border border-zinc-200">
						<SecurityActivityList rows={data.securityActivity} />
						{#if data.securityActivityCount > data.securityActivity.length}
							<SeeAll
								foot
								href={resolve('/settings/security-activity')}
								count={shown(data.securityActivityCount)}
							/>
						{/if}
					</div>
					<p class="mt-3 text-xs text-zinc-500">{m.settings_activity_advice()}</p>
				{:else}
					<p class="mt-3 text-sm text-zinc-500">{m.settings_activity_empty()}</p>
				{/if}
			</section>
		{/if}

		{#if view === 'data'}
			<div id="export" class={card}>
				<h2 class="{sectionTitle} text-zinc-900">{m.settings_export_heading()}</h2>
				<div class="mt-3 rounded-xl border border-zinc-200 px-4 py-3.5">
					<div class="flex flex-wrap items-center justify-between gap-4">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.nav_transactions()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">
								{m.settings_export_description({ formats: exportFormatNames })}
							</div>
						</div>
						<!-- An address too: without JavaScript it is the whole history, as CSV. -->
						<Button
							href="/transactions/export"
							variant="secondary"
							size="sm"
							class="max-lg:h-11 max-lg:w-full"
							onclick={(event: MouseEvent) => {
								event.preventDefault();
								exportOpen = true;
							}}
						>
							{m.transactions_export_button()}
						</Button>
					</div>
				</div>
				<div class="mt-3 rounded-xl border border-zinc-200 px-4 py-3.5">
					<div class="flex flex-wrap items-center justify-between gap-4">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.pdf_style_title()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">{m.pdf_style_description()}</div>
						</div>
						<Button
							href={resolve('/settings/pdf')}
							variant="secondary"
							size="sm"
							class="max-lg:h-11 max-lg:w-full"
						>
							{m.pdf_style_customize()}
						</Button>
					</div>
				</div>
			</div>

			<!-- SAUVEGARDE ET RESTAURATION -->
			<div id="backup" class={card}>
				<h2 class="{sectionTitle} text-zinc-900">
					{m.settings_backup_heading()}
				</h2>

				{#if form?.restoreSuccess}
					<AlertBanner variant="success" class="mt-3">{form.restoreSuccess}</AlertBanner>
				{/if}
				{#if form?.consentsKept}
					<BannerLines {...form.consentsKept} variant="warning" class="mt-3" />
				{/if}
				<ReceiptReturn
					bind:this={receiptReturn}
					missing={data.missingReceipts}
					action="?view=data&/returnReceipt"
				/>

				<div class="mt-3 rounded-xl border border-zinc-200 px-4 py-3.5">
					<div class="flex flex-wrap items-center justify-between gap-4">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_backup_title()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">{m.settings_backup_description()}</div>
						</div>
						<form
							method="GET"
							action="/settings/export"
							class="max-lg:w-full"
							onsubmit={() => {
								backupRefused = false;
								backupStarted = true;
							}}
						>
							<Button
								variant="secondary"
								type="submit"
								size="sm"
								class="max-lg:h-11 max-lg:w-full"
								aria-label={m.receipts_download_aria({ name: m.settings_backup_title() })}
							>
								{m.receipts_download()}
							</Button>
						</form>
					</div>
					<p class="text-sm text-zinc-600 not-empty:mt-3" role="status">
						{backupStarted ? m.settings_backup_started() : ''}
					</p>
					{#if backupRefused}
						<AlertBanner variant="error" size="sm" class="mt-3">
							{m.export_error_rate()}
						</AlertBanner>
					{/if}
				</div>

				<!-- Restauration (repliée, action irréversible) -->
				<div class="mt-3 rounded-xl border border-zinc-200">
					<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_restore_title()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">
								{m.settings_restore_description()}
							</div>
						</div>
						<button
							type="button"
							class="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 lg:h-auto"
							aria-expanded={restoreOpen}
							onclick={() => (restoreOpen = !restoreOpen)}
						>
							{restoreOpen ? m.settings_toggle_hide() : m.settings_toggle_show()}
							<Icon
								name="chevron-down"
								class="h-3.5 w-3.5 transition-transform {restoreOpen ? 'rotate-180' : ''}"
							/>
						</button>
					</div>

					{#if restoreOpen}
						<div class="border-t border-zinc-100 px-4 py-4">
							<p
								class="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-600 lg:block lg:rounded-none lg:bg-transparent lg:px-0 lg:py-0"
							>
								<Icon name="warning" class="mt-0.5 h-3.5 w-3.5 shrink-0 lg:hidden" />
								{m.settings_restore_warning()}
							</p>
							<form
								bind:this={restoreDialog.formEl}
								method="POST"
								action="?view=data&/restoreData"
								enctype="multipart/form-data"
								class="mt-3"
								use:enhance={submitRestore}
							>
								<FileDropZone
									name="backupFile"
									accept="application/json,.zip,application/zip"
									required
									chooseLabel={m.settings_restore_choose_file()}
									noFileLabel={m.settings_restore_no_file_selected()}
									bind:files={restoreFiles}
								/>

								<div class="mt-3 flex justify-end">
									<Button
										type="button"
										variant="ghost-danger"
										size="sm"
										disabled={!hasRestoreFile}
										onclick={() => (restoreConfirmOpen = true)}
										class="hidden lg:inline-flex"
									>
										{m.settings_restore_submit()}
									</Button>
								</div>
								<Button
									type="button"
									variant="ghost-danger"
									disabled={!hasRestoreFile}
									onclick={() => (restoreConfirmOpen = true)}
									class="h-11 w-full lg:hidden"
								>
									{m.settings_restore_submit()}
								</Button>
								{#if restoreSource === 'unreadable'}
									<p class="mt-2 text-xs text-rose-600" role="alert">
										{m.receipts_restore_unreadable()}
									</p>
								{/if}
								{#if restoreSource === 'too_large'}
									<p class="mt-2 text-xs text-rose-600" role="alert">
										{m.settings_error_restore_too_large({
											max: megabytesDown(data.backupMaxBytes)
										})}
									</p>
								{/if}
								{#if form?.restoreError}
									<p class="mt-2 text-xs text-rose-600" role="alert" aria-live="assertive">
										{form.restoreError}
									</p>
								{/if}
								<ConfirmDialog
									open={restoreConfirmOpen}
									title={m.settings_restore_confirm_title()}
									description={m.settings_restore_confirm_description()}
									confirmLabel={m.settings_restore_submit()}
									tone="danger"
									phase={restoreDialog.phase}
									error={restoreDialog.error}
									onClose={restoreDialog.close}
								>
									<p class="text-sm text-zinc-600">
										{m.settings_restore_confirm_body()}
									</p>
									<div class="mt-4">
										<ReauthFields asksCode={hasSecondFactor} idPrefix="restore" />
									</div>
								</ConfirmDialog>
							</form>
						</div>
					{/if}
				</div>
			</div>

			<!-- The ids are the addresses these lists had when they stood here whole, still in bookmarks. -->
			{#if data.lists}
				<div class="{cardBase} overflow-hidden">
					<h2 class="{sectionTitle} px-5 pt-5 pb-3 text-zinc-900">{m.settings_lists_heading()}</h2>
					<ul>
						{#each listRows(data.lists) as { id, href, label, count } (id)}
							<li {id} class="border-t border-zinc-100">
								<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved in `listRows` -->
								<a
									{href}
									class="flex min-h-12 items-center gap-3 px-5 text-sm font-medium text-zinc-900 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset {transitionHover}"
								>
									{label}
									<span class="ml-auto font-normal text-zinc-500 tabular-nums">{count}</span>
									<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
								</a>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{/if}

		{#if view === 'account'}
			<!-- ZONE DANGER -->
			<div id="delete-account">
				<div class="flex items-center gap-2">
					<h2 class="{sectionTitle} text-rose-700">
						{m.settings_danger_heading()}
					</h2>
					<div class="h-px flex-1 bg-rose-100"></div>
				</div>

				<div class="mt-3 rounded-xl border border-rose-200 bg-rose-50/40">
					<!-- Trigger row — seul le bouton est interactif, pas toute la ligne -->
					<div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
						<div>
							<div class="text-sm font-medium text-rose-700">
								{m.settings_delete_account_title()}
							</div>
							<div class="mt-0.5 text-xs text-rose-700">
								{data.lastAdministrator
									? m.settings_error_last_admin()
									: m.settings_delete_account_description()}
							</div>
						</div>
						{#if data.lastAdministrator}
							<Button variant="secondary" href={resolve('/admin')} class="h-11 shrink-0 lg:h-auto">
								{m.settings_last_admin_action()}
							</Button>
						{:else}
							<button
								type="button"
								class="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-sm font-medium text-rose-700 hover:bg-rose-50 lg:h-auto"
								aria-expanded={dangerOpen}
								onclick={() => (dangerOpen = !dangerOpen)}
							>
								{dangerOpen ? m.settings_toggle_hide() : m.settings_toggle_show()}
								<Icon
									name="chevron-down"
									class="h-3.5 w-3.5 transition-transform {dangerOpen ? 'rotate-180' : ''}"
								/>
							</button>
						{/if}
					</div>

					{#if dangerOpen && !data.lastAdministrator}
						<div class="border-t border-rose-100 px-5 py-4">
							<form
								method="POST"
								action="?view=account&/deleteAccount"
								autocomplete="off"
								class="space-y-3"
							>
								<div>
									<label for="danger-confirm" class="block text-xs font-medium text-rose-700">
										{m.settings_delete_confirm_instruction({
											phrase: m.settings_delete_confirmation_phrase()
										})}
									</label>
									<input
										id="danger-confirm"
										type="text"
										name="confirmation"
										placeholder={m.settings_delete_confirmation_phrase()}
										autocomplete="off"
										bind:value={dangerConfirmValue}
										class="mt-2 h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm text-zinc-900 placeholder:text-rose-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-200 focus:outline-none lg:w-64"
									/>
								</div>

								<label class="block space-y-1.5 text-xs font-medium text-rose-700">
									<span>{m.settings_delete_confirm_password_label()}</span>
									<PasswordInput
										name={REAUTH_FIELDS.password}
										required
										autocomplete="current-password"
									/>
								</label>

								{#if hasSecondFactor}
									<label
										for="danger-code"
										class="block space-y-1.5 text-xs font-medium text-rose-700"
									>
										<span>{m.settings_delete_confirm_code_label()}</span>
										<input
											id="danger-code"
											type="text"
											inputmode="numeric"
											name={REAUTH_FIELDS.code}
											required
											autocomplete="one-time-code"
											class="h-11 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm text-zinc-900 focus:border-rose-400 focus:ring-2 focus:ring-rose-200 focus:outline-none lg:w-64"
										/>
									</label>
								{/if}

								<Button
									type="submit"
									variant="danger"
									size="sm"
									disabled={!deleteConfirmValid}
									class="h-11 w-full lg:h-auto lg:w-auto"
								>
									{m.settings_delete_confirm_submit()}
								</Button>

								{#if form?.deleteError}
									<p class="mt-2 text-xs text-rose-600" role="alert" aria-live="assertive">
										{form.deleteError}
									</p>
								{/if}
							</form>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	</section>
</main>

<ExportDialog
	open={exportOpen}
	onClose={() => (exportOpen = false)}
	onReopen={() => (exportOpen = true)}
	source={{ kind: 'choose', accounts: data.exportAccounts, todayIso: data.todayIso }}
/>

<EndSessionDialog
	bind:ending
	here={{ search: '?view=account' }}
	access={data.access}
	accessTokens={data.accessTokens}
/>

<EmailDialog
	open={emailOpen}
	byCode={data.emailByCode}
	pending={data.pendingEmail}
	asksCode={hasSecondFactor}
	linkCode={emailCode}
	onClose={() => {
		emailOpen = false;
		emailCode = '';
	}}
/>
<ProfileDialog open={profileOpen} profile={data.account} onClose={() => (profileOpen = false)} />

<!-- Modale : modifier le mot de passe -->
<Modal
	open={passwordModalOpen}
	title={m.settings_password_modal_title()}
	description={otherSessionsNotice}
	variant="compact"
	onClose={closePasswordModal}
>
	<!-- Titre/description mobile visibles : le header par défaut de Modal passe sr-only sous lg
	     (cf. variant="compact"). aria-hidden car le nom/description accessibles du dialogue sont
	     déjà portés par le header sr-only. -->
	<div class="mb-4 lg:hidden" aria-hidden="true">
		<p class="font-heading text-lg font-bold text-zinc-950">{m.settings_password_modal_title()}</p>
		<p class="mt-1 text-sm text-zinc-500">{otherSessionsNotice}</p>
	</div>
	<form class="space-y-4" method="POST" action="?view=account&/changePassword" autocomplete="off">
		<div class="space-y-4">
			<ReauthFields
				asksCode={hasSecondFactor}
				idPrefix="password"
				passwordLabel={m.settings_current_password_label()}
			/>

			<NewPasswordField
				name="newPassword"
				label={m.settings_new_password_label()}
				labelClass="text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
				minLength={data.passwordMinLength}
				email={data.account.email}
				bind:value={newPasswordValue}
			/>

			<label class="block space-y-2 text-sm">
				<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_confirm_password_label()}
				</span>
				<PasswordInput
					name="confirmPassword"
					required
					autocomplete="new-password"
					bind:value={confirmPasswordValue}
					onblur={() => (confirmPasswordTouched = true)}
				/>
				{#if passwordMismatch}
					<p class="text-xs text-rose-600">{m.settings_password_mismatch()}</p>
				{/if}
			</label>
		</div>

		{#if form?.passwordError}
			<AlertBanner variant="error">{form.passwordError}</AlertBanner>
		{/if}

		<div class="flex gap-2 lg:justify-end lg:gap-3">
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={closePasswordModal}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" disabled={submitDisabled} class="h-11 flex-1 lg:h-auto lg:flex-none">
				{m.settings_password_submit()}
			</Button>
		</div>
	</form>
</Modal>

<!-- Modale : activer le TOTP -->
<Modal
	open={mfaSetupModalOpen}
	title={form?.recoveryCodes ? m.settings_mfa_recovery_codes_title() : setupModalTitle}
	description={form?.recoveryCodes ? undefined : setupModalDescription}
	variant="compact"
	stayOpen={Boolean(form?.recoveryCodes)}
	onClose={closeMfaSetupModal}
>
	{#if form?.recoveryCodes}
		<div class="mb-4 lg:hidden" aria-hidden="true">
			<p class="font-heading text-lg font-bold text-zinc-950">
				{m.settings_mfa_recovery_codes_title()}
			</p>
		</div>
		<RecoveryCodes codes={form.recoveryCodes} />
		<div class="mt-6 flex justify-end">
			<Button type="button" class="h-11 w-full lg:h-auto lg:w-auto" onclick={closeMfaSetupModal}>
				{m.settings_mfa_recovery_codes_confirm()}
			</Button>
		</div>
	{:else if form?.totpSetupPending}
		<div class="mb-4 lg:hidden" aria-hidden="true">
			<p class="font-heading text-lg font-bold text-zinc-950">
				{setupModalTitle}
			</p>
			<p class="mt-1 text-sm text-zinc-500">{setupModalInstruction}</p>
			<p class="mt-2 text-sm text-zinc-500">{otherSessionsNotice}</p>
		</div>
		<form
			class="space-y-4"
			method="POST"
			action="?view=account&/{replacing ? 'replaceTotp' : 'confirmTotpSetup'}"
			onsubmit={() => (mfaSetupSending = true)}
		>
			<TotpSetupFields
				offer={form.totpSetupPending}
				replacing={replacing ? (factorUnreadable ? 'recovery-code' : 'code') : undefined}
				bind:password={mfaSetupPasswordValue}
				bind:code={mfaCodeValue}
			/>

			{#if form?.totpSetupError}
				<AlertBanner variant="error" focusOnShow>{form.totpSetupError}</AlertBanner>
			{/if}

			<div class="flex gap-2 lg:justify-end lg:gap-3">
				<TapLink class="flex-1 justify-center lg:flex-none" onclick={closeMfaSetupModal}>
					{m.common_cancel()}
				</TapLink>
				<Button
					type="submit"
					disabled={mfaCodeValue.length !== 6 || mfaSetupPasswordValue.length === 0}
					loading={mfaSetupSending}
					class="h-11 flex-1 lg:h-auto lg:flex-none"
				>
					{replacing ? m.settings_mfa_replace_submit() : m.settings_mfa_setup_submit()}
				</Button>
			</div>
		</form>
	{/if}
</Modal>

<!-- Modale : désactiver le TOTP -->
<Modal
	open={mfaDisableModalOpen}
	title={m.settings_mfa_disable_modal_title()}
	description={disableModalDescription}
	variant="compact"
	onClose={closeMfaDisableModal}
>
	<div class="mb-4 lg:hidden" aria-hidden="true">
		<p class="font-heading text-lg font-bold text-zinc-950">
			{m.settings_mfa_disable_modal_title()}
		</p>
		<p class="mt-1 text-sm text-zinc-500">{disableModalInstruction}</p>
		<p class="mt-2 text-sm text-zinc-500">{otherSessionsNotice}</p>
	</div>
	<form class="space-y-4" method="POST" action="?view=account&/disableTotp" autocomplete="off">
		<label class="block space-y-2 text-sm">
			<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
				{m.settings_current_password_label()}
			</span>
			<PasswordInput name={REAUTH_FIELDS.password} required autocomplete="current-password" />
		</label>

		<label class="block space-y-2 text-sm">
			<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
				{factorUnreadable ? m.settings_mfa_recovery_code_label() : m.mfa_verify_code_label()}
			</span>
			<!-- The server takes a recovery code here in either state (#904, #886), so the keyboard is
			     a text one, as at sign-in. Over an unreadable secret no one-time code can pass, so the
			     browser offers none. -->
			<input
				class="w-full {inputBase}"
				type="text"
				inputmode="text"
				name={REAUTH_FIELDS.code}
				required
				autocomplete={factorUnreadable ? 'off' : 'one-time-code'}
			/>
		</label>

		{#if form?.totpDisableError}
			<AlertBanner variant="error">{form.totpDisableError}</AlertBanner>
		{/if}

		<div class="flex gap-2 lg:justify-end lg:gap-3">
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={closeMfaDisableModal}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" variant="danger" class="h-11 flex-1 lg:h-auto lg:flex-none">
				{m.settings_mfa_disable_submit()}
			</Button>
		</div>
	</form>
</Modal>

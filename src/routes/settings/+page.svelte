<script lang="ts">
	import { enhance } from '$lib/forms/enhance';
	import type { SubmitFunction } from '$app/forms';
	import { afterNavigate, invalidateAll } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import Modal from '$lib/components/Modal.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import FileDropZone from '$lib/components/ui/FileDropZone.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
	import Switch from '$lib/components/Switch.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import TagChips from '$lib/components/ui/TagChips.svelte';
	import ColorSwatchGroup from '$lib/components/ui/ColorSwatchGroup.svelte';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import { cardBase, inputBase, tableHead, pageShell, pageTitle } from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import { MAPPING_ROLES, type MappingRole } from '$lib/domain/mappingRoles';
	import { TAG_COLOR_TOKENS } from '$lib/domain/tags';
	import { tagColorBgClass } from '$lib/domain/colors';
	import { resolve } from '$app/paths';
	import { formatCents } from '$lib/domain/budget';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import * as m from '$lib/paraglide/messages';
	import { getLocale, setLocale, locales, type Locale } from '$lib/paraglide/runtime';
	import {
		isPrimaryLook,
		isTheme,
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

	// One radio tile for both appearance choices, so the two rows read as one control family.
	const choiceTile =
		'flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-700 transition-colors hover:border-zinc-300 has-checked:border-zinc-900 has-checked:text-zinc-950 has-checked:ring-1 has-checked:ring-zinc-900 has-checked:hover:border-zinc-900 has-focus-visible:ring-2 has-focus-visible:ring-zinc-900 has-focus-visible:ring-offset-2';

	const THEME_LABELS: Record<Theme, () => string> = {
		system: m.settings_theme_system,
		light: m.settings_theme_light,
		dark: m.settings_theme_dark
	};

	let { data, form }: PageProps = $props();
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

	type TagRow = PageProps['data']['tags'][number];

	// Modal/dialog state for the tag management section, same shape as /categories'
	// renamingCategory/deletingCategory: the row itself, not just its id, so the modal has the
	// current name/count to render without a second lookup.
	let renamingTag: TagRow | null = $state(null);
	let deletingTag: TagRow | null = $state(null);
	let renameTagSubmitting = $state(false);
	let deleteTagSubmitting = $state(false);

	// The Comptes section, same shape as the tags rows deliberately: the ROW rather than its id, so
	// the modal and the dialog have the name to render without a second lookup.
	type AccountRow = PageProps['data']['accounts'][number];
	let renamingAccount: AccountRow | null = $state(null);
	let archivingAccount: AccountRow | null = $state(null);
	let renameAccountSubmitting = $state(false);
	let archiveAccountSubmitting = $state(false);

	// One entry per linkable net worth account, plus « Aucun » which clears the link. Built once
	// rather than per row: the list is the same for every account.
	const netWorthOptions = $derived([
		{ value: '', label: m.accounts_net_worth_none() },
		...data.linkableNetWorthAccounts.map((account) => ({
			value: account.id,
			label: account.name
		}))
	]);

	// One form per row, so a change on one account submits that account's form and not the first
	// one on the page.
	let linkForms: Record<string, HTMLFormElement | undefined> = $state({});
	// The chosen value, held here rather than read back off the Select, so the hidden input this
	// form posts is one this component wrote.
	let linkValues: Record<string, string> = $state({});
	// Which row is mid-flight, so the control can say « working » rather than « done » while the
	// server has not answered.
	let linkPending: Record<string, boolean> = $state({});

	/**
	 * Posts the net worth link the user just chose.
	 *
	 * `await tick()` is load-bearing rather than defensive: `onValueChange` fires before Svelte has
	 * flushed the new value into the hidden input, so submitting synchronously posts the PREVIOUS
	 * link. That failure is silent, because the screen then re-renders from what the server saved
	 * and shows a consistent, wrong answer.
	 */
	async function submitLink(accountId: string, value: string) {
		linkValues[accountId] = value;
		await tick();
		linkForms[accountId]?.requestSubmit();
	}

	/**
	 * The in-flight and refusal handling for a control that submits on CHANGE.
	 *
	 * A select that posts on change and paints the new value immediately is making a claim the
	 * server has not agreed to yet. Two states it must not confuse: « saved » and « sent ». So the
	 * control is inert while the request is out, and a result that is not a success puts the value
	 * BACK to what the row actually holds, rather than leaving the screen showing one link while the
	 * banner beside it says the change was refused. Two contradicting statements about one account
	 * is worse than either one alone.
	 */
	function enhanceLink(accountId: string, previous: string) {
		return () => {
			linkPending[accountId] = true;
			return async ({
				result,
				update
			}: {
				result: { type: string };
				update: () => Promise<void>;
			}) => {
				// A `finally`, not two lines after the await, and that is not style. `update()` can
				// reject, and everything after it is then skipped: the row stays disabled for the rest
				// of the session and the value stays on a link the server never saved. Same shape as
				// the break-patch rule this repository already records, arriving in a UI flag rather
				// than in a test harness.
				try {
					await update();
				} finally {
					linkPending[accountId] = false;
					if (result.type !== 'success') linkValues[accountId] = previous;
				}
			};
		};
	}

	function accountTxCount(n: number): string {
		return n > 1 ? m.accounts_tx_count_many({ count: n }) : m.accounts_tx_count_one({ count: n });
	}

	/**
	 * The row's second line: what identifies this account beside its name.
	 *
	 * `import_account_option_detail_*` is REUSED rather than a second pair of messages written for
	 * this screen. It is the same sentence about the same account, and two copies of it would drift
	 * the first time either was edited. Without a fragment there is only a count to say.
	 */
	function accountDetail(row: AccountRow): string {
		if (row.discriminant === null) return accountTxCount(row.transactionCount);
		return row.transactionCount > 1
			? m.import_account_option_detail_many({
					fragment: row.discriminant,
					count: row.transactionCount
				})
			: m.import_account_option_detail_one({
					fragment: row.discriminant,
					count: row.transactionCount
				});
	}

	// The accessible name of a colour swatch is the hue token capitalised, derived here rather
	// than stored: TAG_COLOR_TOKENS in domain/tags.ts is deliberately the only place the token
	// names are written down.
	function capitalizeToken(token: string): string {
		return token.charAt(0).toUpperCase() + token.slice(1);
	}

	// Built once, not per tag row: the palette is the same for every tag, and tagColorBgClass is a
	// lookup into a closed literal table rather than a computed class (see domain/colors.ts).
	const swatchOptions = TAG_COLOR_TOKENS.map((token) => ({
		value: token,
		label: capitalizeToken(token),
		class: tagColorBgClass(token)
	}));

	function tagTxCount(n: number): string {
		return n > 1 ? m.tags_tx_count_many({ count: n }) : m.tags_tx_count_one({ count: n });
	}

	const dateTimeFormatter = new Intl.DateTimeFormat(getLocale(), {
		dateStyle: 'medium',
		timeStyle: 'short'
	});

	function formatDate(value: Date | string | null): string {
		if (!value) return '—';
		return dateTimeFormatter.format(new Date(value));
	}

	// #1192: one sentence per kind; a run of failed sign-ins says how many it stands for.
	function activityLabel(row: PageProps['data']['securityActivity'][number]): string {
		switch (row.kind) {
			case 'sign_in':
				return m.settings_activity_sign_in();
			case 'sign_in_failed':
				return row.count > 1
					? m.settings_activity_sign_in_failed_many({ count: row.count })
					: m.settings_activity_sign_in_failed_one();
			case 'second_factor_failed':
				return row.count > 1
					? m.settings_activity_second_factor_failed_many({ count: row.count })
					: m.settings_activity_second_factor_failed_one();
			case 'recovery_code_used':
				return m.settings_activity_recovery_code_used();
			case 'two_factor_enabled':
				return m.settings_activity_two_factor_enabled();
			case 'two_factor_disabled':
				return m.settings_activity_two_factor_disabled();
			case 'password_changed':
				return m.settings_activity_password_changed();
			case 'password_reset_by_admin':
				return m.settings_activity_password_reset_by_admin();
			case 'session_ended':
				return m.settings_activity_session_ended();
			case 'other_sessions_ended':
				return m.settings_activity_other_sessions_ended();
		}
	}

	const activeSessions = $derived(data.sessions.filter((s) => s.status === 'active').length);
	const currentSession = $derived(data.sessions.find((s) => s.isCurrent) ?? null);

	// Password modal
	let passwordModalOpen = $state(false);
	let newPasswordValue = $state('');
	let confirmPasswordValue = $state('');
	let newPasswordTouched = $state(false);
	let confirmPasswordTouched = $state(false);

	// Inline errors (triggered on blur)
	const passwordMismatch = $derived(
		confirmPasswordTouched &&
			confirmPasswordValue.length > 0 &&
			newPasswordValue !== confirmPasswordValue
	);
	const newPasswordTooShort = $derived(
		newPasswordTouched && newPasswordValue.length > 0 && newPasswordValue.length < 12
	);
	// Disabled state independent of blur (current value)
	const submitDisabled = $derived(
		(newPasswordValue.length > 0 && newPasswordValue.length < 12) ||
			(newPasswordValue.length > 0 &&
				confirmPasswordValue.length > 0 &&
				newPasswordValue !== confirmPasswordValue)
	);

	function openPasswordModal() {
		newPasswordValue = '';
		confirmPasswordValue = '';
		newPasswordTouched = false;
		confirmPasswordTouched = false;
		passwordModalOpen = true;
	}

	function closePasswordModal() {
		passwordModalOpen = false;
		newPasswordValue = '';
		confirmPasswordValue = '';
		newPasswordTouched = false;
		confirmPasswordTouched = false;
	}

	// TOTP modal (enabling)
	let mfaSetupModalOpen = $state(false);
	let mfaSetupForm = $state<HTMLFormElement | undefined>(undefined);
	let mfaCodeValue = $state('');
	let mfaSetupPasswordValue = $state('');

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
	const disableModalDescription = $derived(
		`${disableModalInstruction} ${m.settings_other_sessions_logged_out_notice()}`
	);
	const setupModalDescription = `${m.settings_mfa_setup_modal_description()} ${m.settings_other_sessions_logged_out_notice()}`;

	function closeMfaDisableModal() {
		mfaDisableModalOpen = false;
	}

	$effect(() => {
		if (form?.totpDisableError) mfaDisableModalOpen = true;
		if (form?.totpDisableSuccess) mfaDisableModalOpen = false;
	});

	// Sessions detail
	let sessionsDetailOpen = $state(false);

	// Revoking asks for the password (#253, R3 on #841), so each revoke control opens one dialog
	// holding the field instead of posting straight away. One dialog for both actions: they ask for
	// the same thing and differ only by what they end.
	let revokeTarget: { kind: 'one'; sessionId: string } | { kind: 'others' } | null = $state(null);
	type ReauthDialogPhase = 'idle' | 'busy' | 'error';
	/**
	 * What failed. `answered` separates the two failures ConfirmDialog's contract tells apart: a
	 * server that said no is retried; a request that got no answer is not retried blind, the page
	 * is refreshed instead.
	 */
	type ReauthDialogFailure = { message: string; answered: boolean };
	let revokePhase = $state<ReauthDialogPhase>('idle');
	let revokeFailure = $state<ReauthDialogFailure | null>(null);
	let revokeFormEl = $state<HTMLFormElement | null>(null);

	function closeRevokeDialog() {
		revokeTarget = null;
		revokePhase = 'idle';
	}

	/**
	 * Planche 5f for the two settings dialogs that re-authenticate (revoke #253, restore #228): the
	 * dialog stays mounted on a refusal, with the sentence inside it where the press was, and closes
	 * only on success.
	 *
	 * Measured before, at 390 px on the build: the native POST reloaded the page at the top, closed
	 * the dialog and left the only sentence below the fold (y 1294 for revoke, y 2644 for restore)
	 * with the focus on the body, so a wrong password read as a press that did nothing. A restore
	 * also lost the chosen file.
	 */
	function submitInReauthDialog(
		errorKey: 'sessionsError' | 'restoreError',
		setPhase: (phase: ReauthDialogPhase, failure?: ReauthDialogFailure) => void,
		close: () => void
	): SubmitFunction {
		return () => {
			setPhase('busy');
			return async ({ result, update }) => {
				if (result.type === 'failure') {
					const message = result.data?.[errorKey];
					setPhase('error', {
						message: typeof message === 'string' ? message : m.error_generic_description(),
						answered: true
					});
					// The page data is refreshed under the dialog: a session already gone (revoked
					// elsewhere, or expired) leaves the list instead of looping the dialog on its 404.
					await invalidateAll();
					return;
				}
				if (result.type === 'error') {
					setPhase('error', { message: m.error_generic_description(), answered: false });
					return;
				}
				close();
				await update();
			};
		};
	}

	/** The dialog's `error` slot, from what failed: retry an answer, refresh after no answer. */
	function reauthDialogError(
		failure: ReauthDialogFailure | null,
		formEl: HTMLFormElement | null,
		setIdle: () => void,
		close: () => void
	) {
		if (failure === null) return undefined;
		return failure.answered
			? {
					message: failure.message,
					actionLabel: m.common_retry(),
					onAction: () => retryReauthDialog(formEl, setIdle)
				}
			: {
					message: failure.message,
					actionLabel: m.common_close(),
					onAction: () => void invalidateAll().then(close)
				};
	}

	/** The retry: back to the field, emptied, because what it held was refused. */
	function retryReauthDialog(formEl: HTMLFormElement | null, setIdle: () => void) {
		setIdle();
		void tick().then(() => {
			const fields = formEl?.querySelectorAll<HTMLInputElement>(
				`input[name="${REAUTH_FIELDS.password}"], input[name="${REAUTH_FIELDS.code}"]`
			);
			fields?.forEach((field) => (field.value = ''));
			fields?.[0]?.focus();
		});
	}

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
	let restorePhase = $state<ReauthDialogPhase>('idle');
	let restoreFailure = $state<ReauthDialogFailure | null>(null);
	let restoreFormEl = $state<HTMLFormElement | null>(null);

	function closeRestoreDialog() {
		restoreConfirmOpen = false;
		restorePhase = 'idle';
	}
	const hasRestoreFile = $derived((restoreFiles?.length ?? 0) > 0);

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

	// Arrival state for the /settings?view=data#tags deep link (ManageTagsFooter's "Gérer dans Paramètres"
	// row on the transaction-side tag panels): bring the section into view and move focus to its
	// heading, so eye and ear land in the same place and a screen reader announces it. Checked on
	// both a cold load (onMount) and a client-side navigation (afterNavigate) — the footer link is
	// reached from /transactions without a full page reload, so onMount alone would miss it.
	// tabindex="-1" makes the heading a valid focus target without adding it to Tab order, and the
	// ring is not timed: it stays until the next Tab or click, never a coloured flash.
	//
	// The ring is `focus:`, NOT `focus-visible:`, and that is the whole point rather than a slip.
	// :focus-visible does not match when focus is moved programmatically while the last input was a
	// MOUSE — so a user arriving by clicking the footer row would have landed on the heading with no
	// visible ring at all, which is exactly the arrival state this exists to provide. Because the
	// heading is tabindex="-1" it can never be reached by Tab, so `focus:` fires here and nowhere
	// else; there is no over-application to trade against.

	// #326 — the remembered column correspondances.
	type MappingRow = PageProps['data']['columnMappings'][number];
	let forgettingMapping = $state<MappingRow | null>(null);
	let forgetMappingSubmitting = $state(false);

	// Count strings with their singular, every one of them. #353 records fourteen that have none;
	// this section adds none to that list.
	const mappingCount = (n: number, max: number) =>
		n > 1
			? m.settings_mappings_count({ count: n, max })
			: m.settings_mappings_count_one({ count: n, max });
	const mappingColumns = (n: number) =>
		n > 1
			? m.settings_mappings_columns({ count: n })
			: m.settings_mappings_columns_one({ count: n });
	const mappingUsed = (n: number) =>
		n > 1 ? m.settings_mappings_used({ count: n }) : m.settings_mappings_used_one({ count: n });
	const mappingBatches = (n: number) =>
		n > 1
			? m.settings_mappings_confirm_batches({ count: n })
			: m.settings_mappings_confirm_batches_one({ count: n });

	const roleLabel = (role: MappingRole) =>
		role === 'date'
			? m.import_columns_role_date()
			: role === 'label'
				? m.import_columns_role_label()
				: role === 'amount'
					? m.import_columns_role_amount()
					: m.import_columns_role_category();

	/**
	 * What the accessible name of the Oublier button says.
	 *
	 * The label column when there is one, because that is the name a user recognises their own
	 * bank by. A positional mapping has none, so it announces itself as positional rather than
	 * being given an invented name.
	 */
	const mappingName = (mapping: MappingRow) =>
		mapping.columns.label ?? mapping.columns.date ?? m.settings_mappings_by_position();

	// #599 — the remembered accounts: which account a statement's own account number goes to, as
	// the user answered it. VISIBLE and REVOCABLE is the owner's condition for remembering at all.
	type RememberedAccountRow = PageProps['data']['rememberedAccounts'][number];
	let forgettingAccount = $state<RememberedAccountRow | null>(null);
	let forgetAccountSubmitting = $state(false);
	const rememberedUsed = (n: number) =>
		n > 1
			? m.settings_remembered_accounts_used({ count: n })
			: m.settings_remembered_accounts_used_one({ count: n });

	const formatDay = (value: Date | string) =>
		new Date(value).toLocaleDateString(getLocale(), { day: 'numeric', month: 'long' });

	let tagsHeadingEl = $state<HTMLHeadingElement | undefined>(undefined);

	function focusTagsHeadingIfHashed() {
		if (typeof window !== 'undefined' && window.location.hash === '#tags') {
			tagsHeadingEl?.focus();
		}
	}

	onMount(focusTagsHeadingIfHashed);
	afterNavigate(focusTagsHeadingIfHashed);
</script>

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

		<!-- Succès désactivation TOTP (inline, modale fermée) -->
		{#if form?.totpDisableSuccess}
			<AlertBanner variant="success">{form.totpDisableSuccess}</AlertBanner>
		{/if}

		<!-- Succès changement de mot de passe (inline, modale fermée) -->
		{#if form?.passwordSuccess}
			<AlertBanner variant="success">{form.passwordSuccess}</AlertBanner>
		{/if}

		{#if view === 'account'}
			<!-- LIGNE 1 : COMPTE (1/3) + STATUT SÉCURITÉ (2/3) -->
			<div class="grid gap-4 lg:grid-cols-3">
				<!-- Compte -->
				<div class={card}>
					<h2 class="text-sm font-semibold text-zinc-900">
						{m.settings_account_heading()}
					</h2>
					<div class="mt-4 flex items-center gap-3">
						<div
							class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-inverse text-sm font-semibold text-on-inverse"
							aria-hidden="true"
						>
							{data.account.email.charAt(0).toUpperCase()}
						</div>
						<div class="min-w-0">
							<div class="truncate text-sm font-semibold text-zinc-900">{data.account.email}</div>
						</div>
					</div>
					<dl class="mt-4 border-t border-zinc-100 pt-4 text-sm">
						<div class="flex items-center justify-between">
							<dt class="text-zinc-500">{m.settings_role_label()}</dt>
							<dd>
								<span
									class="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-600 uppercase"
								>
									{data.account.role}
								</span>
							</dd>
						</div>
					</dl>
				</div>

				<!-- Statut sécurité -->
				<div class="{card} lg:col-span-2">
					<h2 class="text-sm font-semibold text-zinc-900">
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
				<div class={card}>
					<h2 class="text-sm font-semibold text-zinc-900">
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
						<svg
							class="h-4 w-4 text-zinc-400 rtl:-scale-x-100"
							viewBox="0 0 20 20"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="m8 5 5 5-5 5" />
						</svg>
					</a>
				</div>

				<!-- APPEARANCE (#1237, #1462): the theme and the look of the primary action, per browser. One
		     tap: each choice posts on change, and the enhanced result repaints this page through the
		     root attribute. -->
				<div class={card}>
					<h2 class="text-sm font-semibold text-zinc-900">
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
								} else {
									chosenTheme = data.theme;
								}
								await update({ reset: false });
							}}
					>
						<fieldset aria-describedby="appearance-scope">
							<legend class="mb-1.5 text-sm font-medium text-zinc-600">
								{m.settings_theme_label()}
							</legend>
							<div class="grid grid-cols-3 gap-2 lg:max-w-sm" data-testid="theme">
								{#each THEMES as theme (theme)}
									<!-- At 390 three tiles leave no room for a sample and a name side by side: stack them. -->
									<label
										class="{choiceTile} min-w-0 max-sm:h-auto max-sm:flex-col max-sm:gap-1 max-sm:py-2"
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
			<div class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.settings_security_heading()}
				</h2>
				<div
					class="mt-3 flex flex-col items-start gap-4 rounded-xl border border-zinc-200 bg-zinc-50/50 px-4 py-3.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between"
				>
					<div class="flex items-start gap-3">
						<span
							class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-zinc-500 ring-1 ring-zinc-200"
						>
							<svg
								class="h-5 w-5"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.6"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<rect x="4" y="11" width="16" height="9" rx="2" />
								<path d="M8 11V7a4 4 0 0 1 8 0v4" />
							</svg>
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
			<div class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.settings_mfa_heading()}
				</h2>
				<div
					class="mt-3 flex flex-col items-start gap-4 rounded-xl border border-zinc-200 bg-zinc-50/50 px-4 py-3.5 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between"
				>
					<div class="flex items-start gap-3">
						<span
							class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-zinc-500 ring-1 ring-zinc-200"
						>
							<svg
								class="h-5 w-5"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.6"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<rect x="3" y="4" width="18" height="16" rx="2" />
								<path d="M7 8h2M7 12h2M7 16h2M12 8h5M12 12h5M12 16h2" />
							</svg>
						</span>
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_mfa_title()}</div>
							<!-- #904: a secret the server can no longer decrypt is still a factor (the switch stays
						     on), and no code can pass it; the line says the one way back. -->
							{#if data.mfa.status === 'unreadable'}
								<div class="mt-0.5 text-sm text-amber-700">
									{m.settings_mfa_status_unreadable()}
								</div>
							{:else}
								<div class="mt-0.5 text-sm text-zinc-500">
									{data.mfa.status === 'enabled'
										? m.settings_mfa_description_enabled()
										: m.settings_mfa_description_disabled()}
								</div>
							{/if}
						</div>
					</div>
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
				</div>
			</div>

			<!-- SESSIONS -->
			<div class={card}>
				<div class="flex items-center justify-between">
					<h2 class="text-sm font-semibold text-zinc-900">
						{m.settings_sessions_heading()}
					</h2>
					<Badge tone="success">
						<span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
						{activeSessions > 1
							? m.settings_sessions_active_many({ count: activeSessions })
							: m.settings_sessions_active_one({ count: activeSessions })}
					</Badge>
				</div>

				{#if form?.sessionsSuccess}
					<AlertBanner variant="success" class="mt-3">{form.sessionsSuccess}</AlertBanner>
				{/if}
				{#if form?.sessionsError}
					<AlertBanner variant="error" class="mt-3">{form.sessionsError}</AlertBanner>
				{/if}

				<!-- MOBILE (<lg) : une carte par session, avec bouton "Révoquer" individuel
			     pour les sessions actives autres que la session courante. -->
				<div class="mt-3 space-y-2.5 lg:hidden">
					{#each data.sessions as session, i (i)}
						<div class="flex items-start gap-3 rounded-xl border border-zinc-200 px-4 py-3.5">
							<span
								class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-zinc-50 text-zinc-500 ring-1 ring-zinc-200"
							>
								<svg
									class="h-5 w-5"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<rect x="3" y="4" width="18" height="12" rx="2" />
									<path d="M8 20h8M12 16v4" />
								</svg>
							</span>
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-2">
									<span class="text-sm font-medium text-zinc-900">
										{session.isCurrent
											? m.settings_this_session()
											: m.settings_session_n({ n: i + 1 })}
									</span>
									{#if session.isCurrent}
										<span
											class="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-500 uppercase"
										>
											{m.settings_current_badge()}
										</span>
									{:else}
										<span
											class="inline-flex items-center gap-1 text-[11px] font-semibold"
											class:text-emerald-700={session.status === 'active'}
											class:text-zinc-500={session.status !== 'active'}
										>
											<span
												class="h-1.5 w-1.5 rounded-full"
												class:bg-emerald-500={session.status === 'active'}
												class:bg-zinc-300={session.status !== 'active'}
											></span>
											{session.status === 'active'
												? m.settings_status_active()
												: m.settings_status_revoked()}
										</span>
									{/if}
								</div>
								<div class="mt-0.5 text-xs text-zinc-500">
									{m.settings_session_created_expires({
										created: formatDate(session.createdAt),
										expires: formatDate(session.expiresAt)
									})}
								</div>
							</div>
							{#if !session.isCurrent && session.status === 'active'}
								<Button
									type="button"
									variant="ghost-danger"
									size="sm"
									class="shrink-0"
									data-session-id={session.id}
									onclick={() => (revokeTarget = { kind: 'one', sessionId: session.id })}
								>
									{m.settings_revoke_session()}
								</Button>
							{/if}
						</div>
					{:else}
						<p class="py-4 text-center text-sm text-zinc-500">{m.settings_no_sessions()}</p>
					{/each}
				</div>

				<!-- Déconnecter cette session — mobile uniquement, pleine largeur en bas de la liste
			     (à lg, ce bouton est déjà rendu dans le bloc "session courante" ci-dessous) -->
				{#if currentSession}
					<form method="POST" action="/logout" class="mt-3 lg:hidden">
						<Button type="submit" variant="secondary" class="h-11 w-full">
							{m.settings_logout_this_session()}
						</Button>
					</form>
				{/if}

				<!-- Déconnecter les autres — mobile, affiché uniquement si > 1 session active -->
				{#if activeSessions > 1}
					<Button
						type="button"
						variant="ghost-danger"
						class="mt-2 h-11 w-full lg:hidden"
						onclick={() => (revokeTarget = { kind: 'others' })}
					>
						{m.settings_logout_other_sessions()}
					</Button>
				{/if}

				<!-- Session courante — desktop (≥lg) uniquement -->
				{#if currentSession}
					<div
						class="mt-3 hidden flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 px-4 py-3.5 lg:flex"
					>
						<div class="flex items-start gap-3">
							<span
								class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-zinc-50 text-zinc-500 ring-1 ring-zinc-200"
							>
								<svg
									class="h-5 w-5"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<rect x="3" y="4" width="18" height="12" rx="2" />
									<path d="M8 20h8M12 16v4" />
								</svg>
							</span>
							<div>
								<div class="flex items-center gap-2">
									<span class="text-sm font-medium text-zinc-900">{m.settings_this_session()}</span>
									<span
										class="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-500 uppercase"
									>
										{m.settings_current_badge()}
									</span>
								</div>
								<div class="mt-0.5 text-xs text-zinc-500">
									{m.settings_session_created_expires({
										created: formatDate(currentSession.createdAt),
										expires: formatDate(currentSession.expiresAt)
									})}
								</div>
							</div>
						</div>
						<form method="POST" action="/logout">
							<Button type="submit" variant="secondary" size="sm" class="shrink-0">
								{m.settings_logout_this_session()}
							</Button>
						</form>
					</div>
				{/if}

				<!-- Déconnecter les autres — desktop, affiché uniquement si > 1 session active -->
				{#if activeSessions > 1}
					<Button
						type="button"
						variant="secondary"
						class="mt-2 hidden w-full lg:flex"
						onclick={() => (revokeTarget = { kind: 'others' })}
					>
						{m.settings_logout_other_sessions()}
					</Button>
				{/if}

				<!-- Détail des sessions (repliable, desktop uniquement — la liste mobile ci-dessus
			     affiche déjà toutes les sessions sans repli) -->
				<details
					class="mt-3 hidden lg:block"
					ontoggle={(e) => (sessionsDetailOpen = (e.currentTarget as HTMLDetailsElement).open)}
				>
					<summary
						class="flex cursor-pointer list-none items-center justify-between rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
					>
						<span>{m.settings_sessions_detail_toggle()}</span>
						<svg
							class="h-4 w-4 text-zinc-400 transition-transform"
							class:rotate-180={sessionsDetailOpen}
							viewBox="0 0 20 20"
							aria-hidden="true"
						>
							<path
								d="M5.5 7.5 10 12l4.5-4.5"
								stroke="currentColor"
								stroke-width="1.5"
								fill="none"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						</svg>
					</summary>
					<div class="mt-2 overflow-x-auto rounded-xl border border-zinc-200">
						<table class="w-full text-sm">
							<thead class={tableHead}>
								<tr>
									<th class="px-4 py-2 text-left">{m.settings_table_session()}</th>
									<th class="px-4 py-2 text-left">{m.settings_table_created()}</th>
									<th class="px-4 py-2 text-left">{m.settings_table_expires()}</th>
									<th class="px-4 py-2 text-right">{m.settings_table_status()}</th>
									<th class="px-4 py-2 text-right">
										<span class="sr-only">{m.settings_revoke_session()}</span>
									</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-zinc-100">
								{#each data.sessions as session, i (session.id)}
									<tr>
										<td class="px-4 py-3 font-medium text-zinc-900">
											{#if session.isCurrent}
												{m.settings_this_session()}
											{:else}
												{m.settings_session_n({ n: i + 1 })}
											{/if}
										</td>
										<td class="px-4 py-3 text-zinc-500 tabular-nums">
											{formatDate(session.createdAt)}
										</td>
										<td class="px-4 py-3 text-zinc-500 tabular-nums">
											{formatDate(session.expiresAt)}
										</td>
										<td class="px-4 py-3 text-right">
											<span
												class="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
												class:bg-emerald-50={session.status === 'active'}
												class:text-emerald-700={session.status === 'active'}
												class:bg-zinc-100={session.status !== 'active'}
												class:text-zinc-500={session.status !== 'active'}
											>
												{session.status === 'active'
													? m.settings_status_active()
													: m.settings_status_revoked()}
											</span>
										</td>
										<td class="px-4 py-3 text-right">
											{#if !session.isCurrent && session.status === 'active'}
												<Button
													type="button"
													variant="ghost-danger"
													size="sm"
													data-session-id={session.id}
													onclick={() => (revokeTarget = { kind: 'one', sessionId: session.id })}
												>
													{m.settings_revoke_session()}
												</Button>
											{/if}
										</td>
									</tr>
								{:else}
									<tr>
										<td colspan="5" class="px-4 py-4 text-center text-sm text-zinc-500">
											{m.settings_no_sessions()}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</details>
			</div>

			<!-- ACTIVITÉ DE SÉCURITÉ RÉCENTE (#1192) -->
			<section class={card} aria-labelledby="security-activity-heading">
				<div class="flex items-baseline justify-between gap-3">
					<h2 id="security-activity-heading" class="text-sm font-semibold text-zinc-900">
						{m.settings_activity_heading()}
					</h2>
					<span class="text-xs text-zinc-500">
						{m.settings_activity_kept({ days: data.securityActivityRetentionDays })}
					</span>
				</div>
				{#if data.securityActivity.length > 0}
					<ul class="mt-3 divide-y divide-zinc-100 rounded-xl border border-zinc-200">
						{#each data.securityActivity as row, i (i)}
							{@const failed = row.kind === 'sign_in_failed' || row.kind === 'second_factor_failed'}
							<li
								class="flex flex-col gap-0.5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4"
							>
								<span class="flex items-center gap-2 font-medium text-zinc-900">
									<span
										class="h-1.5 w-1.5 shrink-0 rounded-full"
										class:bg-rose-500={failed}
										class:bg-zinc-300={!failed}
										aria-hidden="true"
									></span>
									{activityLabel(row)}
								</span>
								<time
									class="pl-3.5 text-xs text-zinc-500 tabular-nums sm:pl-0"
									datetime={new Date(row.occurredAt).toISOString()}
								>
									{formatDate(row.occurredAt)}
								</time>
							</li>
						{/each}
					</ul>
					<p class="mt-3 text-xs text-zinc-500">{m.settings_activity_advice()}</p>
				{:else}
					<p class="mt-3 text-sm text-zinc-500">{m.settings_activity_empty()}</p>
				{/if}
			</section>
		{/if}

		{#if view === 'data'}
			<!-- SAUVEGARDE ET RESTAURATION -->
			<div class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.settings_backup_heading()}
				</h2>

				{#if form?.restoreSuccess}
					<AlertBanner variant="success" class="mt-3">{form.restoreSuccess}</AlertBanner>
				{/if}

				<!-- Export -->
				<div class="mt-3 rounded-xl border border-zinc-200 bg-zinc-50/50 px-4 py-3.5">
					<div class="flex flex-wrap items-center justify-between gap-4">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_export_title()}</div>
							<div class="mt-0.5 text-sm text-zinc-500">
								{m.settings_export_description()}
							</div>
						</div>
						<form method="GET" action="/settings/export" class="hidden shrink-0 lg:block">
							<Button variant="secondary" type="submit" size="sm">{m.settings_export_cta()}</Button>
						</form>
					</div>
					<form method="GET" action="/settings/export" class="mt-3 lg:hidden">
						<Button type="submit" variant="secondary" class="h-11 w-full">
							{m.settings_export_cta()}
						</Button>
					</form>
				</div>

				<!-- Restauration (repliée, action irréversible) -->
				<div class="mt-3 rounded-xl border border-zinc-200">
					<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
						<div>
							<div class="text-sm font-medium text-zinc-900">{m.settings_restore_title()}</div>
							<div class="mt-0.5 text-xs text-zinc-500">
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
							<svg
								class="h-3.5 w-3.5 transition-transform"
								class:rotate-180={restoreOpen}
								viewBox="0 0 20 20"
								aria-hidden="true"
							>
								<path
									d="M5.5 7.5 10 12l4.5-4.5"
									stroke="currentColor"
									stroke-width="1.5"
									fill="none"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</button>
					</div>

					{#if restoreOpen}
						<div class="border-t border-zinc-100 px-4 py-4">
							<p
								class="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-600 lg:block lg:rounded-none lg:bg-transparent lg:px-0 lg:py-0"
							>
								<svg
									class="mt-0.5 h-3.5 w-3.5 shrink-0 lg:hidden"
									viewBox="0 0 20 20"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									aria-hidden="true"
								>
									<path d="M10 2 1.5 17h17L10 2Z" stroke-linejoin="round" />
									<path d="M10 8v4" stroke-linecap="round" />
									<circle cx="10" cy="14.5" r="0.75" fill="currentColor" stroke="none" />
								</svg>
								{m.settings_restore_warning()}
							</p>
							<form
								bind:this={restoreFormEl}
								method="POST"
								action="?view=data&/restoreData"
								enctype="multipart/form-data"
								class="mt-3"
								use:enhance={submitInReauthDialog(
									'restoreError',
									(phase, failure) => {
										restorePhase = phase;
										if (failure !== undefined) restoreFailure = failure;
									},
									closeRestoreDialog
								)}
							>
								<FileDropZone
									name="backupFile"
									accept="application/json"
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
									phase={restorePhase}
									error={restorePhase === 'error'
										? reauthDialogError(
												restoreFailure,
												restoreFormEl,
												() => (restorePhase = 'idle'),
												closeRestoreDialog
											)
										: undefined}
									onClose={closeRestoreDialog}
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

			<!-- ÉTIQUETTES -->
			<!-- Deliberately no "New tag" affordance anywhere in this section: the design forbids
		     creation from Settings. A tag is created only by typing a name on a transaction. -->
			<div id="tags" class={card}>
				<h2
					bind:this={tagsHeadingEl}
					tabindex="-1"
					class="rounded text-sm font-semibold text-zinc-900 focus:ring-2 focus:ring-zinc-400 focus:outline-none"
				>
					{m.tags_settings_heading()}
				</h2>
				<p class="mt-1 text-sm text-zinc-500">{m.tags_settings_subtitle()}</p>
				<p class="mt-1 text-xs text-zinc-500">{m.tags_settings_auto_delete_note()}</p>

				{#if form?.tagsError}
					<AlertBanner variant="error" class="mt-3">{form.tagsError}</AlertBanner>
				{/if}
				{#if form?.tagsSuccess}
					<AlertBanner variant="success" class="mt-3">{form.tagsSuccess}</AlertBanner>
				{/if}

				{#if data.tags.length === 0}
					<EmptyState card={false} description={m.tags_settings_empty()} />
				{:else}
					<ul class="mt-3 space-y-2.5">
						{#each data.tags as tag (tag.id)}
							<li class="rounded-xl border border-zinc-200 p-3.5">
								<div class="flex flex-wrap items-center justify-between gap-3">
									<div class="flex min-w-0 items-center gap-3">
										<TagChips
											tags={[{ key: tag.id, name: tag.name, colorToken: tag.colorToken }]}
											variant="enclosed"
											max={Infinity}
										/>
										<span class="shrink-0 text-xs text-zinc-500">
											{tagTxCount(tag.transactionCount)}
										</span>
									</div>
									<div class="flex shrink-0 gap-2">
										<Button
											type="button"
											variant="ghost"
											size="sm"
											onclick={() => (renamingTag = tag)}
										>
											{m.tags_rename()}
										</Button>
										<!-- The only trash glyph in the app for a tag, deliberately: this is the
									     account-wide Supprimer, distinct from the chip's × Retirer (never rose,
									     never a glyph). zinc-700 at rest, rose-50/rose-700 only on hover — NOT
									     Button's ghost-danger, which is rose at rest and would read as already
									     dangerous before it is touched. -->
										<button
											type="button"
											class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-700 hover:bg-rose-50 hover:text-rose-700 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none sm:h-9 sm:w-9"
											aria-label={m.tags_delete_aria({ name: tag.name })}
											onclick={() => (deletingTag = tag)}
										>
											<Icon name="delete" />
										</button>
									</div>
								</div>

								<!-- Colour change: one swatch per palette token, each a submit button carrying
							     its own value — no client-side colour computation, the server is the only
							     place that assigns or validates a colorToken.
							     Deliberately no opacity/dimming on the unselected swatches: lagoon and azure
							     are locked colours (see the comment on TAG_COLORS in domain/colors.ts) whose
							     measured contrast ratio must never be reduced, and treating every token the
							     same way here is simpler than carving out an exception for two of nine.
							     Selection is shown with a ring instead. -->
								<form method="POST" action="?view=data&/recolorTag" class="mt-3" use:enhance>
									<input type="hidden" name="id" value={tag.id} />
									<ColorSwatchGroup
										name="colorToken"
										options={swatchOptions}
										selected={tag.colorToken}
										ariaLabel={m.tags_settings_color_group_aria({ name: tag.name })}
									/>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<!--
		The accounts a statement can come from, and the third place in Settings that manages an
		account-wide record. Same card, same list of bordered rows, same rename-in-a-Modal and
		destructive-action-behind-a-ConfirmDialog as the tags section above: reused rather than
		redrawn, because a user who has managed their tags has already learned this screen.

		No table, deliberately. #332 is untouched in both directions.
		-->
			<div id="comptes" class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.accounts_settings_heading()}
				</h2>
				<p class="mt-1 text-sm text-zinc-500">{m.accounts_settings_subtitle()}</p>

				{#if data.accountsInvitation}
					<!--
				Non-blocking and conditional, per the spec's Part N.3. The plate shows this sentence
				unconditionally and in the plural; after the backfill two of three buckets are already
				named as the bank names them, so the unconditional form tells a user to do something
				already done. It clears itself: renaming the last generically named account changes its
				key, `isGenericallyNamed` goes false and the line stops.
				-->
					<p class="mt-2 text-xs text-zinc-500">{m.accounts_invitation()}</p>
				{/if}

				{#if form?.accountsError}
					<AlertBanner variant="error" class="mt-3">{form.accountsError}</AlertBanner>
				{/if}
				{#if form?.accountsSuccess}
					<AlertBanner variant="success" class="mt-3">{form.accountsSuccess}</AlertBanner>
				{/if}

				{#if data.accounts.length === 0}
					<EmptyState card={false} description={m.accounts_settings_empty()} />
				{:else}
					<ul class="mt-3 space-y-2.5">
						{#each data.accounts as account (account.id)}
							<li
								class="rounded-xl border p-3.5"
								class:border-zinc-200={!account.archived}
								class:border-zinc-100={account.archived}
								class:bg-zinc-50={account.archived}
							>
								<!--
							Column below `sm`, row above, rather than one `flex-wrap` for both. Wrapping made
							the layout depend on the NAME LENGTH: at 390 « BP Compte courant » pushed its
							actions onto a second line and « Livret A » did not, so two rows of one list were
							built differently and the list read as broken rather than as responsive.
							-->
								<div
									class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
								>
									<div class="min-w-0">
										<div
											class="truncate text-sm font-medium"
											class:text-zinc-900={!account.archived}
											class:text-zinc-500={account.archived}
										>
											{account.displayName}
										</div>
										<div class="mt-0.5 text-xs text-zinc-500">{accountDetail(account)}</div>
										{#if account.lastStatement}
											{@const { date, differenceCents } = account.lastStatement}
											<div class="mt-0.5 text-xs text-zinc-500">
												{m.statement_last_on({ date: formatShortDate(date, getLocale()) })}
												{#if differenceCents !== 0}
													<span class="font-medium text-amber-800">
														· {differenceCents === null
															? m.statement_row_unknown()
															: m.statement_row_off({
																	amount: formatCents(differenceCents, getLocale(), account)
																})}
													</span>
												{/if}
											</div>
										{/if}
										<Button
											href={resolve('/settings/accounts/[accountId]', { accountId: account.id })}
											variant="ghost"
											size="sm"
											class="-ml-3"
											aria-label={m.statement_check_aria({ name: account.displayName })}
										>
											{m.statement_check()}
											<Icon name="chevron-right" />
										</Button>
									</div>
									<div class="flex shrink-0 flex-wrap gap-2 sm:justify-end">
										<Button
											type="button"
											variant="ghost"
											size="sm"
											aria-label={m.accounts_rename_aria({ name: account.displayName })}
											onclick={() => (renamingAccount = account)}
										>
											{m.accounts_rename()}
										</Button>
										{#if account.archived}
											<!--
										Reactivating is not destructive, so it submits directly rather than through a
										dialog. A confirmation on an undo is a second obstacle in front of the repair
										for the first one.
										-->
											<form method="POST" action="?view=data&/archiveAccount" use:enhance>
												<input type="hidden" name="id" value={account.id} />
												<input type="hidden" name="archived" value="false" />
												<Button
													type="submit"
													variant="ghost"
													size="sm"
													aria-label={m.accounts_unarchive_aria({ name: account.displayName })}
												>
													{m.accounts_unarchive()}
												</Button>
											</form>
										{:else}
											<Button
												type="button"
												variant="ghost"
												size="sm"
												aria-label={m.accounts_archive_aria({ name: account.displayName })}
												onclick={() => (archivingAccount = account)}
											>
												{m.accounts_archive()}
											</Button>
										{/if}
									</div>
								</div>

								{#if account.archived}
									<p class="mt-2 text-xs text-zinc-500">{m.accounts_archived_notice()}</p>
								{/if}

								<!--
							The net worth link, and this is now the ONLY place it is set. It used to be a
							control on the upload form, which asked « which patrimoine line does this feed »
							on a screen asking « where does this file go » (#372). Here the subject is the
							account, which is what the question is actually about.

							Submitted on change rather than behind a Save, the same way the AI toggles above
							submit: there is one field, and a Save beside one select is a second click for a
							choice that is already unambiguous.
							-->
								<form
									method="POST"
									action="?view=data&/linkAccountNetWorth"
									class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1"
									bind:this={linkForms[account.id]}
									use:enhance={enhanceLink(account.id, account.netWorthAccountId ?? '')}
								>
									<input type="hidden" name="id" value={account.id} />
									<!--
								The posted value is OURS, not the Select's own hidden input, and the difference
								is a `tick`. Submitting from `onValueChange` runs before Svelte has written the
								new value into the DOM, so a form reading the component's input would post the
								PREVIOUS link: the user picks Livret A, the request carries Compte courant, and
								the screen then re-renders with what the server saved. Silent and wrong.
								`submitLink` awaits `tick()` first, and `posted-net-worth` is what the test
								reads to prove it.
								-->
									<input
										type="hidden"
										name="netWorthAccountId"
										data-testid="posted-net-worth"
										value={linkValues[account.id] ?? account.netWorthAccountId ?? ''}
									/>
									<span class="text-xs text-zinc-500">{m.accounts_net_worth_label()}</span>
									<Select
										value={linkValues[account.id] ?? account.netWorthAccountId ?? ''}
										options={netWorthOptions}
										ariaLabel={m.accounts_net_worth_aria({ name: account.displayName })}
										placeholder={m.accounts_net_worth_none()}
										disabled={linkPending[account.id] === true}
										onValueChange={(value) => submitLink(account.id, value)}
										class="!w-auto min-w-[11rem]"
									/>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<!--
		#326. A cap with no way to free a row is a permanent block, and the refusal that enforces it
		now links here. Same shape as the tags section above deliberately: a card, a list of rows,
		one destructive action per row behind a ConfirmDialog. Reused rather than redrawn, because
		this is the second place in Settings that removes an account-wide record and the two should
		not read as different features.
		-->
			<div id="column-mappings" class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.settings_mappings_heading()}
				</h2>
				<p class="mt-1 text-sm text-zinc-500">{m.settings_mappings_subtitle()}</p>

				{#if form?.columnMappingError}
					<AlertBanner variant="error" class="mt-3">{form.columnMappingError}</AlertBanner>
				{/if}
				{#if form?.columnMappingSuccess}
					<AlertBanner variant="success" class="mt-3">{form.columnMappingSuccess}</AlertBanner>
				{/if}

				{#if data.columnMappings.length === 0}
					<EmptyState card={false} description={m.settings_mappings_empty()} />
				{:else}
					<p class="mt-3 text-xs text-zinc-500">
						{mappingCount(data.columnMappings.length, data.columnMappingCap)}
					</p>
					<ul class="mt-3 space-y-2.5">
						{#each data.columnMappings as mapping (mapping.id)}
							<li class="rounded-xl border border-zinc-200 p-3.5">
								<div class="flex flex-wrap items-start justify-between gap-3">
									<div class="min-w-0">
										{#if mapping.matchBy === 'position'}
											<!--
										The state #326 names as the riskiest, drawn rather than deferred. A
										positional mapping has NO column names to show, so a row that reused the
										name presentation would render four blanks and read as empty — on exactly
										the correspondance made by someone who could not read their own headers.
										It announces what it is, and says what that costs.
										-->
											<p class="flex flex-wrap items-center gap-2">
												<Badge tone="warning">{m.settings_mappings_by_position()}</Badge>
												<span class="text-xs text-zinc-500">
													{mappingColumns(mapping.columnCount)}
												</span>
											</p>
											<p class="mt-1.5 text-xs text-zinc-500">
												{m.settings_mappings_by_position_note()}
											</p>
											<ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
												{#each MAPPING_ROLES as role (role)}
													{#if mapping.indices[role] !== undefined}
														<li class="text-xs text-zinc-600">
															<span class="text-zinc-400">{roleLabel(role)}</span>
															{m.settings_mappings_column_position({
																index: mapping.indices[role]! + 1
															})}
														</li>
													{/if}
												{/each}
											</ul>
										{:else}
											<ul class="flex flex-wrap gap-x-4 gap-y-1">
												{#each MAPPING_ROLES as role (role)}
													{#if mapping.columns[role]}
														<li class="text-sm text-zinc-700">
															<span class="text-xs text-zinc-400">{roleLabel(role)}</span>
															<span class="font-medium">{mapping.columns[role]}</span>
														</li>
													{/if}
												{/each}
											</ul>
											<p class="mt-1 text-xs text-zinc-500">
												{mappingColumns(mapping.columnCount)}
											</p>
										{/if}
										<p class="mt-1.5 text-xs text-zinc-400">
											{m.settings_mappings_remembered_on({
												date: formatDay(mapping.createdAt)
											})} · {mappingUsed(mapping.useCount)}
										</p>
									</div>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										class="shrink-0"
										aria-label={m.settings_mappings_forget_aria({ name: mappingName(mapping) })}
										onclick={() => (forgettingMapping = mapping)}
									>
										{m.settings_mappings_forget()}
									</Button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>

			<!--
		#599. « Comptes mémorisés », built to a private Claude Design canvas: the same card, row and
		button styles as « Colonnes mémorisées » directly above, because it is the same kind of
		record (something an import remembered for the user) with the same one action. Each row names
		the file's account number by its last four, never the key it is stored under.

		Deviation from the section above, deliberate: the meta line is zinc-500, not zinc-400 (#734,
		zinc-400 on white fails 4.5:1 for 12 px text). The section above keeps its colour; #734 owns it.
		-->
			<div id="remembered-accounts" class={card}>
				<h2 class="text-sm font-semibold text-zinc-900">
					{m.settings_remembered_accounts_heading()}
				</h2>

				{#if form?.rememberedAccountError}
					<AlertBanner variant="error" class="mt-3">{form.rememberedAccountError}</AlertBanner>
				{/if}
				{#if form?.rememberedAccountSuccess}
					<AlertBanner variant="success" class="mt-3">{form.rememberedAccountSuccess}</AlertBanner>
				{/if}

				{#if data.rememberedAccounts.length === 0}
					<EmptyState
						card={false}
						title={m.settings_remembered_accounts_empty_title()}
						description={m.settings_remembered_accounts_empty()}
					/>
				{:else}
					<ul class="mt-3 space-y-2.5" data-testid="remembered-accounts">
						{#each data.rememberedAccounts as remembered (remembered.id)}
							<li class="rounded-xl border border-zinc-200 p-3.5">
								<div class="flex flex-wrap items-start justify-between gap-3">
									<div class="min-w-0">
										<p class="flex min-w-0 items-center gap-2 text-sm text-zinc-700">
											<span class="font-medium tabular-nums">···{remembered.fragment}</span>
											<svg
												aria-hidden="true"
												viewBox="0 0 16 16"
												class="h-3.5 w-3.5 shrink-0 text-zinc-400"
												fill="none"
												stroke="currentColor"
												stroke-width="1.5"
												stroke-linecap="round"
												stroke-linejoin="round"
											>
												<path d="M3 8h10M9 4l4 4-4 4" />
											</svg>
											<span class="truncate font-medium">{remembered.accountName}</span>
										</p>
										<p class="mt-1.5 text-xs text-zinc-500">
											{m.settings_remembered_accounts_remembered_on({
												date: formatDay(remembered.rememberedAt)
											})} · {rememberedUsed(remembered.useCount)}
										</p>
									</div>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										class="shrink-0"
										aria-label={m.settings_remembered_accounts_forget_aria({
											fragment: remembered.fragment
										})}
										onclick={() => (forgettingAccount = remembered)}
									>
										{m.settings_mappings_forget()}
									</Button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		{#if view === 'account'}
			<!-- ZONE DANGER -->
			<div>
				<div class="flex items-center gap-2">
					<h2 class="text-sm font-semibold text-rose-600">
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
							<div class="mt-0.5 text-xs text-rose-500/90">
								{m.settings_delete_account_description()}
							</div>
						</div>
						<button
							type="button"
							class="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-sm font-medium text-rose-700 hover:bg-rose-50 lg:h-auto"
							aria-expanded={dangerOpen}
							onclick={() => (dangerOpen = !dangerOpen)}
						>
							{dangerOpen ? m.settings_toggle_hide() : m.settings_toggle_show()}
							<svg
								class="h-3.5 w-3.5 transition-transform"
								class:rotate-180={dangerOpen}
								viewBox="0 0 20 20"
								aria-hidden="true"
							>
								<path
									d="M5.5 7.5 10 12l4.5-4.5"
									stroke="currentColor"
									stroke-width="1.5"
									fill="none"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</button>
					</div>

					{#if dangerOpen}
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

<!-- Revoke one session, or every other one: the password first (#253) -->
<form
	bind:this={revokeFormEl}
	method="POST"
	action={revokeTarget?.kind === 'one'
		? '?view=account&/revokeSession'
		: '?view=account&/revokeOtherSessions'}
	autocomplete="off"
	use:enhance={submitInReauthDialog(
		'sessionsError',
		(phase, failure) => {
			revokePhase = phase;
			if (failure !== undefined) revokeFailure = failure;
		},
		closeRevokeDialog
	)}
>
	{#if revokeTarget?.kind === 'one'}
		<input type="hidden" name="sessionId" value={revokeTarget.sessionId} />
	{/if}
	<ConfirmDialog
		open={revokeTarget !== null}
		title={revokeTarget?.kind === 'one'
			? m.settings_revoke_session_confirm_title()
			: m.settings_logout_other_sessions_confirm_title()}
		confirmLabel={revokeTarget?.kind === 'one'
			? m.settings_revoke_session()
			: m.settings_logout_other_sessions()}
		tone="danger"
		phase={revokePhase}
		error={revokePhase === 'error'
			? reauthDialogError(
					revokeFailure,
					revokeFormEl,
					() => (revokePhase = 'idle'),
					closeRevokeDialog
				)
			: undefined}
		onClose={closeRevokeDialog}
	>
		<ReauthFields asksCode={false} idPrefix="revoke" />
	</ConfirmDialog>
</form>

<!-- Modale : modifier le mot de passe -->
<Modal
	open={passwordModalOpen}
	title={m.settings_password_modal_title()}
	description={m.settings_other_sessions_logged_out_notice()}
	variant="compact"
	onClose={closePasswordModal}
>
	<!-- Titre/description mobile visibles : le header par défaut de Modal passe sr-only sous lg
	     (cf. variant="compact"). aria-hidden car le nom/description accessibles du dialogue sont
	     déjà portés par le header sr-only. -->
	<div class="mb-4 lg:hidden" aria-hidden="true">
		<p class="text-lg font-bold text-zinc-950">{m.settings_password_modal_title()}</p>
		<p class="mt-1 text-sm text-zinc-500">{m.settings_other_sessions_logged_out_notice()}</p>
	</div>
	<form class="space-y-4" method="POST" action="?view=account&/changePassword" autocomplete="off">
		<div class="space-y-4">
			<ReauthFields
				asksCode={hasSecondFactor}
				idPrefix="password"
				passwordLabel={m.settings_current_password_label()}
			/>

			<label class="block space-y-1.5 text-sm">
				<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_new_password_label()}
				</span>
				<PasswordInput
					name="newPassword"
					required
					minlength={12}
					autocomplete="new-password"
					bind:value={newPasswordValue}
					onblur={() => (newPasswordTouched = true)}
				/>
				{#if newPasswordTooShort}
					<p class="text-xs text-rose-600">{m.settings_password_too_short()}</p>
				{/if}
			</label>

			<label class="block space-y-1.5 text-sm">
				<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_confirm_password_label()}
				</span>
				<PasswordInput
					name="confirmPassword"
					required
					minlength={12}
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
	title={form?.recoveryCodes
		? m.settings_mfa_recovery_codes_title()
		: m.settings_mfa_setup_modal_title()}
	description={form?.recoveryCodes ? undefined : setupModalDescription}
	variant="compact"
	onClose={closeMfaSetupModal}
>
	{#if form?.recoveryCodes}
		<div class="mb-4 lg:hidden" aria-hidden="true">
			<p class="text-lg font-bold text-zinc-950">{m.settings_mfa_recovery_codes_title()}</p>
		</div>
		<p class="text-sm text-zinc-600">{m.settings_mfa_recovery_codes_description()}</p>
		<div class="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4">
			{#each form.recoveryCodes as recoveryCode (recoveryCode)}
				<span class="font-mono text-sm text-amber-900">{recoveryCode}</span>
			{/each}
		</div>
		<div class="mt-4 flex justify-end">
			<Button type="button" class="h-11 w-full lg:h-auto lg:w-auto" onclick={closeMfaSetupModal}>
				{m.settings_mfa_recovery_codes_confirm()}
			</Button>
		</div>
	{:else if form?.totpSetupPending}
		<div class="mb-4 lg:hidden" aria-hidden="true">
			<p class="text-lg font-bold text-zinc-950">{m.settings_mfa_setup_modal_title()}</p>
			<p class="mt-1 text-sm text-zinc-500">{m.settings_mfa_setup_modal_description()}</p>
			<p class="mt-2 text-sm text-zinc-500">{m.settings_other_sessions_logged_out_notice()}</p>
		</div>
		<form class="space-y-4" method="POST" action="?view=account&/confirmTotpSetup">
			<input type="hidden" name="secretBase32" value={form.totpSetupPending.secretBase32} />

			<div class="flex justify-center">
				<img
					src={form.totpSetupPending.qrDataUrl}
					alt={m.settings_mfa_setup_qr_alt()}
					class="h-44 w-44 rounded-md border border-zinc-200"
				/>
			</div>

			<div class="space-y-1.5 text-sm">
				<p class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_mfa_setup_secret_label()}
				</p>
				<p
					class="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-sm break-all text-zinc-900"
				>
					{form.totpSetupPending.secretBase32}
				</p>
			</div>

			<label class="block space-y-1.5 text-sm">
				<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_current_password_label()}
				</span>
				<PasswordInput
					name={REAUTH_FIELDS.password}
					required
					autocomplete="current-password"
					bind:value={mfaSetupPasswordValue}
				/>
			</label>

			<label class="block space-y-1.5 text-sm">
				<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
					{m.settings_mfa_setup_code_label()}
				</span>
				<input
					class="w-full {inputBase}"
					type="text"
					inputmode="numeric"
					name={REAUTH_FIELDS.code}
					required
					autocomplete="one-time-code"
					bind:value={mfaCodeValue}
				/>
			</label>

			{#if form?.totpSetupError}
				<AlertBanner variant="error">{form.totpSetupError}</AlertBanner>
			{/if}

			<div class="flex gap-2 lg:justify-end lg:gap-3">
				<TapLink class="flex-1 justify-center lg:flex-none" onclick={closeMfaSetupModal}>
					{m.common_cancel()}
				</TapLink>
				<Button
					type="submit"
					disabled={mfaCodeValue.length !== 6 || mfaSetupPasswordValue.length === 0}
					class="h-11 flex-1 lg:h-auto lg:flex-none"
				>
					{m.settings_mfa_setup_submit()}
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
		<p class="text-lg font-bold text-zinc-950">{m.settings_mfa_disable_modal_title()}</p>
		<p class="mt-1 text-sm text-zinc-500">{disableModalInstruction}</p>
		<p class="mt-2 text-sm text-zinc-500">{m.settings_other_sessions_logged_out_notice()}</p>
	</div>
	<form class="space-y-4" method="POST" action="?view=account&/disableTotp" autocomplete="off">
		<label class="block space-y-1.5 text-sm">
			<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
				{m.settings_current_password_label()}
			</span>
			<PasswordInput name={REAUTH_FIELDS.password} required autocomplete="current-password" />
		</label>

		<label class="block space-y-1.5 text-sm">
			<span class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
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

<!-- Modale : renommer un compte -->
<Modal
	open={renamingAccount !== null}
	title={m.accounts_rename_modal_title()}
	description={m.accounts_rename_modal_description()}
	onClose={() => (renamingAccount = null)}
>
	<form
		method="POST"
		action="?view=data&/renameAccount"
		class="space-y-4"
		use:enhance={() => {
			renameAccountSubmitting = true;
			return async ({ result, update }) => {
				await update();
				renameAccountSubmitting = false;
				if (result.type === 'success') renamingAccount = null;
			};
		}}
	>
		<input type="hidden" name="id" value={renamingAccount?.id ?? ''} />
		<label class="grid gap-1 text-sm font-medium text-zinc-700">
			{m.import_account_create_field()}
			<!--
			`maxlength` from the server's own constant rather than a literal, so the field and the
			refusal cannot disagree about where the bound is. The field is a convenience; the refusal
			is the enforcement, and a request that bypasses the field still meets it.

			The generic bucket opens this modal with an EMPTY field rather than with « Compte import
			CSV » prefilled: that string is a storage key the user has never been shown, and offering
			it as a starting point would invite them to keep it.
			-->
			<input
				name="newName"
				maxlength={data.accountNameMaxLength}
				required
				value={renamingAccount?.generic ? '' : (renamingAccount?.displayName ?? '')}
				placeholder={m.import_account_create_hint_examples()}
				class={inputBase}
			/>
		</label>
		<div class="flex justify-end gap-3 border-t border-zinc-100 pt-4">
			<TapLink onclick={() => (renamingAccount = null)} disabled={renameAccountSubmitting}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" loading={renameAccountSubmitting}>{m.common_save()}</Button>
		</div>
	</form>
</Modal>

<!--
ConfirmDialog : archiver un compte. Deliberately NOT `tone="danger"`: archiving destroys nothing
and is undone from the same row, and a rose dialog would tell the user otherwise before they read
a word of it.
-->
<form
	method="POST"
	action="?view=data&/archiveAccount"
	use:enhance={() => {
		archiveAccountSubmitting = true;
		return async ({ result, update }) => {
			await update();
			archiveAccountSubmitting = false;
			if (result.type === 'success') archivingAccount = null;
		};
	}}
>
	<input type="hidden" name="id" value={archivingAccount?.id ?? ''} />
	<ConfirmDialog
		open={archivingAccount !== null}
		title={m.accounts_archive_confirm_title({ name: archivingAccount?.displayName ?? '' })}
		confirmLabel={m.accounts_archive()}
		confirmLoading={archiveAccountSubmitting}
		onClose={() => (archivingAccount = null)}
	>
		<p class="text-sm text-zinc-600">{m.accounts_archive_confirm_body()}</p>
	</ConfirmDialog>
</form>

<!-- Modale : renommer une étiquette -->
<Modal
	open={renamingTag !== null}
	title={m.tags_rename_modal_title()}
	description={m.tags_rename_modal_description()}
	onClose={() => (renamingTag = null)}
>
	<form
		method="POST"
		action="?view=data&/renameTag"
		class="space-y-4"
		use:enhance={() => {
			renameTagSubmitting = true;
			return async ({ result, update }) => {
				await update();
				renameTagSubmitting = false;
				if (result.type === 'success') renamingTag = null;
			};
		}}
	>
		<input type="hidden" name="id" value={renamingTag?.id ?? ''} />
		<label class="grid gap-1 text-sm font-medium text-zinc-700">
			{m.tags_rename_name_label()}
			<input
				name="newName"
				maxlength="60"
				required
				value={renamingTag?.name ?? ''}
				class={inputBase}
			/>
		</label>
		<div class="flex justify-end gap-3 border-t border-zinc-100 pt-4">
			<TapLink onclick={() => (renamingTag = null)} disabled={renameTagSubmitting}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" loading={renameTagSubmitting}>{m.common_save()}</Button>
		</div>
	</form>
</Modal>

<!-- ConfirmDialog : supprimer une étiquette -->
<form
	method="POST"
	action="?view=data&/deleteTag"
	use:enhance={() => {
		deleteTagSubmitting = true;
		return async ({ result, update }) => {
			await update();
			deleteTagSubmitting = false;
			if (result.type === 'success') deletingTag = null;
		};
	}}
>
	<input type="hidden" name="id" value={deletingTag?.id ?? ''} />
	<ConfirmDialog
		open={deletingTag !== null}
		title={m.tags_delete_confirm_title({ name: deletingTag?.name ?? '' })}
		confirmLabel={m.common_delete()}
		tone="danger"
		confirmLoading={deleteTagSubmitting}
		onClose={() => (deletingTag = null)}
	>
		{#if (deletingTag?.transactionCount ?? 0) > 0}
			<p class="text-sm text-zinc-600">
				{m.tags_delete_confirm_contains()}
				<strong>{tagTxCount(deletingTag!.transactionCount)}</strong>.
				{m.tags_delete_confirm_detach_suffix()}
			</p>
		{:else}
			<p class="text-sm text-zinc-600">{m.tags_delete_confirm_irreversible()}</p>
		{/if}
	</ConfirmDialog>
</form>

<!--
#326's confirmation. The ConfirmDialog brique, as the issue requires: the deletion is immediate
and account-wide, unlike anything on the designation screen itself.

The body says what a deletion REMOVES FROM PAST IMPORTS, which is the half a user cannot guess:
the transactions stay, and an `/imports` row that used to offer « Voir les colonnes » silently
stops offering it. A confirmation that only promised « vos transactions ne bougent pas » would be
true and would still surprise them.
-->
<form
	method="POST"
	action="?view=data&/deleteColumnMapping"
	use:enhance={() => {
		forgetMappingSubmitting = true;
		return async ({ result, update }) => {
			await update();
			forgetMappingSubmitting = false;
			if (result.type === 'success') forgettingMapping = null;
		};
	}}
>
	<input type="hidden" name="id" value={forgettingMapping?.id ?? ''} />
	<ConfirmDialog
		open={forgettingMapping !== null}
		title={m.settings_mappings_confirm_title()}
		confirmLabel={m.settings_mappings_confirm_action()}
		tone="danger"
		confirmLoading={forgetMappingSubmitting}
		onClose={() => (forgettingMapping = null)}
	>
		<p class="text-sm text-zinc-600">{m.settings_mappings_confirm_body()}</p>
		{#if (forgettingMapping?.importBatchCount ?? 0) > 0}
			<p class="mt-2 text-sm text-zinc-600">
				{mappingBatches(forgettingMapping!.importBatchCount)}
			</p>
		{/if}
	</ConfirmDialog>
</form>

<!--
#599's confirmation, the same ConfirmDialog brique and tone as the correspondance's above. The body
says what forgetting changes (the next statement of that account asks again) and what it does not
(imported transactions stay where they are), which is the half a user cannot guess.
-->
<form
	method="POST"
	action="?view=data&/forgetRememberedAccount"
	use:enhance={() => {
		forgetAccountSubmitting = true;
		return async ({ result, update }) => {
			await update();
			forgetAccountSubmitting = false;
			if (result.type === 'success') forgettingAccount = null;
		};
	}}
>
	<input type="hidden" name="id" value={forgettingAccount?.id ?? ''} />
	<ConfirmDialog
		open={forgettingAccount !== null}
		title={m.settings_remembered_accounts_confirm_title()}
		confirmLabel={m.settings_mappings_forget()}
		tone="danger"
		confirmLoading={forgetAccountSubmitting}
		onClose={() => (forgettingAccount = null)}
	>
		<p class="text-sm text-zinc-600">{m.settings_remembered_accounts_confirm_body()}</p>
	</ConfirmDialog>
</form>

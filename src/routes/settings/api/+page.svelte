<script lang="ts">
	import { getLocalTimeZone, parseDate, today } from '@internationalized/date';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import DialogPhoneHeader from '$lib/components/ui/DialogPhoneHeader.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import CheckRow from '$lib/components/ui/CheckRow.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import DayPicker from '$lib/components/ui/DayPicker.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import {
		ACCESS_TOKEN_NAME_MAX,
		accessTokenDayChoices,
		API_READ_SCOPES,
		API_SCOPES,
		API_WRITE_SCOPES,
		DEFAULT_API_SCOPES,
		defaultAccessTokenDays,
		type ApiScope
	} from '$lib/domain/accessTokens';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, inputBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const dayFormatter = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' });
	const fieldLabel = 'block text-[11px] font-medium tracking-wide text-zinc-500 uppercase';

	let creating = $state(false);
	let name = $state('');
	const OTHER_DAY = 'other';
	const inDays = (count: number) => today(getLocalTimeZone()).add({ days: count }).toString();
	const usualDays = $derived(defaultAccessTokenDays(data.life));
	let expiry = $state('');
	let lastDay = $state('');
	let calendarOpen = $state(false);
	const days = $derived(
		expiry === OTHER_DAY ? parseDate(lastDay).compare(today(getLocalTimeZone())) : Number(expiry)
	);
	let scopes = $state<ApiScope[]>([...DEFAULT_API_SCOPES]);
	/** One group open at a time, so the dialog keeps its height on a phone. */
	let openGroup = $state<'read' | 'write' | null>(null);
	const createDialog = new ReauthDialog(
		() => 'tokenError',
		() => (creating = false)
	);
	const expiryOptions = $derived([
		...accessTokenDayChoices(data.life).map((count) => {
			const day = dayFormatter.format(Date.now() + count * 86_400_000);
			return {
				value: String(count),
				label: count === 365 ? m.api_expiry_year({ day }) : m.api_expiry_days({ days: count, day })
			};
		}),
		...(data.life.min < data.life.max ? [{ value: OTHER_DAY, label: m.api_expiry_other() }] : [])
	]);

	/** The calendar opens on the day the choice before stood for. */
	function chooseExpiry(next: string): void {
		if (next === OTHER_DAY && expiry !== OTHER_DAY) lastDay = inDays(Number(expiry));
		calendarOpen = next === OTHER_DAY;
		expiry = next;
	}

	function openCreation(): void {
		name = '';
		expiry = String(usualDays);
		calendarOpen = false;
		scopes = [...DEFAULT_API_SCOPES];
		openGroup = null;
		creating = true;
	}

	const SCOPE_LABEL: Record<ApiScope, () => string> = {
		'accounts:read': m.api_scope_accounts,
		'transactions:read': m.api_scope_transactions,
		'budgets:read': m.api_scope_budgets,
		'net-worth:read': m.api_scope_net_worth,
		'net-worth-history:read': m.api_scope_net_worth_history,
		'goals:read': m.api_scope_goals,
		'rules:read': m.api_scope_rules,
		'notes:read': m.api_scope_notes,
		'recurring:read': m.api_scope_recurring,
		'alerts:read': m.api_scope_alerts,
		'exchange-rates:read': m.api_scope_exchange_rates,
		'reports:read': m.api_scope_reports,
		'imports:read': m.api_scope_imports,
		'bank-connections:read': m.api_scope_bank_connections,
		'statement-balances:read': m.api_scope_statement_balances,
		'receipts:read': m.api_scope_receipts,
		'accounts:write': m.api_scope_accounts,
		'transactions:write': m.api_scope_transactions,
		'categories:write': m.api_scope_categories,
		'tags:write': m.api_scope_tags,
		'budgets:write': m.api_scope_budgets,
		'net-worth:write': m.api_scope_net_worth,
		'goals:write': m.api_scope_goals,
		'rules:write': m.api_scope_rules,
		'recurring:write': m.api_scope_recurring,
		'alerts:write': m.api_scope_alerts,
		'exchange-rates:write': m.api_scope_exchange_rates,
		'transaction-details:write': m.api_scope_transaction_details,
		'receipts:write': m.api_scope_receipts,
		'statement-balances:write': m.api_scope_statement_balances
	};
	const listFormatter = new Intl.ListFormat(getLocale(), { type: 'conjunction' });
	/** « everything » the group offers, or the names. */
	const namesOf = (group: readonly ApiScope[], granted: readonly ApiScope[]) =>
		group.every((scope) => granted.includes(scope))
			? m.api_everything()
			: listFormatter.format(
					group
						.filter((scope) => granted.includes(scope))
						.map((scope) => SCOPE_LABEL[scope]().toLocaleLowerCase())
				);
	const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);
	function permissionsOf({ scopes: granted }: Token): string[] {
		const reads = namesOf(API_READ_SCOPES, granted);
		const writes = namesOf(API_WRITE_SCOPES, granted);
		return [
			...(reads ? [m.api_reads({ what: reads })] : []),
			...(writes ? [m.api_writes({ what: writes })] : [])
		];
	}

	type Token = PageProps['data']['tokens'][number];
	/** From here the list says how long is left, in time to make a new token before a script stops. */
	const EXPIRES_SOON_DAYS = 7;
	function expiryOf({ expired, expiresAt, daysLeft }: Token): string {
		if (expired) return m.api_expired_on({ day: dayFormatter.format(expiresAt) });
		if (daysLeft > EXPIRES_SOON_DAYS) {
			return m.api_expires_on({ day: dayFormatter.format(expiresAt) });
		}
		return daysLeft > 1 ? m.api_expires_soon({ days: daysLeft }) : m.api_expires_within_a_day();
	}
	let revoking = $state<Token | null>(null);
	const revokeDialog = new ReauthDialog(
		() => 'tokenError',
		() => (revoking = null)
	);

	// Shown until closed, and never again: the server keeps only its hash.
	let closedToken = $state<string>();
	const newToken = $derived(form?.token !== closedToken ? form?.token : undefined);
	const example = $derived(
		`curl -H "Authorization: Bearer ${newToken}" ${page.url.origin}${form?.exampleRoute}`
	);
	const closeNewToken = () => (closedToken = form?.token);
</script>

<svelte:head>
	<title>{m.api_page_title()}</title>
</svelte:head>

{#snippet copyable(label: string, copyLabel: string, value: string, first = false)}
	<div class="space-y-2">
		<div class="flex items-center justify-between gap-3">
			<span class={fieldLabel}>{label}</span>
			<CopyButton
				{value}
				class="min-h-11 lg:min-h-0"
				aria-label={copyLabel}
				data-autofocus={first ? '' : undefined}
			/>
		</div>
		<code
			class="block rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 font-mono text-xs wrap-anywhere text-zinc-900 select-all"
		>
			{value}
		</code>
	</div>
{/snippet}

{#snippet permissions(
	kind: 'read' | 'write',
	label: string,
	info: string,
	group: readonly ApiScope[]
)}
	{@const chosen = group.filter((scope) => scopes.includes(scope))}
	<div>
		<Collapsible
			{label}
			{info}
			value={chosen.length === 0 ? m.api_scope_none() : capitalized(namesOf(group, chosen))}
			open={openGroup === kind}
			ontoggle={() => (openGroup = openGroup === kind ? null : kind)}
		>
			<div class="px-3 pb-2">
				{#each group as scope (scope)}
					{@const on = scopes.includes(scope)}
					<CheckRow
						name="scope"
						value={scope}
						checked={on}
						onchange={(kept) =>
							(scopes = API_SCOPES.filter((each) =>
								each === scope ? kept : scopes.includes(each)
							))}
						class="min-h-11 gap-4"
					>
						<span class="min-w-0 flex-1 text-sm {on ? 'text-zinc-900' : 'text-zinc-500'}">
							{SCOPE_LABEL[scope]()}
						</span>
					</CheckRow>
				{/each}
			</div>
			{#snippet folded()}
				<!-- What is ticked is sent whether its group is open or not. -->
				{#each chosen as scope (scope)}<input type="hidden" name="scope" value={scope} />{/each}
			{/snippet}
		</Collapsible>
	</div>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<BackLink href="{resolve('/settings')}?view=account" label={m.account_menu_settings()} />
		<div class="flex items-center justify-between gap-4">
			<div class="flex items-center gap-1">
				<h1 class={pageTitle}>{m.api_title()}</h1>
				<InfoTip text={m.api_info()} />
			</div>
			{#if data.tokens.length > 0}
				<Button size="field" onclick={openCreation}>{m.api_create()}</Button>
			{/if}
		</div>

		{#if data.tokens.length === 0}
			<EmptyState
				title={m.api_empty_title()}
				description={m.api_empty_description()}
				ctaLabel={m.api_create()}
				onCtaClick={openCreation}
			>
				{#snippet icon()}<Icon name="key" class="h-5 w-5 text-zinc-500" />{/snippet}
			</EmptyState>
		{:else}
			<ul class="{cardBase} divide-y divide-zinc-100">
				{#each data.tokens as token (token.id)}
					<li class="flex items-center gap-3 px-5 py-4">
						<div class="min-w-0 flex-1">
							<p class="text-sm font-medium break-words text-zinc-900">{token.name}</p>
							{#each permissionsOf(token) as permission (permission)}
								<p class="mt-0.5 text-xs text-zinc-500">{permission}</p>
							{/each}
							<p class="mt-0.5 flex flex-wrap gap-x-3 text-xs text-zinc-500 tabular-nums">
								<span class={token.daysLeft > EXPIRES_SOON_DAYS ? '' : 'text-amber-700'}>
									{expiryOf(token)}
								</span>
								<span>
									{token.lastUsedAt
										? m.api_last_used({ day: dayFormatter.format(token.lastUsedAt) })
										: m.api_never_used()}
								</span>
							</p>
						</div>
						<Button
							variant="secondary"
							size="sm"
							class="min-h-11 shrink-0 lg:min-h-0"
							aria-label={token.expired
								? m.api_remove_aria({ name: token.name })
								: m.api_revoke_aria({ name: token.name })}
							onclick={() => (revoking = token)}
						>
							{token.expired ? m.api_remove() : m.api_revoke()}
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a
			href="https://github.com/NonoHM/budgetpilot/blob/main/docs/using/api-access.md"
			target="_blank"
			rel="noreferrer"
			class="inline-flex min-h-11 items-center gap-1.5 rounded-xl text-sm font-medium text-zinc-700 underline underline-offset-4 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
		>
			{m.api_docs()}
			<Icon name="external-link" class="h-4 w-4 text-zinc-500" />
			<span class="sr-only">{m.common_opens_new_tab()}</span>
		</a>
	</section>
</main>

<form
	bind:this={createDialog.formEl}
	method="POST"
	action="?/createAccessToken"
	autocomplete="off"
	oninput={createDialog.resume}
	use:enhance={createDialog.submit}
>
	<ConfirmDialog
		open={creating}
		title={m.api_create()}
		icon="key"
		confirmLabel={m.api_create_confirm()}
		phase={createDialog.phase}
		error={createDialog.error}
		onClose={createDialog.close}
	>
		<div class="space-y-4 pt-2 text-left">
			<label class="block space-y-2 text-sm">
				<span class={fieldLabel}>{m.api_name_label()}</span>
				<input
					class="w-full {inputBase}"
					name="name"
					bind:value={name}
					data-autofocus
					required
					maxlength={ACCESS_TOKEN_NAME_MAX}
					placeholder={m.api_name_placeholder()}
				/>
			</label>
			<div class="space-y-2">
				<span class={fieldLabel}>{m.api_permissions_label()}</span>
				<div class="divide-y divide-zinc-200 rounded-xl border border-zinc-200">
					{@render permissions('read', m.api_scope_label(), m.api_scope_info(), API_READ_SCOPES)}
					{@render permissions(
						'write',
						m.api_scope_write_label(),
						m.api_scope_write_info(),
						API_WRITE_SCOPES
					)}
				</div>
			</div>
			<div class="space-y-2">
				<span class={fieldLabel}>{m.api_expiry_label()}</span>
				<input type="hidden" name="days" value={days} />
				<Select
					options={expiryOptions}
					value={expiry}
					onValueChange={chooseExpiry}
					ariaLabel={m.api_expiry_label()}
				/>
				{#if expiry === OTHER_DAY}
					<DayPicker
						bind:value={lastDay}
						bind:open={calendarOpen}
						minIso={inDays(data.life.min)}
						maxIso={inDays(data.life.max)}
						todayIso={inDays(0)}
						label={m.api_expiry_other()}
						gridLabel={m.api_expiry_calendar()}
						chosenLabel={m.api_expiry_chosen()}
						sayChosen={m.api_expiry_last_day}
					/>
				{/if}
			</div>
			<ReauthFields
				asksCode={data.asksCode}
				idPrefix="api-token"
				passwordLabel={m.login_password_label()}
			/>
		</div>
	</ConfirmDialog>
</form>

<Modal
	open={newToken !== undefined}
	title={m.api_created_title()}
	description={m.api_created_once()}
	variant="compact"
	stayOpen
	onClose={closeNewToken}
>
	<div class="flex flex-col gap-5">
		<DialogPhoneHeader
			title={m.api_created_title()}
			description={m.api_created_once()}
			icon="check"
		/>
		{@render copyable(m.api_token_label(), m.api_copy_token_aria(), newToken ?? '', true)}
		{#if form?.exampleRoute}
			{@render copyable(m.api_example_label(), m.api_copy_example_aria(), example)}
		{/if}
		<div class="flex justify-end">
			<Button class="h-11 w-full lg:h-auto lg:w-auto" onclick={closeNewToken}>
				{m.api_done()}
			</Button>
		</div>
	</div>
</Modal>

<form method="POST" action="?/revokeAccessToken" use:enhance={revokeDialog.submit}>
	<input type="hidden" name="id" value={revoking?.id ?? ''} />
	<ConfirmDialog
		open={revoking !== null}
		title={revoking?.expired
			? m.api_remove_aria({ name: revoking.name })
			: m.api_revoke_title({ name: revoking?.name ?? '' })}
		description={revoking?.expired ? undefined : m.api_revoke_description()}
		confirmLabel={revoking?.expired ? m.api_remove() : m.api_revoke()}
		tone="danger"
		phase={revokeDialog.phase}
		error={revokeDialog.error}
		onClose={revokeDialog.close}
	/>
</form>

<script lang="ts">
	import { getLocalTimeZone, parseDate, today } from '@internationalized/date';
	import { page } from '$app/state';
	import PermissionPicker from '$lib/components/api/PermissionPicker.svelte';
	import { KIND_LABEL, permissionLines } from '$lib/components/api/permissionText';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import DialogPhoneHeader from '$lib/components/ui/DialogPhoneHeader.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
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
		DEFAULT_API_SCOPES,
		defaultAccessTokenDays,
		type ApiScope
	} from '$lib/domain/accessTokens';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, inputBase, pageShell, pageTitle, sectionTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const dayFormatter = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' });
	/** A transaction's day is stored at midnight UTC. */
	const transactionDay = new Intl.DateTimeFormat(getLocale(), {
		dateStyle: 'medium',
		timeZone: 'UTC'
	});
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
		creating = true;
	}

	type Deletion = PageProps['data']['deletions'][number]['deletions'][number];
	const nameOf = ({ kind, label }: Deletion) =>
		kind === 'categories' || kind === 'budgets' ? categoryDisplayName(label, getLocale()) : label;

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

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/api" />
		<div class="flex items-center justify-between gap-4">
			<div class="flex items-center gap-1">
				<h1 class={pageTitle}>{m.api_title()}</h1>
				<InfoTip text={m.api_info()} />
			</div>
			{#if data.tokens.length > 0}
				<Button size="field" onclick={openCreation}>{m.api_create()}</Button>
			{/if}
		</div>

		{#if form?.keepError}<AlertBanner variant="error">{form.keepError}</AlertBanner>{/if}
		{#if data.deletions.length > 0}
			<section class="space-y-2" aria-labelledby="deletions-title">
				<div class="flex items-center gap-1">
					<h2 id="deletions-title" class={sectionTitle}>{m.api_deletions_title()}</h2>
					<InfoTip text={m.api_deletions_info()} />
				</div>
				{#each data.deletions as { tokenId, tokenName, total, deletions } (tokenId)}
					<form method="POST" action="?/keepDeletions" class={cardBase} use:enhance>
						<div class="flex items-center gap-3 border-b border-zinc-100 px-5 py-3">
							<p class="min-w-0 flex-1 text-sm break-words text-zinc-500">
								{m.api_deletions_by({ token: tokenName })}
							</p>
							{#if total > 1}
								<Button
									type="submit"
									name="token"
									value={tokenId}
									variant="secondary"
									size="sm"
									class="min-h-11 shrink-0 lg:min-h-0"
									aria-label={m.api_keep_all_aria({ token: tokenName })}
								>
									{m.api_keep_all()}
								</Button>
							{/if}
						</div>
						<ul class="divide-y divide-zinc-100">
							{#each deletions as deletion (deletion.id)}
								<li class="flex items-center gap-3 px-5 py-3">
									<div class="min-w-0 flex-1">
										<p class="text-sm font-medium break-words text-zinc-900">{nameOf(deletion)}</p>
										{#if deletion.transaction}
											{@const { date, amountCents } = deletion.transaction}
											<p class="mt-0.5 text-xs text-zinc-700 tabular-nums">
												{m.api_deletion_transaction({
													day: transactionDay.format(date),
													amount: formatCents(amountCents, getLocale(), deletion.transaction)
												})}
											</p>
										{/if}
										<p class="mt-0.5 text-xs text-zinc-500 tabular-nums">
											{m.api_deletion_line({
												kind: KIND_LABEL[deletion.kind](),
												day: dayFormatter.format(deletion.dueAt)
											})}
										</p>
									</div>
									<Button
										type="submit"
										name="id"
										value={deletion.id}
										variant="secondary"
										size="sm"
										class="min-h-11 shrink-0 lg:min-h-0"
										aria-label={m.api_keep_aria({ name: nameOf(deletion) })}
									>
										{m.api_keep()}
									</Button>
								</li>
							{/each}
						</ul>
						{#if total > deletions.length}
							<p class="border-t border-zinc-100 px-5 py-3 text-sm text-zinc-500">
								{m.api_deletions_more({ count: total - deletions.length })}
							</p>
						{/if}
					</form>
				{/each}
			</section>
		{/if}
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
							{#each permissionLines(token.scopes) as permission (permission)}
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
			<PermissionPicker bind:scopes onchange={createDialog.resume} />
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
		description={[
			...(revoking?.expired ? [] : [m.api_revoke_description()]),
			...(data.deletions.some(({ tokenId }) => tokenId === revoking?.id)
				? [m.api_revoke_keeps()]
				: [])
		].join(' ') || undefined}
		confirmLabel={revoking?.expired ? m.api_remove() : m.api_revoke()}
		tone="danger"
		phase={revokeDialog.phase}
		error={revokeDialog.error}
		onClose={revokeDialog.close}
	/>
</form>

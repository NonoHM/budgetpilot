<script lang="ts">
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import RecoveryCodes from '$lib/components/RecoveryCodes.svelte';
	import TotpSetupFields from '$lib/components/TotpSetupFields.svelte';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const codes = $derived(form && 'recoveryCodes' in form ? form.recoveryCodes : undefined);
	const refused = $derived(form && 'error' in form ? form : undefined);
	// Sent twice, the second answer would replace the one that shows the codes.
	let sending = $state(false);
</script>

<svelte:head>
	<title>{m.two_factor_required_page_title()}</title>
</svelte:head>

<AuthCard>
	{#snippet title()}
		{#if codes}
			<h1 class="text-xl font-bold">{m.settings_mfa_recovery_codes_title()}</h1>
		{:else}
			<div class="flex items-start justify-between gap-2">
				<h1 class="text-xl font-bold">{m.two_factor_required_heading()}</h1>
				<span class="-mt-2 -mr-3"><InfoTip text={m.two_factor_required_info()} /></span>
			</div>
			<p class="mt-1 text-sm text-zinc-600">{m.settings_mfa_setup_modal_description()}</p>
		{/if}
	{/snippet}

	{#if codes}
		<RecoveryCodes {codes} />
		{#if form && 'alertAddressErased' in form && form.alertAddressErased}
			<p class="mt-4 text-sm text-zinc-500">{m.alert_address_erased_where_again()}</p>
		{/if}
		<Button href={resolve('/')} class="mt-6 w-full justify-center !rounded-xl">
			{m.settings_mfa_recovery_codes_confirm()}
		</Button>
	{:else}
		<!-- No `enhance`: the codes are on the answer to this very post, and shown once. -->
		<form class="space-y-4" method="POST" autocomplete="off" onsubmit={() => (sending = true)}>
			<TotpSetupFields offer={refused?.offer ?? data.offer} />

			{#if refused}
				<AlertBanner variant="error" focusOnShow>{refused.error}</AlertBanner>
			{/if}

			{#if data.endsTokens}
				<p class="text-sm text-zinc-500">{m.settings_other_sessions_and_tokens_notice()}</p>
			{/if}
			{#if data.endsAlerts}
				<p class="text-sm text-zinc-500">{m.settings_alert_address_notice()}</p>
			{/if}

			<Button type="submit" loading={sending} class="w-full justify-center !rounded-xl">
				{m.settings_mfa_setup_submit()}
			</Button>
		</form>

		<form method="POST" action="/logout" class="mt-4">
			<TapLink type="submit">{m.force_password_logout()}</TapLink>
		</form>
	{/if}
</AuthCard>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$lib/forms/enhance';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { inputBase } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let sending = $state(false);
</script>

<svelte:head>
	<title>{m.forgot_password_page_title()}</title>
</svelte:head>

<AuthCard>
	{#snippet title()}
		<h1 class="text-2xl font-bold">{m.forgot_password_heading()}</h1>
		{#if data.available && !form?.sentTo}
			<p class="mt-1 text-sm text-zinc-600">{m.forgot_password_description()}</p>
		{/if}
	{/snippet}

	<div role="status">
		{#if form?.sentTo}
			<div class="flex items-start text-sm text-zinc-700">
				<p class="min-w-0 py-3 wrap-anywhere">{m.forgot_password_sent({ email: form.sentTo })}</p>
				<InfoTip text={m.forgot_password_sent_info()} />
			</div>
		{/if}
	</div>

	{#if !data.available}
		<div class="flex items-start text-sm text-zinc-700">
			<p class="py-3">{m.forgot_password_unavailable()}</p>
			<InfoTip text={m.forgot_password_unavailable_info()} />
		</div>
	{:else if !form?.sentTo}
		<form
			class="grid grid-cols-1 gap-4"
			method="POST"
			use:enhance={() => {
				sending = true;
				return async ({ update }) => {
					await update({ reset: false });
					sending = false;
				};
			}}
		>
			<label class="grid grid-cols-1 gap-1 text-sm font-medium">
				{m.login_email_label()}
				<input class={inputBase} name="email" type="email" autocomplete="email" required />
			</label>
			{#if form?.error}
				<AlertBanner variant="error">{form.error}</AlertBanner>
			{/if}
			<Button
				type="submit"
				size="field"
				loading={sending}
				class="!h-auto min-h-11 w-full justify-center !rounded-xl py-2"
			>
				{m.forgot_password_submit()}
			</Button>
		</form>
	{/if}

	<div class="mt-2"><TapLink href={resolve('/login')}>{m.forgot_password_back()}</TapLink></div>
</AuthCard>

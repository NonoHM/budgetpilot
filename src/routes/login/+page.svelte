<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { resolve } from '$app/paths';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import BannerLines from '$lib/components/ui/BannerLines.svelte';
	import { inputBase } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head>
	<title>{m.login_page_title()}</title>
</svelte:head>

<AuthCard play={!form}>
	{#snippet title()}
		<h1 class="text-2xl font-bold">{m.login_heading()}</h1>
	{/snippet}

	{#if data.signedOutIdle}
		<AlertBanner variant="info" class="mb-4">{m.login_notice_signed_out_idle()}</AlertBanner>
	{/if}
	{#if data.notice === 'registration_closed'}
		<AlertBanner variant="info" class="mb-4">{m.register_notice_closed()}</AlertBanner>
	{:else if data.notice === 'bank_consent_kept'}
		<BannerLines
			lines={[m.login_notice_bank_consent_kept()]}
			help={m.bank_consent_kept_help()}
			variant="warning"
			class="mb-4"
		/>
	{/if}

	{#if data.notice === 'password_reset'}
		<AlertBanner variant="info" class="mb-4">{m.login_notice_password_reset()}</AlertBanner>
	{:else if data.notice === 'account_exists'}
		<AlertBanner variant="info" class="mb-4">{m.login_notice_account_exists()}</AlertBanner>
	{/if}

	<form class="grid gap-4" method="POST">
		<label class="grid gap-1 text-sm font-medium">
			{m.login_email_label()}
			<input class={inputBase} name="email" type="email" autocomplete="email" required />
		</label>
		<label class="grid gap-1 text-sm font-medium">
			{m.login_password_label()}
			<PasswordInput name="password" autocomplete="current-password" required />
		</label>

		{#if form?.error}
			<AlertBanner variant="error">{form.error}</AlertBanner>
		{/if}

		<Button type="submit" class="w-full justify-center !rounded-xl">{m.login_submit()}</Button>
	</form>

	<div class="mt-2">
		<TapLink href={resolve('/forgot-password')}>{m.login_forgot()}</TapLink>
	</div>
	{#if data.canRegister}
		<p class="mt-1 text-sm text-zinc-600">
			{m.login_no_account()}
			<a class="font-medium text-zinc-950 underline" href={resolve('/register')}>
				{m.login_register_link()}
			</a>
		</p>
	{/if}
</AuthCard>

<script lang="ts">
	import { onMount } from 'svelte';
	import { deserialize } from '$app/forms';
	import { resolve } from '$app/paths';
	import { enhance } from '$lib/forms/enhance';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import NewPasswordField from '$lib/components/ui/NewPasswordField.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// After `#`, so it is never in a request's address (see the server file).
	let token = $state('');
	let link = $state<'checking' | 'open' | 'ended' | 'no_answer'>('checking');
	let email = $state('');
	let saving = $state(false);

	async function check(): Promise<void> {
		const asked = location.hash.slice(1);
		token = asked;
		email = '';
		link = 'checking';
		const body = new FormData();
		body.set('token', asked);
		try {
			const response = await fetch('?/check', {
				method: 'POST',
				signal: AbortSignal.timeout(15_000),
				headers: { 'x-sveltekit-action': 'true' },
				body
			});
			const result = deserialize(await response.text());
			// Another link opened in the same tab meanwhile: its own answer counts.
			if (asked !== token) return;
			if (result.type === 'success') {
				email = String(result.data?.email ?? '');
				link = 'open';
			} else link = result.type === 'failure' ? 'ended' : 'no_answer';
		} catch {
			if (asked === token) link = 'no_answer';
		}
	}
	onMount(() => void check());
</script>

<svelte:window onhashchange={check} />
<svelte:head>
	<title>{m.reset_password_page_title()}</title>
</svelte:head>

<AuthCard>
	{#snippet title()}
		<div class="flex items-center">
			<h1 class="text-2xl font-bold">{m.reset_password_heading()}</h1>
			{#if link !== 'ended'}<InfoTip text={m.reset_password_info()} />{/if}
		</div>
		{#if link !== 'ended'}
			<p class="mt-1 min-h-5 truncate text-sm text-zinc-600">{email}</p>
		{/if}
	{/snippet}

	<noscript>
		<AlertBanner variant="error" class="mb-4">{m.reset_password_noscript()}</AlertBanner>
	</noscript>

	{#if link === 'ended'}
		<AlertBanner variant="error">{m.reset_password_ended()}</AlertBanner>
		<Button
			href={resolve('/forgot-password')}
			size="field"
			class="mt-4 !h-auto min-h-11 w-full justify-center !rounded-xl py-2"
		>
			{m.reset_password_new_link()}
		</Button>
		<div class="mt-2"><TapLink href={resolve('/login')}>{m.forgot_password_back()}</TapLink></div>
	{:else if link === 'no_answer'}
		<AlertBanner variant="error">{m.reset_password_no_answer()}</AlertBanner>
		<Button
			onclick={check}
			size="field"
			class="mt-4 !h-auto min-h-11 w-full justify-center !rounded-xl py-2"
		>
			{m.common_retry()}
		</Button>
	{:else}
		<form
			class="grid grid-cols-1 gap-4"
			method="POST"
			action="?/reset"
			use:enhance={() => {
				saving = true;
				return async ({ result, update }) => {
					// Its hour passed, or the password was changed, while this one was typed.
					if (result.type === 'failure' && result.data?.ended) link = 'ended';
					await update({ reset: false });
					saving = false;
				};
			}}
		>
			<input type="hidden" name="token" value={token} />
			<!-- For the password manager, which would otherwise save the password with no account. -->
			<input type="email" autocomplete="username" value={email} readonly hidden />
			<NewPasswordField
				name="newPassword"
				label={m.force_password_new_label()}
				minLength={data.passwordMinLength}
				{email}
			/>
			<label class="grid grid-cols-1 gap-2 text-sm font-medium">
				{m.force_password_confirm_label()}
				<PasswordInput name="confirmPassword" required autocomplete="new-password" />
			</label>
			{#if form && 'error' in form}
				<AlertBanner variant="error">{form.error}</AlertBanner>
			{/if}
			<Button
				type="submit"
				size="field"
				disabled={link !== 'open'}
				loading={saving}
				class="!h-auto min-h-11 w-full justify-center !rounded-xl py-2"
			>
				{m.reset_password_submit()}
			</Button>
		</form>
	{/if}
</AuthCard>

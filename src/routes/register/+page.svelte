<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { resolve } from '$app/paths';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import NewPasswordField from '$lib/components/ui/NewPasswordField.svelte';
	import ProfileFields from '$lib/components/ProfileFields.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import { easeOut, MOTION, motionDuration } from '$lib/motion';
	import { inputBase } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const refusedEmail = $derived(form && 'email' in form ? form.email : undefined);
	let typedEmail = $state<string>();
	const profile = $derived(
		(form && 'profile' in form && form.profile) || { firstName: '', lastName: '', birthDate: '' }
	);
	const refused = $derived(
		form && 'profileField' in form && form.profileField && form.profileError
			? { name: form.profileField, why: form.profileError }
			: null
	);
	// Two fields to sign up; what is optional stays one press away. It does not fold back, which would
	// drop what was typed.
	let adding = $state(false);
	const profileOpen = $derived(adding || Object.values(profile).some(Boolean));
	const email = $derived(data.inviteEmail ?? typedEmail ?? refusedEmail ?? '');

	/** The button that opened them is gone: the focus goes on, and not to the top of the page. */
	function startInFirstField(fields: HTMLElement): void {
		if (untrack(() => adding)) fields.querySelector('input')?.focus();
	}
</script>

<svelte:head>
	<title>{m.register_page_title()}</title>
</svelte:head>

<AuthCard play={!form}>
	{#snippet title()}
		<h1 class="text-2xl font-bold">{m.register_heading()}</h1>
	{/snippet}

	{#if data.inviteEmail}
		<p class="mb-4 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-600">
			{m.register_invite_notice({ email: data.inviteEmail })}
		</p>
	{/if}

	<form class="grid gap-4" method="POST">
		<label class="grid gap-1 text-sm font-medium">
			{m.register_email_label()}
			<input
				class={inputBase}
				name="email"
				type="email"
				autocomplete="email"
				value={data.inviteEmail ?? refusedEmail ?? ''}
				oninput={(event) => (typedEmail = event.currentTarget.value)}
				readonly={Boolean(data.inviteEmail)}
				required
			/>
		</label>
		<NewPasswordField
			name="password"
			label={m.register_password_label()}
			minLength={data.passwordMinLength}
			{email}
		/>
		{#if data.requiresBootstrapToken}
			<label class="grid gap-1 text-sm font-medium">
				{m.register_bootstrap_token_label()}
				<input class={inputBase} name="bootstrapToken" type="password" autocomplete="off" />
				<span class="mt-1 block text-xs font-normal text-zinc-500">
					{m.register_bootstrap_token_hint()}
				</span>
			</label>
		{/if}

		{#if profileOpen}
			<fieldset
				class="grid min-w-0 gap-4"
				in:fade={{ duration: motionDuration(MOTION.overlayInMs), easing: easeOut }}
				{@attach startInFirstField}
			>
				<legend class="sr-only">{m.register_profile_add()}</legend>
				<p class="text-xs text-zinc-500">{m.profile_description()}</p>
				<ProfileFields {profile} {refused} />
			</fieldset>
		{:else}
			<TapLink class="gap-1.5 justify-self-start" onclick={() => (adding = true)}>
				<Icon name="add" class="h-4 w-4" />
				{m.register_profile_add()}
			</TapLink>
		{/if}

		{#if form?.error}
			<AlertBanner variant="error">{form.error}</AlertBanner>
		{/if}
		{#if form?.success}
			<AlertBanner variant="success">{form.success}</AlertBanner>
		{/if}

		<Button type="submit" class="w-full justify-center !rounded-xl">{m.register_submit()}</Button>
	</form>

	<p class="mt-4 text-sm text-zinc-600">
		{m.register_has_account()}
		<a class="font-medium text-zinc-950 underline" href={resolve('/login')}>
			{m.register_login_link()}
		</a>
	</p>
</AuthCard>

<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, goto, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import SentCodeField from '$lib/components/ui/SentCodeField.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { emailLinkCode } from '$lib/domain/emailLink';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let code = $state('');
	/** The action on its way, one at a time. */
	let running = $state('');
	const resent = createFlash();
	let element = $state<HTMLFormElement>();
	let resend = $state<HTMLButtonElement>();

	// The mail's link fills the code in and waits for the button: any site can open such a link.
	async function readEmailLink(): Promise<void> {
		const linked = emailLinkCode(location.hash);
		if (!linked) return;
		// Once the router has started, which the first call does not wait for.
		await tick();
		replaceState(resolve('/register/confirm'), {});
		code = linked;
	}
	afterNavigate(readEmailLink);
</script>

<svelte:window onhashchange={readEmailLink} />
<svelte:head>
	<title>{m.sign_up_confirm_page_title()}</title>
</svelte:head>

<AuthCard>
	{#snippet title()}
		<h1 class="text-2xl font-bold">{m.sign_up_confirm_heading()}</h1>
	{/snippet}

	{#if form?.success}
		<AlertBanner variant="success">{form.success}</AlertBanner>
	{:else if data.address === null}
		{#if form?.error}
			<AlertBanner variant="error" focusOnShow>{form.error}</AlertBanner>
		{:else}
			<p class="text-sm text-zinc-700">{m.sign_up_confirm_none()}</p>
		{/if}
		<div class="mt-2">
			<TapLink href={resolve('/register')}>{m.sign_up_confirm_back()}</TapLink>
		</div>
	{:else}
		<form
			bind:this={element}
			class="grid grid-cols-1 gap-4"
			method="POST"
			action="?/confirm"
			use:enhance={({ action, cancel }) => {
				if (running) return cancel();
				running = action.search.slice(2);
				return async ({ result, update }) => {
					await update({ reset: false });
					if (result.type === 'success' && running === 'resend') {
						code = '';
						resent.show();
					}
					running = '';
				};
			}}
		>
			<SentCodeField
				id="sign-up-code"
				name="code"
				address={data.address}
				bind:value={code}
				resent={resent.on}
				disabled={running !== ''}
				labelClass="text-sm font-medium"
				onresend={() => element?.requestSubmit(resend)}
				onother={() => goto(resolve('/register'))}
			/>
			{#if form?.error}
				<AlertBanner variant="error" focusOnShow>{form.error}</AlertBanner>
			{/if}
			<Button
				type="submit"
				loading={running === 'confirm'}
				class="w-full justify-center !rounded-xl"
			>
				{m.register_submit()}
			</Button>
			<!-- What « Send again » submits, after the button Enter presses in the field. -->
			<button
				type="submit"
				hidden
				formnovalidate
				formaction="?/resend"
				bind:this={resend}
				tabindex="-1"
			></button>
		</form>
	{/if}
</AuthCard>

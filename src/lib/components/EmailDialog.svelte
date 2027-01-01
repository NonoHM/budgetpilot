<script lang="ts">
	import { tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';
	import { shownIdentity } from '$lib/shownIdentity';
	import { inputBase } from '$lib/styles';
	import AlertBanner from './AlertBanner.svelte';
	import Button from './Button.svelte';
	import Modal from './Modal.svelte';
	import DialogPhoneHeader from './ui/DialogPhoneHeader.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import ReauthFields from './ui/ReauthFields.svelte';
	import SentCodeField from './ui/SentCodeField.svelte';
	import TapLink from './ui/TapLink.svelte';

	/**
	 * A member's own address (#2030): the new one with the password, then the code it received. What
	 * waits for its code is the server's, so this opens on the code after the member went to read the
	 * mail and the phone reloaded the page.
	 */
	let {
		open,
		byCode,
		pending,
		asksCode,
		linkCode = '',
		onClose
	}: {
		open: boolean;
		/** A mail server is set: the new address gets a code. Without one it applies at once. */
		byCode: boolean;
		pending: string | null;
		asksCode: boolean;
		/** The code of the mail's link, there to confirm. */
		linkCode?: string;
		onClose: () => void;
	} = $props();

	let typing = $state(false);
	const waiting = $derived(!typing && pending !== null);
	/** The action on its way, one at a time. */
	let running = $state('');
	let error = $state('');
	let code = $state('');
	const resent = createFlash();
	let form = $state<HTMLFormElement>();
	let cancel = $state<HTMLButtonElement>();
	let resend = $state<HTMLButtonElement>();

	/** The mail server's refusal names the address, which discreet mode hides. */
	const masked = (text: string) =>
		waiting && pending ? text.replaceAll(pending, shownIdentity(pending)) : text;

	// Filled in, not sent: whoever owns a mistyped address could have passed the link on, and the
	// member sees the address beside the button. Any site can open such a link too.
	$effect(() => {
		if (open && linkCode) code = linkCode;
	});

	function close(): void {
		error = '';
		code = '';
		typing = false;
		onClose();
	}

	/** The field that had the focus is gone with its step. */
	async function focusField(): Promise<void> {
		await tick();
		form?.querySelector<HTMLInputElement>('input')?.focus();
	}

	async function typeAnother(): Promise<void> {
		error = '';
		typing = true;
		await focusField();
	}
</script>

<Modal
	{open}
	title={m.email_change_title()}
	variant="compact"
	busy={running !== ''}
	startInField={waiting || !amountsHidden()}
	onClose={close}
>
	<DialogPhoneHeader title={m.email_change_title()} icon="mail" />
	<form
		bind:this={form}
		method="POST"
		action="?view=account&/{waiting ? 'confirmEmail' : 'changeEmail'}"
		class="mt-5 space-y-4 lg:mt-0"
		oninput={() => (error = '')}
		use:enhance={({ action, cancel: stop }) => {
			if (running) return stop();
			const name = action.search.split('/')[1];
			running = name;
			error = '';
			return async ({ result, update }) => {
				if (result.type === 'success' && result.data?.emailChanged) {
					running = '';
					close();
					// The page says it, once the dialog is going.
					return update();
				}
				if (result.type === 'redirect') return update();
				// No answer: what was typed stays, to be sent again.
				if (result.type !== 'error') await invalidateAll();
				running = '';
				if (result.type === 'error') error = m.error_generic_description();
				else if (result.type === 'failure') error = masked(String(result.data?.emailError));
				else if (name === 'cancelEmail') close();
				else if (name === 'resendEmailCode') {
					code = '';
					resent.show();
				} else {
					typing = false;
					await focusField();
				}
			};
		}}
	>
		{#if waiting}
			<SentCodeField
				id="email-change-code"
				name="emailCode"
				address={shownIdentity(pending ?? '')}
				bind:value={code}
				resent={resent.on}
				disabled={running !== ''}
				labelClass="text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
				onresend={() => form?.requestSubmit(resend)}
				onother={typeAnother}
			/>
		{:else}
			<div class="space-y-2 text-left">
				<div class="-mt-3 -mb-1.5 flex items-center">
					<label
						for="email-change-new"
						class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
					>
						{m.email_change_new()}
					</label>
					<InfoTip text={byCode ? m.email_change_info() : m.email_change_info_no_mail()} />
				</div>
				<input
					id="email-change-new"
					name="newEmail"
					type="email"
					autocomplete="email"
					autocapitalize="off"
					spellcheck="false"
					maxlength="254"
					required
					class="{inputBase} w-full"
				/>
			</div>
			<ReauthFields {asksCode} idPrefix="email-change" passwordLabel={m.login_password_label()} />
		{/if}
		{#if error}
			<AlertBanner variant="error" focusOnShow>{error}</AlertBanner>
		{/if}
		<div class="flex gap-2 lg:justify-end lg:gap-3">
			<TapLink
				class="flex-1 justify-center lg:flex-none"
				onclick={() => (waiting ? form?.requestSubmit(cancel) : close())}
				disabled={running !== ''}
			>
				{m.common_cancel()}
			</TapLink>
			<Button
				type="submit"
				loading={running === 'changeEmail' || running === 'confirmEmail'}
				class="h-11 flex-1 lg:h-auto lg:flex-none"
			>
				{waiting ? m.common_confirm() : byCode ? m.alert_mail_get_code() : m.common_save()}
			</Button>
			{#if waiting}
				<!-- What « Cancel » and « Send again » submit, after the button Enter presses in the field. -->
				<button
					type="submit"
					hidden
					formnovalidate
					formaction="?view=account&/cancelEmail"
					bind:this={cancel}
					tabindex="-1"
				></button>
				<button
					type="submit"
					hidden
					formnovalidate
					formaction="?view=account&/resendEmailCode"
					bind:this={resend}
					tabindex="-1"
				></button>
			{/if}
		</div>
	</form>
</Modal>

<script lang="ts">
	import { tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import type { MailStatus } from '$lib/server/alerts/mail';
	import { inputBase } from '$lib/styles';
	import AccessConfirmDialog from './AccessConfirmDialog.svelte';
	import Button from './Button.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import SwitchSetting from './ui/SwitchSetting.svelte';
	import TapLink from './ui/TapLink.svelte';

	/**
	 * Alerts by mail (#1735). One press sends a code to the address of the account; the code turns
	 * sending on. The address waiting for its code is the server's, so the field is still there after
	 * the member went to read the mail and the phone reloaded the page. Another address is posted alone
	 * first, as in `AlertPushCard`: the password is asked for only once it is one to write to.
	 */
	let {
		mail,
		asksCode,
		isOpen = $bindable(false)
	}: { mail: MailStatus; asksCode: boolean; isOpen?: boolean } = $props();

	const on = $derived(mail.address !== null);
	let typing = $state(false);
	const step = $derived(typing ? 'address' : mail.pending ? 'code' : 'closed');
	$effect(() => {
		isOpen = step !== 'closed';
	});

	let address = $state('');
	let code = $state('');
	let error = $state('');
	/** The action on its way: one at a time, since two out of order would leave the older choice. */
	let running = $state('');
	const tested = createFlash();
	const resent = createFlash();

	const PROBLEM = {
		off: () => '',
		working: () => '',
		failing: m.alert_push_failing,
		stopped: m.alert_push_stopped,
		closed: m.alert_mail_closed
	};
	const said = $derived(error || PROBLEM[mail.state]());

	/** The address waiting for the password, in the dialog. */
	let confirming = $state('');
	/** Its code left, so closing the dialog moves the card on. */
	let accepted = false;

	let form = $state<HTMLFormElement>();
	let resend = $state<HTMLButtonElement>();
	let turnOff = $state<HTMLButtonElement>();

	/** The control pressed is gone with the block it was in, so the focus goes to the next one. */
	async function focusNext(): Promise<void> {
		await tick();
		const find = (what: string) => form?.querySelector<HTMLElement>(what);
		// While an address is in use, its switch stands above the field.
		(find('input:not([type="hidden"])') ?? find('#alert-mail, [data-setup]'))?.focus();
	}

	async function type(open: boolean): Promise<void> {
		if (running) return;
		typing = open;
		address = '';
		error = '';
		await focusNext();
	}

	function stop(): void {
		if (running) return;
		typing = false;
		form?.requestSubmit(turnOff);
	}

	async function closeConfirm(): Promise<void> {
		confirming = '';
		if (!accepted) return;
		accepted = false;
		// Once the dialog has given the focus back to the button that is about to go.
		await tick();
		await type(false);
	}
</script>

{#snippet saidLine()}
	{#if said}
		<p id="alert-mail-said" role={error ? 'alert' : 'status'} class="text-sm text-rose-700">
			{said}
		</p>
	{/if}
{/snippet}

<form
	method="POST"
	action="?/mailCode"
	novalidate
	bind:this={form}
	use:enhance={({ action, formData, cancel }) => {
		if (running) return cancel();
		const name = action.search.slice(2);
		const before = step;
		running = name;
		error = '';
		return async ({ result, update }) => {
			// Not `update` on an answer, which would move the focus to the top of the page.
			if (result.type === 'failure' && result.data?.needsProofFor) {
				confirming = String(formData.get('address'));
			} else if (result.type === 'success' || result.type === 'failure') {
				const succeeded = result.type === 'success';
				await invalidateAll();
				if (succeeded) {
					typing = false;
					code = '';
					if (name === 'mailTest') tested.show();
					if (name === 'mailCode' && before === 'code') resent.show();
				} else error = String(result.data?.mailError ?? '');
			} else await update();
			running = '';
			if (result.type !== 'success' && result.type !== 'failure') return;
			if (step !== before || name === 'mailOn' || name === 'mailOff') await focusNext();
		};
	}}
>
	{#if on}
		<SwitchSetting
			id="alert-mail"
			label={m.alert_mail_title()}
			info={m.alert_push_info()}
			checked
			onchange={stop}
		/>
	{:else}
		<div class="flex min-h-14 items-center gap-1">
			<span class="text-sm font-medium text-zinc-900">{m.alert_mail_title()}</span>
			<InfoTip text={m.alert_push_info()} />
			<span class="flex-1"></span>
			{#if step === 'closed'}
				<Button
					type="submit"
					variant="secondary"
					size="field"
					class="shrink-0"
					data-setup
					loading={running === 'mailCode'}
					busyLabel={m.alert_push_testing()}
					aria-describedby={error ? 'alert-mail-said' : undefined}
				>
					{m.alert_device_on()}
				</Button>
			{/if}
		</div>
	{/if}

	{#if step === 'address'}
		<div class="space-y-4 pb-4">
			<div class="space-y-2">
				<label for="alert-mail-address" class="block text-sm text-zinc-700">
					{m.alert_mail_address()}
				</label>
				<input
					id="alert-mail-address"
					name="address"
					type="email"
					autocomplete="email"
					autocapitalize="off"
					spellcheck="false"
					maxlength="254"
					bind:value={address}
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={said ? 'alert-mail-said' : undefined}
					class="{inputBase} w-full"
				/>
			</div>
			{@render saidLine()}
			<div class="flex flex-wrap gap-2">
				<Button
					type="submit"
					size="field"
					loading={running === 'mailCode'}
					busyLabel={m.alert_push_testing()}
				>
					{m.alert_mail_get_code()}
				</Button>
				<Button variant="ghost" size="field" onclick={() => type(false)}>
					{m.common_cancel()}
				</Button>
			</div>
		</div>
	{:else if step === 'code'}
		<input type="hidden" name="address" value={mail.pending} />
		<div class="space-y-4 pb-1">
			<p class="text-sm break-words text-zinc-700">
				{m.alert_mail_sent({ address: mail.pending ?? '' })}
			</p>
			<div class="space-y-2">
				<label for="alert-mail-code" class="block text-sm text-zinc-700">
					{m.alert_mail_code()}
				</label>
				<input
					id="alert-mail-code"
					name="code"
					type="text"
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength="12"
					bind:value={code}
					aria-invalid={error ? 'true' : undefined}
					aria-describedby={error ? 'alert-mail-said' : undefined}
					class="{inputBase} w-full max-w-xs tabular-nums"
				/>
			</div>
			{@render saidLine()}
			<div class="flex flex-wrap gap-2">
				<Button
					type="submit"
					size="field"
					formaction="?/mailOn"
					loading={running === 'mailOn'}
					busyLabel={m.alert_device_asking()}
				>
					{m.common_confirm()}
				</Button>
				<Button type="submit" variant="ghost" size="field" formaction="?/mailCancel">
					{m.common_cancel()}
				</Button>
			</div>
			<div class="-mt-2 flex flex-wrap gap-x-6">
				<TapLink disabled={running !== ''} onclick={() => form?.requestSubmit(resend)}>
					<span aria-live="polite">
						{resent.on ? m.alert_mail_resent() : m.alert_mail_resend()}
					</span>
				</TapLink>
				<TapLink onclick={() => type(true)}>{m.alert_push_other()}</TapLink>
			</div>
		</div>
	{:else if on}
		<div class="space-y-3 pb-4">
			<p class="text-sm break-all text-zinc-700">{mail.address}</p>
			{@render saidLine()}
			{#if mail.state !== 'closed'}
				<div class="flex flex-wrap gap-2">
					<Button
						type="submit"
						variant="secondary"
						size="field"
						formaction="?/mailTest"
						loading={running === 'mailTest'}
						busyLabel={m.alert_push_testing()}
						done={tested.on}
						doneLabel={m.alert_push_tested()}
						aria-describedby={said ? 'alert-mail-said' : undefined}
					>
						{m.alert_push_test()}
					</Button>
					<Button variant="ghost" size="field" onclick={() => type(true)}>
						{m.alert_push_change()}
					</Button>
				</div>
			{/if}
		</div>
	{:else if said}
		<div class="pb-2">
			{@render saidLine()}
			<TapLink onclick={() => type(true)}>{m.alert_push_other()}</TapLink>
		</div>
	{/if}
	<!-- What the link and the switch submit. After the button Enter presses in a field. -->
	<button type="submit" hidden formaction="?/mailCode" bind:this={resend} tabindex="-1"></button>
	<button type="submit" hidden formaction="?/mailOff" bind:this={turnOff} tabindex="-1"></button>
</form>

{#if confirming}
	<AccessConfirmDialog
		open
		action="?/mailCode"
		errorKey="mailError"
		title={m.alert_push_confirm_title({ host: confirming })}
		confirmLabel={m.alert_mail_get_code()}
		full={{ asksCode }}
		fields={{ address: confirming }}
		onSaved={async () => {
			accepted = true;
			await invalidateAll();
		}}
		onClose={closeConfirm}
	/>
{/if}

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import type { PushStatus } from '$lib/server/alerts/push';
	import { cardBase, inputBase } from '$lib/styles';
	import AlertBanner from './AlertBanner.svelte';
	import Button from './Button.svelte';
	import CopyButton from './ui/CopyButton.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import SwitchSetting from './ui/SwitchSetting.svelte';

	/**
	 * Alerts sent to a phone (#1458). The switch alone sends nothing: it shows a topic to follow, and
	 * the test is what turns sending on. The address in use is never shown again, only its service.
	 */
	let { push }: { push: PushStatus } = $props();

	const SERVICE = { ntfy: 'ntfy', gotify: 'Gotify', apprise: 'Apprise' };

	/** The address form is open: to start, or to replace the address in use. */
	let editing = $state(false);
	/** An address of the member's own rather than the proposed topic. */
	let typing = $state(false);
	let address = $state('');
	let details = $state(untrack(() => push.on && push.details));
	let error = $state('');
	let busy = $state(false);
	const tested = createFlash();

	const problem = $derived.by(() => {
		if (!push.on || push.state === 'working') return '';
		if (!push.service) return m.alert_push_not_allowed();
		return push.state === 'stopped' ? m.alert_push_stopped() : m.alert_push_failing();
	});
	const proposed = $derived(push.proposed ? new URL(push.proposed) : null);
	const ownAddress = $derived(typing || !proposed);

	let form = $state<HTMLFormElement>();
	let turnOff = $state<HTMLButtonElement>();
	let saveDetails = $state<HTMLButtonElement>();
	let field = $state<HTMLInputElement>();

	function open(): void {
		editing = true;
		typing = false;
		address = '';
		error = '';
	}

	function toggle(on: boolean): void {
		if (on) return open();
		editing = false;
		error = '';
		if (push.on) form?.requestSubmit(turnOff);
	}

	/** The button pressed is gone with the block it was in, so the focus goes to the next one's. */
	async function focusTest(): Promise<void> {
		await tick();
		form?.querySelector<HTMLButtonElement>('button[formaction]:not([hidden])')?.focus();
	}

	async function typeAddress(): Promise<void> {
		typing = true;
		error = '';
		await tick();
		field?.focus();
	}

	async function toggleDetails(on: boolean): Promise<void> {
		details = on;
		await tick();
		form?.requestSubmit(saveDetails);
	}
</script>

{#snippet testButton(formaction: string, variant: 'primary' | 'secondary')}
	<Button
		type="submit"
		{variant}
		size="field"
		{formaction}
		loading={busy}
		busyLabel={m.alert_push_testing()}
		done={tested.on}
		doneLabel={m.alert_push_tested()}
	>
		{m.alert_push_test()}
	</Button>
{/snippet}

<form
	method="POST"
	action="?/pushOn"
	class="{cardBase} divide-y divide-zinc-100 px-5 py-1"
	bind:this={form}
	use:enhance={({ action }) => {
		const isTest = /pushOn|pushTest/.test(action.search);
		busy = isTest;
		error = '';
		return async ({ result, update }) => {
			busy = false;
			// Not `update`, which would move the focus to the top of the page.
			if (result.type === 'success') {
				if (isTest) {
					editing = false;
					tested.show();
				}
				await invalidateAll();
				if (action.search === '?/pushOn') await focusTest();
			} else if (result.type === 'failure') error = String(result.data?.pushError ?? '');
			else await update();
		};
	}}
>
	<div>
		<SwitchSetting
			id="alert-push"
			label={m.alert_push_title()}
			info={m.alert_push_info()}
			checked={push.on || editing}
			onchange={toggle}
		/>
		{#if editing}
			<div class="space-y-4 pb-4">
				{#if ownAddress}
					<div>
						<div class="flex items-center gap-1">
							<label for="alert-push-address" class="text-sm text-zinc-700">
								{m.alert_push_address()}
							</label>
							<InfoTip text={m.alert_push_address_info()} />
						</div>
						<input
							id="alert-push-address"
							name="address"
							type="text"
							inputmode="url"
							autocomplete="off"
							autocapitalize="off"
							spellcheck="false"
							maxlength="2000"
							bind:this={field}
							bind:value={address}
							aria-invalid={error ? 'true' : undefined}
							aria-describedby={error ? 'alert-push-error' : undefined}
							class="{inputBase} w-full"
						/>
					</div>
				{:else if proposed}
					<div>
						<div class="flex items-center gap-1">
							<span class="text-sm text-zinc-700">{m.alert_push_topic()}</span>
							<InfoTip
								text={proposed.host === 'ntfy.sh'
									? m.alert_push_topic_info()
									: m.alert_push_topic_info_server({ server: proposed.origin })}
							/>
						</div>
						<div class="flex items-center gap-1">
							<code class="min-w-0 font-mono text-sm break-all text-zinc-900">
								{proposed.pathname.slice(1)}
							</code>
							<CopyButton value={proposed.pathname.slice(1)} iconOnly />
						</div>
						<input type="hidden" name="address" value={proposed.href} />
					</div>
				{/if}
				{#if error}
					<p id="alert-push-error" role="alert" class="text-sm text-rose-700">{error}</p>
				{/if}
				<div class="flex flex-wrap gap-2">
					{@render testButton('?/pushOn', 'primary')}
					{#if !ownAddress}
						<Button variant="ghost" size="field" onclick={typeAddress}>
							{m.alert_push_other()}
						</Button>
					{/if}
					{#if push.on}
						<Button
							variant="ghost"
							size="field"
							onclick={() => {
								editing = false;
								void focusTest();
							}}
						>
							{m.common_cancel()}
						</Button>
					{/if}
				</div>
			</div>
		{:else if push.on}
			<div class="space-y-3 pb-4">
				{#if push.service}
					<p class="text-sm break-all text-zinc-700">{SERVICE[push.service]} · {push.host}</p>
				{/if}
				{#if error || problem}
					<AlertBanner variant={error ? 'error' : 'warning'} size="sm">
						{error || problem}
					</AlertBanner>
				{/if}
				<div class="flex flex-wrap gap-2">
					{#if push.service}{@render testButton('?/pushTest', 'secondary')}{/if}
					<Button
						variant="ghost"
						size="field"
						onclick={() => {
							open();
							void focusTest();
						}}
					>
						{m.alert_push_change()}
					</Button>
				</div>
			</div>
		{/if}
	</div>
	{#if push.on && !editing}
		<SwitchSetting
			id="alert-push-details"
			label={m.alert_push_details()}
			info={m.alert_push_details_info()}
			checked={details}
			onchange={toggleDetails}
		/>
	{/if}
	{#if details}<input type="hidden" name="details" value="on" />{/if}
	<!-- What the two switches submit. After the test, which is what Enter in the field presses. -->
	<button type="submit" hidden formaction="?/pushOff" bind:this={turnOff} tabindex="-1"></button>
	<button type="submit" hidden formaction="?/pushDetails" bind:this={saveDetails} tabindex="-1"
	></button>
</form>

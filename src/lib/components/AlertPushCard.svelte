<script lang="ts">
	import { tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { serviceNames } from '$lib/domain/alertText';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import type { PushStatus } from '$lib/server/alerts/push';
	import { cardBase, inputBase } from '$lib/styles';
	import Button from './Button.svelte';
	import CopyButton from './ui/CopyButton.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import SwitchSetting from './ui/SwitchSetting.svelte';
	import TapLink from './ui/TapLink.svelte';

	/**
	 * Alerts sent to a phone (#1458). The test is what turns sending on, so there is a switch only
	 * once one went through. The address in use is never shown again, except the proposed topic right
	 * after its test: the service accepts a message for a topic nobody follows, so « sent » does not
	 * say that the phone rang.
	 */
	let { push }: { push: PushStatus } = $props();

	const EXAMPLE = {
		ntfy: m.alert_push_address_ntfy,
		gotify: m.alert_push_address_gotify,
		apprise: m.alert_push_address_apprise
	};
	const offered = $derived(
		push.services.length === 0 && push.on && push.service ? [push.service] : push.services
	);
	const info = $derived(
		[
			...(offered.length > 0 ? [m.alert_push_through({ services: serviceNames(offered) })] : []),
			m.alert_push_info()
		].join(' ')
	);

	/** What is open: the proposed topic to follow, an address to type, or the topic just tested. */
	let step = $state<'closed' | 'topic' | 'address' | 'check'>('closed');
	let address = $state('');
	/** What the server holds, or what was just pressed until it answers. */
	let details = $derived(push.on && push.details);
	let error = $state('');
	let busy = $state(false);
	/** One answer at a time: two out of order would leave the older choice, or turn back on. */
	let pending = false;
	const tested = createFlash();

	const problem = $derived.by(() => {
		if (!push.on || push.state === 'working') return '';
		if (push.state === 'closed' && push.service)
			return m.alert_push_closed({ service: serviceNames([push.service]) });
		if (!push.service) return m.alert_push_unusable();
		return push.state === 'stopped' ? m.alert_push_stopped() : m.alert_push_failing();
	});
	/** Held through the test, after which another one is proposed. */
	let topic = $state.raw<URL | null>(null);

	let form = $state<HTMLFormElement>();
	let turnOff = $state<HTMLButtonElement>();
	let saveDetails = $state<HTMLButtonElement>();
	let field = $state<HTMLInputElement>();

	/** The control pressed is gone with the block it was in, so the focus goes to the next one. */
	async function show(next: typeof step): Promise<void> {
		step = next;
		error = '';
		await tick();
		if (next === 'address') field?.focus();
		else
			form
				?.querySelector<HTMLButtonElement>('button[formaction]:not([hidden]), button[data-setup]')
				?.focus();
	}

	function open(): void {
		if (pending) return;
		topic = push.proposed ? new URL(push.proposed) : null;
		address = '';
		void show(topic ? 'topic' : 'address');
	}

	const other = () => !pending && show('address');
	const cancel = () => !pending && show(step === 'address' && topic ? 'topic' : 'closed');

	function stop(): void {
		if (pending) return;
		step = 'closed';
		form?.requestSubmit(turnOff);
	}

	async function toggleDetails(on: boolean): Promise<void> {
		if (pending) return;
		pending = true;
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
		aria-describedby={error && step !== 'address' ? 'alert-push-error' : undefined}
		loading={busy}
		busyLabel={m.alert_push_testing()}
		done={tested.on}
		doneLabel={m.alert_push_tested()}
	>
		{m.alert_push_test()}
	</Button>
{/snippet}

{#snippet errorLine(text: string)}
	{#if text}
		<p id="alert-push-error" role={error ? 'alert' : 'status'} class="text-sm text-rose-700">
			{text}
		</p>
	{/if}
{/snippet}

{#snippet number(value: number)}
	<span aria-hidden="true" class="w-3 shrink-0 text-zinc-500 tabular-nums">{value}</span>
{/snippet}

<form
	method="POST"
	action="?/pushOn"
	class="{cardBase} divide-y divide-zinc-100 px-5 py-1"
	bind:this={form}
	use:enhance={({ action }) => {
		const isTest = /pushOn|pushTest/.test(action.search);
		busy = isTest;
		pending = true;
		error = '';
		return async ({ result, update }) => {
			busy = false;
			pending = false;
			// Not `update`, which would move the focus to the top of the page.
			if (result.type === 'success') {
				if (isTest) tested.show();
				await invalidateAll();
				if (action.search === '?/pushOn') await show(step === 'topic' ? 'check' : 'closed');
			} else if (result.type === 'failure') {
				await invalidateAll();
				error = String(result.data?.pushError ?? '');
			} else await update();
		};
	}}
>
	<div>
		{#if push.on}
			<SwitchSetting id="alert-push" label={m.alert_push_title()} {info} checked onchange={stop} />
		{:else}
			<div class="flex min-h-14 items-center gap-1">
				<span class="text-sm font-medium text-zinc-900">{m.alert_push_title()}</span>
				<InfoTip text={info} />
				<span class="flex-1"></span>
				{#if step === 'closed'}
					<Button variant="secondary" size="field" data-setup onclick={open}>
						{m.alert_push_setup()}
					</Button>
				{/if}
			</div>
		{/if}
		{#if step === 'address'}
			<div class="space-y-4 pb-4">
				<div>
					<div class="flex items-center gap-1">
						<label for="alert-push-address" class="text-sm text-zinc-700">
							{m.alert_push_address()}
						</label>
						<InfoTip text={push.services.map((service) => EXAMPLE[service]()).join(' ')} />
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
						placeholder={m.alert_push_address_example()}
						bind:this={field}
						bind:value={address}
						aria-invalid={error ? 'true' : undefined}
						aria-describedby={error ? 'alert-push-error' : undefined}
						class="{inputBase} w-full"
					/>
				</div>
				{@render errorLine(error)}
				<div class="flex flex-wrap gap-2">
					{@render testButton('?/pushOn', 'primary')}
					<Button variant="ghost" size="field" onclick={cancel}>{m.common_cancel()}</Button>
				</div>
			</div>
		{:else if step !== 'closed' && topic}
			<ol class="space-y-4 pt-1 pb-4 text-sm text-zinc-700">
				<li class="flex gap-3">
					{@render number(1)}{m.alert_push_step_install()}
				</li>
				<li class="flex gap-3">
					{@render number(2)}
					<div class="min-w-0 flex-1">
						{topic.host === 'ntfy.sh'
							? m.alert_push_step_topic()
							: m.alert_push_step_topic_server({ server: topic.origin })}
						<div class="flex items-center gap-1">
							<code class="min-w-0 font-mono text-sm break-all text-zinc-900">
								{topic.pathname.slice(1)}
							</code>
							<CopyButton value={topic.pathname.slice(1)} iconOnly />
						</div>
						{#if step === 'topic'}
							<TapLink onclick={other}>{m.alert_push_other()}</TapLink>
						{/if}
					</div>
				</li>
				<li class="flex gap-3">
					<span class="flex h-11 items-center">{@render number(3)}</span>
					<div class="min-w-0 flex-1 space-y-3">
						<div class="flex flex-wrap gap-2">
							{#if step === 'topic'}
								<input type="hidden" name="address" value={topic.href} />
								{@render testButton('?/pushOn', 'primary')}
								<Button variant="ghost" size="field" onclick={cancel}>{m.common_cancel()}</Button>
							{:else}
								{@render testButton('?/pushTest', 'secondary')}
								<Button variant="ghost" size="field" onclick={() => show('closed')}>
									{m.alert_push_done()}
								</Button>
							{/if}
						</div>
						{@render errorLine(error)}
						{#if step === 'check' && !error}<p>{m.alert_push_check()}</p>{/if}
					</div>
				</li>
			</ol>
		{:else if push.on}
			<div class="space-y-3 pb-4">
				{#if push.service}
					<p class="text-sm break-all text-zinc-700">
						{serviceNames([push.service])} · {push.host}
					</p>
				{/if}
				{@render errorLine(error || problem)}
				<div class="flex flex-wrap gap-2">
					{#if push.service && push.state !== 'closed'}
						{@render testButton('?/pushTest', 'secondary')}
					{/if}
					{#if push.services.length > 0}
						<Button variant="ghost" size="field" data-setup onclick={open}>
							{m.alert_push_change()}
						</Button>
					{/if}
				</div>
			</div>
		{/if}
		{#if details}<input type="hidden" name="details" value="on" />{/if}
		<!-- What the two switches submit. After the test, which is what Enter in the field presses. -->
		<button type="submit" hidden formaction="?/pushOff" bind:this={turnOff} tabindex="-1"></button>
		<button type="submit" hidden formaction="?/pushDetails" bind:this={saveDetails} tabindex="-1"
		></button>
	</div>
	{#if push.on && step === 'closed'}
		<SwitchSetting
			id="alert-push-details"
			label={m.alert_push_details()}
			info={m.alert_push_details_info()}
			checked={details}
			onchange={toggleDetails}
		/>
	{/if}
</form>

<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { isSubscribed, pushSupport, subscribe, unsubscribe } from '$lib/browserPush';
	import type { PushSupport } from '$lib/browserPush';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { deviceKind } from '$lib/domain/sessionDevice';
	import { enhance } from '$lib/forms/enhance';
	import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { BrowserStatus } from '$lib/server/alerts/push';
	import Button from './Button.svelte';
	import Icon from './ui/Icon.svelte';
	import IconButton from './ui/IconButton.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import SwitchSetting from './ui/SwitchSetting.svelte';

	/**
	 * Alerts as notifications of the browser (#1734): one button for this one, and the others the
	 * member turned on, each removable. This browser is on only when the server and the browser both
	 * say so: a permission withdrawn in its settings reaches no server.
	 */
	let { browser, isSecondary = false }: { browser: BrowserStatus; isSecondary?: boolean } =
		$props();

	const here = $derived(browser.devices.find(({ isCurrent }) => isCurrent));
	const others = $derived(browser.devices.filter(({ isCurrent }) => !isCurrent));

	/** What this browser says, unknown until the page runs. */
	let support = $state<PushSupport>();
	let subscribed = $state<boolean>();
	const on = $derived(Boolean(here) && subscribed !== false);
	const failing = $derived(on && here?.failing ? m.alert_push_failing() : '');

	const REASON = {
		insecure: m.alert_device_insecure,
		install: m.alert_device_install,
		blocked: m.alert_device_blocked,
		unsupported: m.alert_device_unsupported
	};
	const reason = $derived(support && support !== 'ready' ? REASON[support]() : '');

	let error = $state('');
	/** What the last press did, when it worked. */
	let done = $state<'sent' | 'removed' | ''>('');
	/** The member's own answer can take minutes, and what is on can still be removed meanwhile. */
	let asking = $state(false);
	let posting = $state(false);
	const busy = $derived(asking || posting);
	let subscription = $state('');
	let removed = $state('');

	let form = $state<HTMLFormElement>();
	let turnOn = $state<HTMLButtonElement>();
	let turnOff = $state<HTMLButtonElement>();

	async function look(): Promise<void> {
		if (busy) return;
		support = pushSupport();
		subscribed = await isSubscribed();
	}
	onMount(() => void look());

	async function start(): Promise<void> {
		if (busy) return;
		asking = true;
		error = '';
		done = '';
		try {
			const given = await subscribe(browser.key);
			if (given) {
				subscription = given;
				posting = true;
				await tick();
				form?.requestSubmit(turnOn);
				return;
			}
			// Refused for good, the reason takes the button's place.
			if (pushSupport() === 'ready') error = m.alert_device_dismissed();
		} catch {
			error = m.alert_device_error_browser();
		} finally {
			asking = false;
		}
		await look();
	}

	async function remove(id: string): Promise<void> {
		if (posting) return;
		posting = true;
		error = '';
		done = '';
		// The server's row is what stops the messages, so a browser that fails here changes nothing.
		if (id === here?.id) await unsubscribe().catch(() => {});
		removed = id;
		await tick();
		form?.requestSubmit(turnOff);
	}

	async function settle(isOn: boolean, succeeded: boolean): Promise<void> {
		const wasHere = !isOn && removed === here?.id;
		await invalidateAll();
		posting = false;
		await look();
		if (!isOn) done = succeeded && !wasHere ? 'removed' : '';
		else done = succeeded && on ? 'sent' : '';
		await tick();
		// The control pressed is gone with its row, so the focus goes to the first one left.
		form?.querySelector<HTMLElement>('#alert-device, [data-turn-on]')?.focus();
	}
</script>

<!-- Back from the browser's settings, what they allow now is what is shown. -->
<svelte:window onfocus={() => void look()} />

<form
	method="POST"
	action="?/deviceOn"
	bind:this={form}
	use:enhance={({ action }) => {
		const isOn = action.search === '?/deviceOn';
		return async ({ result, update }) => {
			if (result.type === 'failure' && isOn) {
				error = String(result.data?.deviceError ?? '');
				// Kept, it would stay a subscription nobody writes to.
				await unsubscribe().catch(() => {});
			} else if (result.type !== 'success' && result.type !== 'failure') await update();
			// Not `update` on an answer, which would move the focus to the top of the page.
			await settle(isOn, result.type === 'success');
		};
	}}
>
	{#if on}
		<SwitchSetting
			id="alert-device"
			label={m.alert_device_title()}
			info={m.alert_device_info()}
			checked
			onchange={() => here && void remove(here.id)}
		/>
	{:else}
		<div class="flex min-h-14 items-center gap-1">
			<span class="text-sm font-medium text-zinc-900">{m.alert_device_title()}</span>
			<InfoTip text={m.alert_device_info()} />
			<span class="flex-1"></span>
			{#if !reason}
				<Button
					variant={isSecondary ? 'secondary' : 'primary'}
					size="field"
					data-turn-on
					loading={busy}
					busyLabel={m.alert_device_asking()}
					aria-describedby={error ? 'alert-device-said' : undefined}
					onclick={start}
				>
					{m.alert_device_on()}
				</Button>
			{/if}
		</div>
	{/if}
	{#if error || reason || done === 'sent' || failing}
		<p
			id="alert-device-said"
			role={error ? 'alert' : 'status'}
			class="pb-4 text-sm {error || (failing && !done) ? 'text-rose-700' : 'text-zinc-700'}"
		>
			{error || reason || (done === 'sent' ? m.alert_device_sent() : failing)}
		</p>
	{/if}

	{#if done === 'removed' && !error}
		<p role="status" class="pb-4 text-sm text-zinc-700">{m.alert_device_removed()}</p>
	{/if}
	{#if others.length > 0}
		<h3 id="alert-devices-others" class="pt-2 text-xs text-zinc-500">
			{m.alert_device_others()}
		</h3>
		<ul class="pb-2" aria-labelledby="alert-devices-others">
			{#each others as device (device.id)}
				{@const name = sessionDeviceLabel(device)}
				<li class="flex min-h-14 items-center gap-3">
					<Icon name={deviceKind(device.os)} class="h-5 w-5 shrink-0 text-zinc-500" />
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm text-zinc-900">{name}</p>
						<p class="text-xs {device.failing ? 'text-rose-700' : 'text-zinc-500'}">
							{device.failing
								? m.alert_push_failing()
								: m.alert_device_since({
										date: formatShortDate(device.createdAt.toISOString().slice(0, 10), getLocale())
									})}
						</p>
					</div>
					<IconButton
						tone="danger"
						label={m.alert_device_remove({ device: name })}
						onclick={() => void remove(device.id)}
					>
						<Icon name="delete" />
					</IconButton>
				</li>
			{/each}
		</ul>
	{/if}

	<input type="hidden" name="subscription" value={subscription} />
	<input type="hidden" name="device" value={removed} />
	<button type="submit" hidden bind:this={turnOn} tabindex="-1"></button>
	<button type="submit" hidden formaction="?/deviceOff" bind:this={turnOff} tabindex="-1"></button>
</form>

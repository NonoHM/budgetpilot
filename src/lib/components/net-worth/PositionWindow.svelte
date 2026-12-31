<script lang="ts">
	import type { Snippet } from 'svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { submitting } from './positionForm.svelte';
	import type { Denomination } from '$lib/domain/money';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/** A window that changes what an account holds (#1460): it ends on what the account is then worth. */
	let {
		action,
		title,
		seen,
		worthCents,
		valueCents,
		waiting = false,
		step = false,
		denomination,
		onClose,
		children
	}: {
		action: '?/savePosition' | '?/updatePrices';
		title: string;
		/** The state it was opened on, so a change made since is not written over. */
		seen: string;
		/** Null while a field cannot be read. */
		worthCents: number | null;
		/** What the one position in it is worth, above the account. */
		valueCents?: number | null;
		/** What it is worth is being looked for: nothing to save yet. */
		waiting?: boolean;
		/** One thing asked on the way, with its own way back: no total and nothing to save. */
		step?: boolean;
		denomination: Denomination;
		onClose: () => void;
		children: Snippet;
	} = $props();

	const send = submitting(() => onClose());
</script>

{#snippet total(label: string, cents: number | null, weight = '')}
	<div class="flex items-baseline justify-between gap-4">
		<span class="text-zinc-500">{label}</span>
		<output class="tabular-nums {weight}">
			{cents === null ? '–' : formatCents(cents, getLocale(), denomination)}
		</output>
	</div>
{/snippet}

<Modal open {title} variant="compact" startInField busy={send.busy} {onClose}>
	<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
		{title}
	</p>
	<form method="POST" {action} class="space-y-4" use:enhance={send.submit}>
		<input type="hidden" name="seen" value={seen} />
		<input type="hidden" name="worth" value={worthCents ?? ''} />
		{@render children()}
		{#if !step}
			<div class="space-y-2 border-t border-zinc-100 pt-3 text-sm">
				{#if valueCents !== undefined}{@render total(m.positions_value(), valueCents)}{/if}
				{@render total(m.positions_account_value(), worthCents, 'font-semibold')}
			</div>
		{/if}
		{#if send.error && !step}
			<AlertBanner variant="error">{send.error}</AlertBanner>
		{/if}
		{#if !step}
			<div
				class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
			>
				<TapLink class="flex-1 justify-center lg:flex-none" onclick={onClose} disabled={send.busy}>
					{m.common_cancel()}
				</TapLink>
				<Button type="submit" class="flex-1 lg:flex-none" loading={send.busy} disabled={waiting}>
					{m.common_save()}
				</Button>
			</div>
		{/if}
	</form>
</Modal>

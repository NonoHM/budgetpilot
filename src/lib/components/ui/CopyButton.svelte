<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Button from '../Button.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';

	// The one way to copy: the glyph becomes a check once the clipboard has the value, never before.
	let {
		value,
		label = m.common_copy(),
		iconOnly = false,
		variant = 'secondary',
		size = 'sm',
		class: extraClass = ''
	}: {
		value: string;
		label?: string;
		iconOnly?: boolean;
		variant?: 'secondary' | 'ghost';
		size?: 'sm' | 'field';
		class?: string;
	} = $props();

	const copied = createFlash();

	async function copy() {
		// No clipboard outside a secure context, and the browser may refuse: then nothing is claimed.
		try {
			await navigator.clipboard.writeText(value);
			copied.show();
		} catch {
			copied.clear();
		}
	}
</script>

{#if iconOnly}
	<IconButton {label} onclick={copy} class={extraClass}>
		{#if copied.on}
			<Icon name="check" draw class="h-5 w-5 text-emerald-600" />
		{:else}
			<Icon name="copy" class="h-5 w-5" />
		{/if}
	</IconButton>
	<span class="sr-only" aria-live="polite">{copied.on ? m.common_copied() : ''}</span>
{:else}
	<Button
		{variant}
		{size}
		class={extraClass}
		onclick={copy}
		done={copied.on}
		doneLabel={m.common_copied()}
	>
		<Icon name="copy" />
		{label}
	</Button>
{/if}

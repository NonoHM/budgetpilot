<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Button from '../Button.svelte';
	import { copyText } from '$lib/copyText';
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
		class: extraClass = '',
		...rest
	}: {
		value: string;
		label?: string;
		iconOnly?: boolean;
		variant?: 'secondary' | 'ghost';
		size?: 'sm' | 'field';
		class?: string;
		/** `aria-label`, or `data-autofocus` in a dialog. */
		[key: string]: unknown;
	} = $props();

	const copied = createFlash();
	let refused = $state(false);

	async function copy(event: MouseEvent) {
		refused = !(await copyText(value, event.currentTarget as HTMLElement));
		if (refused) copied.clear();
		else copied.show();
	}
</script>

{#if iconOnly}
	<IconButton {label} onclick={copy} class={extraClass} {...rest}>
		{#if copied.on}
			<Icon name="check" draw class="h-5 w-5 text-emerald-600" />
		{:else}
			<Icon name="copy" class="h-5 w-5" />
		{/if}
	</IconButton>
	<span class="sr-only" aria-live="polite">
		{copied.on ? m.common_copied() : ''}
	</span>
{:else}
	<Button
		{variant}
		{size}
		class={extraClass}
		onclick={copy}
		done={copied.on}
		doneLabel={m.common_copied()}
		{...rest}
	>
		<Icon name="copy" />
		{label}
	</Button>
{/if}
{#if refused}
	<span role="status" class="text-xs text-rose-700">{m.common_copy_refused()}</span>
{/if}

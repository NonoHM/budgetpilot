<script lang="ts">
	import type { Snippet } from 'svelte';
	import { parseHexColor } from '$lib/domain/appearance';
	import { m } from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';

	/**
	 * Any colour: the browser's own picker behind a round swatch, and with `code`, a field to type or
	 * paste one. `oninput` follows the hand, for a preview; `onchange` is the choice, once, to save.
	 */
	let {
		value,
		label,
		name,
		code = false,
		oninput,
		onchange,
		children,
		after
	}: {
		/** `#rrggbb`, lowercase. */
		value: string;
		label: string;
		/** The form field, when a form posts it. */
		name?: string;
		code?: boolean;
		oninput?: (color: string) => void;
		onchange: (color: string) => void;
		/** What the swatch draws; the colour itself by default. */
		children?: Snippet;
		/** What follows the code, such as its help. */
		after?: Snippet;
	} = $props();

	const errorId = $props.id();
	let typed = $derived(value);
	const invalid = $derived(parseHexColor(typed) === null);

	function commit() {
		const color = parseHexColor(typed);
		if (!color) return;
		typed = color;
		if (color !== value) onchange(color);
	}
</script>

{#snippet swatch()}
	<label
		class="relative flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-zinc-900"
	>
		<input
			type="color"
			{name}
			{value}
			aria-label={label}
			oninput={(event) => oninput?.(event.currentTarget.value.toLowerCase())}
			onchange={(event) => onchange(event.currentTarget.value.toLowerCase())}
			class="absolute inset-0 size-full cursor-pointer opacity-0"
		/>
		{#if children}{@render children()}{:else}
			<span class="size-7 rounded-full ring-1 ring-zinc-200" style:background-color={value}></span>
		{/if}
	</label>
{/snippet}

{#if code}
	<div class="flex items-center gap-1">
		{@render swatch()}
		<input
			type="text"
			bind:value={typed}
			aria-label={m.color_picker_code()}
			aria-invalid={invalid}
			aria-describedby={invalid ? errorId : undefined}
			maxlength="7"
			spellcheck="false"
			autocomplete="off"
			autocapitalize="off"
			class="{inputBase} w-28 tabular-nums"
			onchange={commit}
			onkeydown={(event) => {
				if (event.key !== 'Enter') return;
				// The form would post the colour it had before this one.
				event.preventDefault();
				commit();
			}}
		/>
		{@render after?.()}
	</div>
	<p id={errorId} class="text-sm text-negative" aria-live="polite">
		{#if invalid}<span class="mt-1 block">{m.color_picker_invalid()}</span>{/if}
	</p>
{:else}
	{@render swatch()}
{/if}

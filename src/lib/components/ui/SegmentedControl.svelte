<script lang="ts">
	import type { Snippet } from 'svelte';
	import { slidePill } from '$lib/motion';

	// Generic 2-(or-more)-option tab switch (e.g. curve/donut view toggle on
	// /net-worth). Single active option at a time, solid black on the active
	// tab — same "active state" convention used elsewhere (nav, primary
	// button). Keyboard: left/right arrows move focus+selection between tabs
	// (standard tablist pattern); plain Tab still moves focus in/out of the
	// group. No roving-tabindex edge cases beyond that are handled — the only
	// two current usages are a simple 2-option toggle, so anything more
	// elaborate would be premature.
	type Option = { value: string; label: string; ariaLabel?: string };

	let {
		options,
		value = $bindable(),
		onValueChange,
		icon,
		ariaLabel
	}: {
		options: Option[];
		value: string;
		onValueChange?: (value: string) => void;
		/** Icons in a compact track. Without it, the names themselves, at full width in a form. */
		icon?: Snippet<[Option]>;
		/** Names the group, when nothing before it does. */
		ariaLabel?: string;
	} = $props();

	/** The keyboard still needs a way in. */
	const noneChosen = $derived(!options.some((option) => option.value === value));

	function select(next: string): void {
		value = next;
		onValueChange?.(next);
	}

	function handleKeydown(event: KeyboardEvent, index: number): void {
		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
		event.preventDefault();
		const delta = event.key === 'ArrowRight' ? 1 : -1;
		const nextIndex = (index + delta + options.length) % options.length;
		const nextOption = options[nextIndex];
		select(nextOption.value);
		const currentButton = event.currentTarget as HTMLElement;
		const container = currentButton.closest('[role="tablist"]');
		const buttons = container?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
		buttons?.[nextIndex]?.focus();
	}
</script>

<div
	role="tablist"
	aria-label={ariaLabel}
	class="isolate flex shrink-0 items-center gap-0.5 border border-zinc-200 {icon
		? 'rounded-lg p-1'
		: 'rounded-xl p-0.5'}"
>
	{#each options as option, index (option.value)}
		<button
			type="button"
			role="tab"
			aria-selected={value === option.value}
			aria-label={option.ariaLabel ?? option.label}
			tabindex={value === option.value || (index === 0 && noneChosen) ? 0 : -1}
			onclick={() => select(option.value)}
			onkeydown={(event) => handleKeydown(event, index)}
			class="relative flex items-center justify-center {icon
				? 'h-7 w-7 rounded-md'
				: 'min-h-11 min-w-0 flex-1 rounded-[0.625rem] px-3 text-sm font-medium'} transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1 focus-visible:outline-none {value ===
			option.value
				? 'text-on-inverse duration-[250ms] ease-[cubic-bezier(0.77,0,0.175,1)]'
				: 'text-zinc-500 hover:bg-zinc-100'}"
		>
			{#if value === option.value}
				<span
					data-pill
					class="absolute inset-0 -z-10 {icon ? 'rounded-md' : 'rounded-[0.625rem]'} bg-inverse"
					{@attach slidePill}
				></span>
			{/if}
			{#if icon}{@render icon(option)}{:else}{option.label}{/if}
		</button>
	{/each}
</div>

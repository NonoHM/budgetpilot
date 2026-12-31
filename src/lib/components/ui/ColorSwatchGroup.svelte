<script lang="ts">
	/**
	 * One colour out of a fixed palette, saved with the rest of its form.
	 *
	 * Native radio buttons, so the arrows, the single Tab stop and « 3 of 9 » come from the browser.
	 * The caller passes a ready-made Tailwind class per option, because this project forbids building
	 * a class by concatenation (Tailwind's scanner never sees it, and the CSP forbids the inline-style
	 * fallback).
	 */
	let {
		name,
		options,
		selected = $bindable(),
		ariaLabelledby
	}: {
		/** Form field name the choice is sent under. */
		name: string;
		/** `class` is a complete Tailwind class string, never a fragment to be composed. */
		options: ReadonlyArray<{ value: string; label: string; class: string }>;
		selected: string;
		ariaLabelledby: string;
	} = $props();
</script>

<div class="flex flex-wrap gap-3" role="radiogroup" aria-labelledby={ariaLabelledby}>
	{#each options as option (option.value)}
		<!-- No dimming of the colours not chosen: two of them are locked (TAG_COLORS in
		     domain/colors.ts), so the choice shows as a ring. The input, unseen, is the 44 px target. -->
		<label
			class="relative h-8 w-8 shrink-0 rounded-full {option.class} ring-1 ring-zinc-200 ring-offset-1 has-checked:ring-2 has-checked:ring-zinc-900 has-checked:ring-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-6 has-focus-visible:outline-zinc-400"
		>
			<input
				type="radio"
				{name}
				value={option.value}
				bind:group={selected}
				aria-label={option.label}
				class="absolute -inset-1.5 h-11 w-11 cursor-pointer opacity-0"
			/>
		</label>
	{/each}
</div>

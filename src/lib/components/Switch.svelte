<script lang="ts">
	let {
		id,
		checked = false,
		onchange,
		ariaLabel,
		disabled = false
	}: {
		/** For a `<label for>` that makes the words beside the knob part of the target. */
		id?: string;
		checked?: boolean;
		onchange?: (checked: boolean) => void;
		ariaLabel: string;
		disabled?: boolean;
	} = $props();
</script>

<!-- Off is an outline and on is filled, so the two are told apart by more than a shade; the outline and
its knob keep 3:1 on the card (WCAG 2.2, 1.4.11). `before` stretches the target to 44 px. -->
<button
	type="button"
	{id}
	role="switch"
	aria-checked={checked}
	aria-label={ariaLabel}
	{disabled}
	onclick={() => onchange?.(!checked)}
	class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 transition-colors before:absolute before:-inset-x-0.5 before:-inset-y-3 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 {checked
		? 'border-zinc-900 bg-zinc-900 enabled:hover:border-zinc-800 enabled:hover:bg-zinc-800'
		: 'border-zinc-500 bg-white enabled:hover:bg-zinc-100'}"
>
	<span
		class="inline-block h-4 w-4 transform rounded-full transition {checked
			? 'translate-x-5.5 bg-white'
			: 'translate-x-0.5 scale-75 bg-zinc-500'}"
	></span>
</button>

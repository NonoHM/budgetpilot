<script lang="ts">
	import { Select } from 'bits-ui';
	import * as m from '$lib/paraglide/messages';
	import { popoverMotion, transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';

	/** `hint` shows in the list only, beside the label: what the option is, not its value. */
	type Option = { value: string; label: string; hint?: string };

	let {
		id,
		options,
		value = $bindable(),
		name,
		placeholder = m.common_select_placeholder(),
		ariaLabel,
		disabled = false,
		onValueChange,
		quiet = false,
		class: triggerClass = ''
	}: {
		/** The trigger's, for a `<label for>`. */
		id?: string;
		options: Option[];
		value?: string;
		name?: string;
		placeholder?: string;
		ariaLabel?: string;
		disabled?: boolean;
		onValueChange?: (value: string) => void;
		/** At the end of a row of a list: no border, as wide as its words, in the caller's ink. */
		quiet?: boolean;
		class?: string;
	} = $props();

	let open = $state(false);
	/** One Escape closes the list alone, not the dialog or the panel around it (as `TagPicker`). */
	function handleKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !open) return;
		event.preventDefault();
		event.stopPropagation();
		open = false;
	}

	/** Also the one valued `''`, such as « All types »: a choice, not a hint to make one. */
	const selected = $derived(options.find((o) => o.value === value));
	const selectedLabel = $derived(selected?.label ?? placeholder);
</script>

<Select.Root
	type="single"
	bind:open
	{name}
	{disabled}
	{value}
	onValueChange={(v) => {
		value = v;
		onValueChange?.(v);
	}}
>
	<Select.Trigger
		{id}
		onkeydown={handleKeydown}
		class="group inline-flex h-11 items-center justify-between gap-2 rounded-xl text-sm {quiet
			? 'px-2 focus:ring-inset'
			: 'w-full border border-zinc-200 bg-white px-3 text-zinc-900'} {transitionHover} focus:border-zinc-500 focus:ring-2 focus:ring-zinc-400 focus:outline-none enabled:hover:bg-zinc-50 enabled:active:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 {triggerClass}"
		aria-label={ariaLabel ?? placeholder}
	>
		<span
			class="min-w-0 {quiet
				? 'text-right leading-tight'
				: `truncate text-left ${selected ? 'text-zinc-900' : 'text-zinc-400'}`}"
		>
			{selectedLabel}
		</span>
		<Icon
			name="chevron-down"
			class="h-4 w-4 shrink-0 text-zinc-400 transition-[rotate] duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
		/>
	</Select.Trigger>

	<Select.Portal>
		<Select.Content
			class="z-50 origin-[var(--bits-select-content-transform-origin)] {popoverMotion} {quiet ||
			options.some((o) => o.hint)
				? 'min-w-[var(--bits-select-anchor-width)] whitespace-nowrap'
				: 'w-[var(--bits-select-anchor-width)]'} rounded-xl border border-zinc-200 bg-white shadow-sm"
			sideOffset={4}
			collisionPadding={8}
		>
			<Select.Viewport class="p-1">
				{#each options as option (option.value)}
					<Select.Item
						value={option.value}
						label={option.label}
						class="relative flex cursor-pointer items-center justify-between gap-2 rounded px-3 py-1.5 text-sm text-zinc-700 outline-none select-none data-[highlighted]:bg-zinc-100 data-[highlighted]:text-zinc-900 data-[selected]:font-medium data-[selected]:text-zinc-900"
					>
						{#snippet children({ selected })}
							<span class="min-w-0 wrap-anywhere">
								{option.label}{#if option.hint}<span class="font-normal text-zinc-500">
										, {option.hint}
									</span>{/if}
							</span>
							{#if selected}
								<Icon name="check" class="h-4 w-4 shrink-0 text-zinc-500" />
							{/if}
						{/snippet}
					</Select.Item>
				{/each}
			</Select.Viewport>
		</Select.Content>
	</Select.Portal>
</Select.Root>

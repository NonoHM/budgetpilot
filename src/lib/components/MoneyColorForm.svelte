<script lang="ts" generics="T extends string">
	import Button from '$lib/components/Button.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { m } from '$lib/paraglide/messages';
	import { choiceTile } from '$lib/styles';

	/** One colour of money in Settings > Appearance (#2052): posts on change, then repaints the page. */
	let {
		kind,
		legend,
		options,
		value,
		sample,
		describedby
	}: {
		/** The attribute on <html>, the field and the action that stores it. */
		kind: 'gain' | 'expense';
		legend: string;
		options: readonly { id: T; label: string }[];
		value: T;
		/** An amount as the app writes one. */
		sample: string;
		describedby: string;
	} = $props();

	const gain = $derived(kind === 'gain');
	let form = $state<HTMLFormElement | null>(null);
	let chosen = $derived(value);
</script>

<form
	method="POST"
	action={gain ? '?/setGainColor' : '?/setExpenseColor'}
	class="mt-4"
	bind:this={form}
	use:enhance={() => {
		const sent = chosen;
		return async ({ result, update }) => {
			if (result.type === 'success') document.documentElement.dataset[kind] = sent;
			else chosen = value;
			await update({ reset: false });
		};
	}}
>
	<fieldset aria-describedby={describedby}>
		<legend class="mb-1.5 text-sm font-medium text-zinc-600">{legend}</legend>
		<div class="grid grid-cols-3 gap-2 lg:max-w-md">
			{#each options as option (option.id)}
				<label
					data-gain={gain ? option.id : undefined}
					data-expense={gain ? undefined : option.id}
					class="{choiceTile} min-w-0 max-sm:h-auto max-sm:flex-col max-sm:gap-1 max-sm:py-2"
				>
					<input
						type="radio"
						name={kind}
						value={option.id}
						bind:group={chosen}
						class="sr-only"
						onchange={() => form?.requestSubmit()}
					/>
					<span
						class="inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-xs font-semibold tabular-nums {gain
							? 'bg-positive-soft text-positive'
							: 'bg-expense-soft text-expense'}"
						aria-hidden="true"
					>
						{sample}
					</span>
					<span class="truncate">{option.label}</span>
				</label>
			{/each}
		</div>
	</fieldset>
	<noscript>
		<Button variant="secondary" type="submit" size="sm" class="mt-3">{m.common_save()}</Button>
	</noscript>
</form>

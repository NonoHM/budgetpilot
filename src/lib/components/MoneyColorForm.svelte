<script lang="ts" generics="T extends string">
	import Button from '$lib/components/Button.svelte';
	import ColorPicker from '$lib/components/ui/ColorPicker.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { FIRST_CUSTOM, colorName, isHexColor, type HexColor } from '$lib/domain/appearance';
	import { enhance } from '$lib/forms/enhance';
	import { m } from '$lib/paraglide/messages';
	import { choiceTile } from '$lib/styles';
	import { tick } from 'svelte';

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
		value: T | HexColor;
		/** An amount as the app writes one. */
		sample: string;
		describedby: string;
	} = $props();

	const gain = $derived(kind === 'gain');
	let form = $state<HTMLFormElement | null>(null);
	let chosen = $derived(colorName(value));
	let custom = $derived<string>(isHexColor(value) ? value : FIRST_CUSTOM[kind]);
	const tiles = $derived([
		...options,
		{ id: 'custom' as const, label: m.settings_money_color_custom() }
	]);

	async function keep(color: string) {
		custom = color;
		// The picker posts its own value, which follows on the next draw.
		await tick();
		form?.requestSubmit();
	}
</script>

<form
	method="POST"
	action={gain ? '?/setGainColor' : '?/setExpenseColor'}
	class="mt-4"
	bind:this={form}
	use:enhance={() => {
		const sent = chosen;
		const color = custom;
		return async ({ result, update }) => {
			if (result.type === 'success') {
				document.documentElement.style.setProperty(`--${kind}`, color);
				document.documentElement.dataset[kind] = sent;
			} else {
				chosen = colorName(value);
				if (isHexColor(value)) custom = value;
			}
			await update({ reset: false });
		};
	}}
>
	<fieldset class="group/colors" aria-describedby={describedby}>
		<legend class="mb-1.5 text-sm font-medium text-zinc-600">{legend}</legend>
		<div class="grid gap-2 min-[22rem]:grid-cols-2 lg:max-w-md">
			{#each tiles as option (option.id)}
				<label
					data-gain={gain ? option.id : undefined}
					data-expense={gain ? undefined : option.id}
					style:--gain={option.id === 'custom' ? custom : undefined}
					style:--expense={option.id === 'custom' ? custom : undefined}
					class="{choiceTile} min-w-0"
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
		<!-- Shown by the ticked radio alone, so it is there without scripts too. -->
		<div class="mt-2 hidden group-has-[[value=custom]:checked]/colors:block">
			<ColorPicker
				code
				name="color"
				label={m.settings_money_color_pick({ what: legend })}
				value={custom}
				oninput={(color) => (custom = color)}
				onchange={keep}
			>
				{#snippet after()}<InfoTip text={m.settings_money_color_help()} />{/snippet}
			</ColorPicker>
		</div>
	</fieldset>
	<noscript>
		<Button variant="secondary" type="submit" size="sm" class="mt-3">{m.common_save()}</Button>
	</noscript>
</form>

<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import type { DateOrder } from '$lib/domain/dateReading';
	import { pressable } from '$lib/press';
	import { answerCard } from '$lib/styles';

	/**
	 * How a statement's dates read, asked as a STEP OF ITS OWN on `/import`, like the account
	 * (`AccountStep`) and the sign (`AmountSignStep`): a blocking question is a page whose heading is
	 * the question (owner, 2026-11-06). The designation screen keeps asking it in `ColumnPicker`,
	 * where it follows the choice of a column.
	 *
	 * The file's own dates under each order are the evidence a member can recognise. No default:
	 * nothing is marked, except the answer in force when the member came back to change it. One press
	 * answers; Back and Escape answer nothing.
	 */
	let {
		dates,
		current = null,
		onChoose,
		onBack
	}: {
		/** A cell as the file writes it, and that cell read each way: `''` when it is no date. */
		dates: readonly { raw: string; dayFirst: string; monthFirst: string }[];
		current?: DateOrder | null;
		onChoose: (order: DateOrder) => void;
		onBack: () => void;
	} = $props();

	const answers = $derived([
		{
			order: 'day-first' as const,
			title: m.import_datesheet_option_day_first(),
			lines: dates.map(({ raw, dayFirst }) => ({ raw, pretty: dayFirst }))
		},
		{
			order: 'month-first' as const,
			title: m.import_datesheet_option_month_first(),
			lines: dates.map(({ raw, monthFirst }) => ({ raw, pretty: monthFirst }))
		}
	]);

	let headingEl = $state<HTMLElement | null>(null);
	const reasonId = $props.id();

	onMount(() => {
		window.scrollTo(0, 0);
		headingEl?.focus();
	});
</script>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape') onBack();
	}}
/>

<div class="w-full text-zinc-900" data-testid="date-reading-step">
	<div class="mx-auto flex w-full max-w-[40rem] flex-col px-5 pt-2 pb-8">
		<div class="flex">
			<BackLink onclick={onBack} label={m.import_heading()} />
		</div>

		<h1
			bind:this={headingEl}
			tabindex="-1"
			aria-describedby={reasonId}
			class="mt-3 text-2xl font-bold outline-none lg:text-3xl"
		>
			{m.import_datesheet_title()}
		</h1>
		<p id={reasonId} class="mt-2 text-[15px] leading-[22px] text-zinc-600">
			{m.import_date_step_reason()}
		</p>

		<div class="mt-5 grid gap-3 sm:grid-cols-2">
			{#each answers as { order, title, lines } (order)}
				<button
					use:pressable
					type="button"
					class="{answerCard} {current === order ? 'ring-2 ring-zinc-900' : ''}"
					aria-current={current === order ? 'true' : undefined}
					onclick={() => onChoose(order)}
				>
					<span class="text-[17px] font-semibold">{title}</span>
					{#each lines as { raw, pretty }, index (index)}
						<span class="text-[15px] leading-[22px]" data-testid="date-reading-line">
							<span class="text-zinc-500 tabular-nums">{raw}</span>
							<span class="text-zinc-500">→</span>
							<span class={pretty === '' ? 'text-zinc-500 italic' : ''}>
								{pretty === '' ? m.import_datesheet_not_a_date() : pretty}
							</span>
						</span>
					{/each}
					{#if current === order}
						<span class="text-[12.5px] font-medium text-zinc-600">
							{m.import_designate_amount_sign_current()}
						</span>
					{/if}
				</button>
			{/each}
		</div>
	</div>
</div>

<script lang="ts">
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';

	// #1787: expenses of the months read that no proposal can hold, for want of a category. Shown in
	// the proposal, and on the empty page when they are the reason there is none.
	let {
		count,
		months
	}: {
		count: number;
		/** The full months read, newest first. */
		months: string[];
	} = $props();

	// The pile of those months, where each row can be given its category.
	const classifyHref = $derived.by(() => {
		if (count === 0 || months.length === 0) return undefined;
		const [year, month] = months[0].split('-').map(Number);
		const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
		return resolve(
			`/transactions?type=classify&from=${months.at(-1)}-01&to=${lastDay}` as `/transactions?${string}`
		);
	});
</script>

{#if classifyHref}
	<p class="text-sm text-zinc-500" data-testid="prefill-uncategorized">
		{count === 1
			? m.budgets_prefill_uncategorized_one()
			: m.budgets_prefill_uncategorized_many({ count })}
		<a href={classifyHref} class="underline underline-offset-2 hover:text-zinc-900">
			{m.transactions_classify_cta()}
		</a>
	</p>
{/if}

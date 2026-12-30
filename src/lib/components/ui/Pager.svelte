<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import * as m from '$lib/paraglide/messages';
	import Icon from './Icon.svelte';

	/**
	 * The one pager. Chevrons, as every comparable pager draws them; the word stays as each control's
	 * accessible name (owner 2026-12-05). It draws no container: the caller places its three parts.
	 */
	let {
		paging,
		hrefOf
	}: {
		/** What `pageOf` answers. `more`: the list goes on past the last page counted. */
		paging: {
			page: number;
			totalPages: number;
			hasPrevious: boolean;
			hasNext: boolean;
			more?: boolean;
		};
		hrefOf: (page: number) => string;
	} = $props();

	const { page, totalPages, hasPrevious, hasNext, more } = $derived(paging);
</script>

<Button variant="ghost" size="sm" class="h-11 w-11" href={hrefOf(page - 1)} disabled={!hasPrevious}>
	<Icon name="chevron-left" class="h-5 w-5" />
	<span class="sr-only">{m.transactions_previous()}</span>
</Button>
<span class="text-sm text-zinc-500 tabular-nums">
	{(more ? m.common_page_of_more : m.common_page_of)({ page, pages: totalPages })}
</span>
<Button variant="ghost" size="sm" class="h-11 w-11" href={hrefOf(page + 1)} disabled={!hasNext}>
	<Icon name="chevron-right" class="h-5 w-5" />
	<span class="sr-only">{m.transactions_next()}</span>
</Button>

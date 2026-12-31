<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Button from '$lib/components/Button.svelte';
	import { WORTH_SEARCHING, type Paging } from '$lib/domain/paging';
	import { listParams } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import Pager from './Pager.svelte';
	import SearchBar from './SearchBar.svelte';
	import Select from './Select.svelte';

	/**
	 * What goes around a list that may be very long: find, narrow, count, turn the page. All of it is
	 * in the address (`q`, `page`, and one name for each filter), so a page can be reloaded, linked to
	 * and left with « back », and the server reads one page of rows at a time (`pageOf`).
	 *
	 * The rows are the caller's: a table from `lg`, cards below. Search and filters are optional: a
	 * short list shows neither.
	 */
	interface Filter {
		/** Its name in the address. */
		name: string;
		label: string;
		/** The first one, valued `''`, stands for no filter: « All types ». */
		options: { value: string; label: string }[];
	}
	let {
		paging,
		count,
		search,
		filters = [],
		actions,
		children
	}: {
		paging: Paging;
		/** How many rows, in words. */
		count: string;
		/** What the search looks at, for the field's words. Drawn once the list is worth searching. */
		search?: string;
		filters?: Filter[];
		/** What acts on all that was found, beside the count. */
		actions?: Snippet;
		children: Snippet;
	} = $props();

	/** Long enough to type a word, short enough to need no button. */
	const TYPING_MS = 300;

	const chosen = (name: string) => page.url.searchParams.get(name) ?? '';
	/** Any of them, also one whose control is no longer drawn: the way out is always there. */
	const asked = $derived([...listParams(page.url).keys()].filter((name) => name !== 'page'));
	const narrowed = $derived(asked.length > 0);
	const filtered = $derived(asked.some((name) => name !== 'q'));

	/** Once there, it stays: clearing the field must not take it away. */
	const field = { shown: false };
	const searchable = $derived(
		search !== undefined && (field.shown ||= paging.total > WORTH_SEARCHING || narrowed)
	);

	/** This address with some of it changed. Anything but another page starts again at the first. */
	function hrefWith(changes: Record<string, string>): string {
		const params = listParams(page.url);
		params.delete('page');
		for (const [name, value] of Object.entries(changes)) {
			if (value) params.set(name, value);
			else params.delete(name);
		}
		return `${page.url.pathname}?${params}`;
	}
	const hrefOf = (to: number) => hrefWith({ page: String(to) });

	function narrow(changes: Record<string, string>): void {
		// The address is this page's own.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(hrefWith(changes), { reset: false, replace: true });
	}

	let words = $state(chosen('q'));
	/** What the address last had from here. Its own arrival never touches the field, still typed in. */
	let sent = chosen('q');
	$effect(() => {
		const asked = chosen('q');
		if (asked === sent) return;
		sent = asked;
		words = asked;
	});
	$effect(() => {
		const typed = words.trim();
		if (typed === chosen('q')) return;
		const waiting = setTimeout(() => {
			sent = typed;
			narrow({ q: typed });
		}, TYPING_MS);
		return () => clearTimeout(waiting);
	});
</script>

{#snippet pager()}
	{#if paging.hasPrevious || paging.hasNext}
		<nav
			aria-label={m.common_pages_aria()}
			class="flex items-center justify-between gap-2 lg:justify-end"
		>
			<Pager {paging} {hrefOf} />
		</nav>
	{/if}
{/snippet}

<div class="space-y-3">
	{#if searchable || filters.length > 0}
		<div class="flex flex-col gap-2 lg:flex-row">
			{#if searchable}
				<!-- Without JavaScript, Enter sends it. -->
				<form method="GET" role="search" class="lg:flex-1" data-sveltekit-keepfocus>
					{#each filters as { name } (name)}
						{#if chosen(name)}<input type="hidden" {name} value={chosen(name)} />{/if}
					{/each}
					<SearchBar
						name="q"
						bind:value={words}
						placeholder={search}
						ariaLabel={search}
						clearLabel={m.common_search_clear_aria()}
						wrapperClass="w-full"
					/>
				</form>
			{/if}
			{#if filters.length > 0}
				<div class="flex gap-2">
					{#each filters as { name, label, options } (name)}
						<div class="min-w-0 flex-1 lg:w-48 lg:flex-none">
							<Select
								{options}
								value={chosen(name)}
								ariaLabel={label}
								onValueChange={(value) => narrow({ [name]: value })}
							/>
						</div>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
	{#if paging.total > 0}
		<div class="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
			<p class="text-sm font-medium text-zinc-900 tabular-nums" aria-live="polite">{count}</p>
			<div class="flex items-center gap-2">
				{@render actions?.()}
				<div class="hidden lg:block">{@render pager()}</div>
			</div>
		</div>
		{@render children()}
		{@render pager()}
	{:else if narrowed}
		<div class="flex flex-col items-start gap-2 py-6">
			<p class="text-sm text-zinc-600" aria-live="polite">{m.common_combobox_no_results()}</p>
			<Button variant="secondary" size="sm" class="max-lg:h-11" href={page.url.pathname}>
				{filtered ? m.common_filters_clear() : m.common_search_clear_aria()}
			</Button>
		</div>
	{/if}
</div>

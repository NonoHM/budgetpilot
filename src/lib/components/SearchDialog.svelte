<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { fade, scale } from 'svelte/transition';
	import { Command } from 'bits-ui';
	import { resolve } from '$app/paths';
	import { readBrowserCookie } from '$lib/domain/browserCookie';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { highlightMatchSegments, normalizeForMatch } from '$lib/domain/normalize';
	import {
		RECENT_SEARCH_COOKIE,
		recentSearchCookie,
		recentSearches,
		withRecentSearch
	} from '$lib/domain/recentSearch';
	import { rankAll } from '$lib/domain/search';
	import { isShortcut, onMac } from '$lib/domain/shortcut';
	import { createFocusRestore } from '$lib/focus';
	import { formatCents } from '$lib/money/display';
	import { MOTION, easeIn, easeOut, motionDuration } from '$lib/motion';
	import { SEARCH_PAGES, SEARCH_SETTINGS, type SearchEntry } from '$lib/navigation/searchIndex';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { FoundTransaction } from '$lib/server/search/search';
	import Icon, { type IconName } from './ui/Icon.svelte';
	import IconButton from './ui/IconButton.svelte';

	// The general search (#1875). Pages, settings and the member's own names are matched here, as
	// they type; transactions are asked of the server once they pause.
	let { open = $bindable(false), isAdmin }: { open?: boolean; isAdmin: boolean } = $props();

	/** Per group: more is a sign to type one more letter. */
	const GROUP_LIMIT = 5;
	/** The server's own floor (`searchTransactions`): under it, no answer is worth waiting for. */
	const MIN_TRANSACTION_QUERY = 2;
	const TYPING_PAUSE_MS = 200;
	const TIMEOUT_MS = 10_000;
	/** How long the first view waits for the names its recent lines need. */
	const NAMES_PATIENCE_MS = 300;

	interface Named {
		id: string;
		name: string;
	}
	interface Names {
		categories: Named[];
		accounts: Named[];
		tags: Named[];
		api: boolean;
	}
	interface Hit {
		/** Also what the recent list keeps. */
		key: string;
		label: string;
		href: string;
		icon: IconName;
		place?: string;
		keywords?: string;
		transaction?: FoundTransaction;
	}
	interface Group {
		title: string;
		hits: Hit[];
		all?: { href: string; label: string };
	}

	let query = $state('');
	const typed = $derived(query.trim());
	let selected = $state('');
	let names = $state.raw<Names>();
	let namesState = $state<'reading' | 'late' | 'ready' | 'failed'>('reading');
	let recent = $state.raw<string[]>([]);
	let answer = $state.raw<{
		query: string;
		rows: FoundTransaction[];
		more: boolean;
		failed?: boolean;
	}>();

	let field = $state<HTMLInputElement | null>(null);
	let closing = $state<HTMLElement>();
	const focusRestore = createFocusRestore();
	let mac = false;
	onMount(() => {
		mac = onMac();
	});

	async function read<T>(path: '/search' | `/search/transactions?${string}`, signal: AbortSignal) {
		const response = await fetch(resolve(path as '/search'), {
			signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
		});
		if (!response.ok) throw new Error(`search answered ${response.status}`);
		return (await response.json()) as T;
	}

	$effect(() => {
		if (!open) return;
		untrack(() => {
			focusRestore.save();
			query = '';
			answer = undefined;
			recent = recentSearches(readBrowserCookie(document.cookie, RECENT_SEARCH_COOKIE));
			namesState = names ? 'ready' : 'reading';
		});
		const controller = new AbortController();
		const late = setTimeout(() => {
			if (namesState === 'reading') namesState = 'late';
		}, NAMES_PATIENCE_MS);
		// Read again at each opening: a category may have been added since. The last ones stay until then.
		read<Names>('/search', controller.signal).then(
			(found) => {
				names = found;
				namesState = 'ready';
			},
			() => {
				if (!controller.signal.aborted && !names) namesState = 'failed';
			}
		);
		return () => {
			controller.abort();
			clearTimeout(late);
			focusRestore.restore();
		};
	});

	// `open` too: reopened while it is still leaving, the window keeps the same field.
	$effect(() => {
		if (open && field) field.focus();
	});

	$effect(() => {
		const asked = typed;
		if (!open || normalizeForMatch(asked).length < MIN_TRANSACTION_QUERY) {
			answer = undefined;
			return;
		}
		// An overtaken question is dropped, and the server stops looking.
		const controller = new AbortController();
		const pause = setTimeout(() => {
			read<{ rows: FoundTransaction[]; more: boolean }>(
				`/search/transactions?q=${encodeURIComponent(asked)}`,
				controller.signal
			).then(
				(found) => (answer = { query: asked, ...found }),
				() => {
					if (!controller.signal.aborted)
						answer = { query: asked, rows: [], more: false, failed: true };
				}
			);
		}, TYPING_PAUSE_MS);
		return () => {
			clearTimeout(pause);
			controller.abort();
		};
	});

	const opens = (entry: SearchEntry) =>
		entry.needs === undefined || (entry.needs === 'admin' ? isAdmin : names?.api === true);
	const entryHit = ({ key, label, href, icon, place, words }: SearchEntry): Hit => ({
		key: `page_${key}`,
		label: label(),
		href,
		icon,
		place: place?.(),
		keywords: `${words()} ${place?.() ?? ''}`
	});
	const pages = $derived(SEARCH_PAGES.filter(opens).map(entryHit));
	const settings = $derived(SEARCH_SETTINGS.filter(opens).map(entryHit));
	const categories = $derived(
		(names?.categories ?? []).map(({ id, name }): Hit => ({
			key: `category_${id}`,
			label: categoryDisplayName(name),
			href: `/transactions?category=${encodeURIComponent(name)}`,
			icon: 'categories'
		}))
	);
	const accounts = $derived(
		(names?.accounts ?? []).map(({ id, name }): Hit => ({
			key: `account_${id}`,
			label: name,
			href: `/transactions?account=${encodeURIComponent(id)}`,
			icon: 'bank'
		}))
	);
	const tags = $derived(
		(names?.tags ?? []).map(({ id, name }): Hit => ({
			key: `tag_${id}`,
			label: name,
			href: `/transactions?tag=${encodeURIComponent(id)}`,
			icon: 'tag'
		}))
	);

	/** Before typing: what was opened last, then where a member goes most. */
	const start = $derived.by((): Group[] => {
		if (namesState === 'reading') return [];
		const kinds = {
			category: m.search_kind_category(),
			account: m.search_kind_account(),
			tag: m.search_kind_tag()
		};
		const known = new Map(
			[...pages, ...settings, ...categories, ...accounts, ...tags].map((hit) => [hit.key, hit])
		);
		const again = recent.flatMap((key) => {
			const hit = known.get(key);
			if (!hit) return [];
			const kind = kinds[key.split('_')[0] as keyof typeof kinds];
			return [{ ...hit, place: hit.place ?? kind }];
		});
		const usual = ['dashboard', 'transactions', 'budgets', 'upcoming-bills', 'import']
			.map((key) => `page_${key}`)
			.filter((key) => !again.some((hit) => hit.key === key))
			.flatMap((key) => known.get(key) ?? []);
		return [
			{ title: m.search_recent(), hits: again },
			{ title: m.search_pages(), hits: usual }
		].filter(({ hits }) => hits.length > 0);
	});

	const transactionsHref = $derived(`/transactions?q=${encodeURIComponent(typed)}`);
	const transactions = $derived.by((): Group | null => {
		if (!answer) return null;
		if (answer.failed)
			return {
				title: m.nav_transactions(),
				hits: [],
				all: { href: transactionsHref, label: m.search_in_transactions() }
			};
		// One more letter typed: the rows that still hold it stay while the server looks again.
		const wanted = normalizeForMatch(typed);
		const rows = answer.rows.filter(({ label }) => normalizeForMatch(label).includes(wanted));
		if (rows.length === 0) return null;
		return {
			title: m.nav_transactions(),
			hits: rows.map((row) => ({
				key: `transaction_${row.id}`,
				label: row.label,
				href: `${transactionsHref}&selected=${encodeURIComponent(row.id)}`,
				icon: 'transactions',
				transaction: row
			})),
			all: { href: transactionsHref, label: m.search_see_all() }
		};
	});

	const groups = $derived.by((): Group[] => {
		if (typed === '') return start;
		const found = (
			[
				[m.search_pages(), pages],
				[m.nav_categories(), categories],
				[m.accounts_settings_heading(), accounts],
				[m.tags_settings_heading(), tags],
				[m.account_menu_settings(), settings]
			] as const
		)
			.flatMap(([title, hits]) => {
				const ranked = rankAll(typed, hits, (hit) => hit, GROUP_LIMIT);
				return ranked ? [{ title, hits: ranked.items, best: ranked.best }] : [];
			})
			.sort((a, b) => a.best - b.best);
		// Always last, so an answer that comes late moves nothing.
		return transactions ? [...found, transactions] : found;
	});

	const settled = $derived(
		namesState !== 'reading' &&
			(normalizeForMatch(typed).length < MIN_TRANSACTION_QUERY || answer?.query === typed)
	);
	const nothing = $derived(typed !== '' && settled && groups.length === 0);
	const count = $derived(groups.reduce((total, { hits }) => total + hits.length, 0));
	const said = $derived.by(() => {
		if (typed === '' || !settled) return '';
		if (nothing) return m.search_no_match({ query: typed });
		return count === 1 ? m.search_found_one() : m.search_found_other({ count });
	});

	// Enter always has a line to open: the list selects its first one when the query changes, not when
	// the first line only arrives with the server's answer.
	const values = $derived(
		groups.flatMap(({ hits, all }) => [...hits.map(({ key }) => key), ...(all ? ['all'] : [])])
	);
	$effect(() => {
		if (!values.includes(untrack(() => selected))) selected = values[0] ?? '';
	});

	function choose(key: string): void {
		if (key !== 'all') {
			const kept = withRecentSearch(readBrowserCookie(document.cookie, RECENT_SEARCH_COOKIE), key);
			document.cookie = recentSearchCookie(kept, location.protocol === 'https:');
		}
		// After the click has reached the router: a link already out of the page opens nothing. The
		// focus goes with the page, not back to the button that opened the search.
		focusRestore.forget();
		setTimeout(() => (open = false));
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (isShortcut(event, 'k', mac)) {
			// Nothing opens over another dialog; one on its way out, this one included, is inert.
			event.preventDefault();
			if (open || !document.querySelector('[aria-modal="true"]:not([inert])')) open = !open;
		} else if (open && event.key === 'Escape') {
			event.preventDefault();
			open = false;
		}
	}

	// Two stops: the field and the close button. The lines are reached by the arrows, from the field.
	function trap(event: KeyboardEvent): void {
		if (event.key !== 'Tab') return;
		event.preventDefault();
		const target = document.activeElement === field ? closing?.querySelector('button') : field;
		target?.focus();
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet label(hit: Hit)}
	{#each highlightMatchSegments(hit.label, typed) as part, index (index)}{#if part.matched}<span
				class="font-semibold text-ink"
			>
				{part.text}
			</span>{:else}{part.text}{/if}{/each}
{/snippet}

<!-- One step darker on the selected line's grey, where the usual grey and rose fall under 4.5:1. -->
{#snippet line(hit: Hit)}
	<Icon name={hit.icon} class="h-5 w-5 shrink-0 text-muted" />
	{#if hit.transaction}
		{@const row = hit.transaction}
		<span class="min-w-0 flex-1">
			<span class="block truncate">{@render label(hit)}</span>
			<span class="block truncate text-xs text-muted group-data-[selected]:text-zinc-600">
				{[
					formatShortDate(row.date, getLocale()),
					...(row.category ? [categoryDisplayName(row.category)] : [])
				].join(' · ')}
			</span>
		</span>
		<span
			class="shrink-0 font-medium tabular-nums {row.amountMinor > 0
				? 'text-emerald-700'
				: 'text-rose-600 group-data-[selected]:text-rose-700'}"
		>
			{row.amountMinor > 0 ? '+' : '−'}{formatCents(Math.abs(row.amountMinor), getLocale(), row)}
		</span>
	{:else}
		<span class="min-w-0 flex-1 truncate">{@render label(hit)}</span>
		{#if hit.place}<span
				class="max-w-[45%] shrink-0 truncate text-xs text-muted group-data-[selected]:text-zinc-600"
			>
				{hit.place}
			</span>{/if}
	{/if}
{/snippet}

{#if open}
	<div
		class="fixed inset-0 z-50 m-0! flex justify-center bg-black/40 lg:items-start lg:px-4 lg:pt-[12vh]"
		role="presentation"
		onclick={(event) => {
			if (event.target === event.currentTarget) open = false;
		}}
		in:fade={{ duration: motionDuration(MOTION.overlayInMs), easing: easeOut }}
		out:fade={{ duration: motionDuration(MOTION.overlayOutMs), easing: easeIn }}
	>
		<div
			role="dialog"
			aria-modal="true"
			aria-label={m.search_label()}
			tabindex="-1"
			onkeydown={trap}
			in:scale={{ duration: motionDuration(MOTION.overlayInMs), start: 0.97, easing: easeOut }}
			out:scale={{ duration: motionDuration(MOTION.overlayOutMs), start: 0.97, easing: easeIn }}
			class="relative flex h-full w-full flex-col overflow-hidden bg-surface lg:h-auto lg:max-h-[70vh] lg:max-w-xl lg:rounded-xl lg:border lg:border-border lg:shadow-xl"
		>
			<!-- `vimBindings` would take Ctrl+K, which closes the window, for « one line up ». -->
			<Command.Root
				bind:value={selected}
				shouldFilter={false}
				vimBindings={false}
				class="flex min-h-0 flex-1 flex-col"
			>
				<div
					class="flex h-16 shrink-0 items-center gap-3 border-b border-border pr-15 pl-5 lg:h-14"
				>
					<Icon name="search" class="h-5 w-5 shrink-0 text-muted" />
					<Command.Input
						bind:ref={field}
						bind:value={query}
						aria-label={m.search_label()}
						placeholder={m.search_label()}
						maxlength={120}
						enterkeyhint="go"
						class="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-base text-ink placeholder:text-muted focus:ring-0 focus:outline-none"
					/>
				</div>
				<!-- A finger that scrolls puts the phone's keyboard away, which covers half of the list. -->
				<Command.List
					aria-label={m.search_label()}
					ontouchmove={() => field?.blur()}
					class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-3"
				>
					{#each groups as group (group.title)}
						<Command.Group value={group.title} class="pt-3">
							<Command.GroupHeading class="px-3 pb-1 text-xs font-semibold text-muted">
								{group.title}
							</Command.GroupHeading>
							<Command.GroupItems>
								{#each group.hits as hit (hit.key)}
									<Command.LinkItem
										value={hit.key}
										href={resolve(hit.href as '/')}
										tabindex={-1}
										onSelect={() => choose(hit.key)}
										class="group flex min-h-12 items-center gap-3 rounded-lg px-3 py-1.5 text-sm text-ink outline-none data-[selected]:bg-surface-hover lg:min-h-11"
									>
										{@render line(hit)}
									</Command.LinkItem>
								{/each}
								{#if group.all}
									<Command.LinkItem
										value="all"
										href={resolve(group.all.href as '/')}
										tabindex={-1}
										onSelect={() => choose('all')}
										class="flex min-h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium text-ink outline-none data-[selected]:bg-surface-hover lg:min-h-11"
									>
										<span class="flex w-5 shrink-0 justify-center">
											<Icon name="arrow-right" class="h-4 w-4" />
										</span>
										{group.all.label}
									</Command.LinkItem>
								{/if}
							</Command.GroupItems>
						</Command.Group>
					{/each}
				</Command.List>
				{#if nothing}
					<p class="px-5 py-10 text-center text-sm wrap-anywhere text-muted">
						{m.search_no_match({ query: typed })}
					</p>
				{/if}
				{#if namesState === 'failed'}
					<p class="border-t border-border px-5 py-3 text-xs text-muted">
						{m.search_names_failed()}
					</p>
				{/if}
			</Command.Root>
			<!-- Outside the list's own keys, where Enter would open the selected line instead. -->
			<span bind:this={closing} class="absolute top-2.5 right-2 lg:top-1.5">
				<IconButton label={m.common_modal_close_aria()} onclick={() => (open = false)}>
					<Icon name="close" class="h-5 w-5" />
				</IconButton>
			</span>
			<!-- Not `role="status"`: beside the regions that report an action. -->
			<span class="sr-only" aria-live="polite">{said}</span>
		</div>
	</div>
{/if}

<script lang="ts" module>
	/** Asks the server for securities or for one price. Null when it could not be reached. */
	export type FindPrice = (
		what: { source: PriceSource } & ({ q: string } | { code: string })
	) => Promise<{ listings: Listing[] } | { quote: Quote } | { error: string } | null>;
</script>

<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import Button from '$lib/components/Button.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import {
		CRYPTO_SOURCE,
		PRICE_SOURCE_NAMES,
		type Listing,
		type PriceSource,
		type Quote
	} from '$lib/domain/priceSources';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { inputBase, transitionHover } from '$lib/styles';
	import PoweredByCoinGecko from './PoweredByCoinGecko.svelte';
	import { priceIssueText } from './priceText';

	/** The price of a position read from a source (#1955): find its code, then keep it or stop. */
	let {
		id,
		sources,
		code,
		day,
		issue,
		ask,
		onquote,
		onstop
	}: {
		/** Of the line that says where the price comes from, for the field it explains. */
		id: string;
		/** The one in use, or those to look in: one of securities, one of cryptocurrencies. */
		sources: PriceSource[];
		/** The code in use and the day of its price. Null while one is looked for. */
		code: string | null;
		day: string | null;
		/** Why the last price read was not taken. */
		issue: string | null;
		ask: FindPrice;
		onquote: (source: PriceSource, code: string, quote: Quote, name?: string) => void;
		/** Back to the window, and to a price typed by hand. */
		onstop: () => void;
	} = $props();

	let chosen = $state<string>();
	const source = $derived(sources.find((on) => on === chosen) ?? sources[0]);
	const crypto = $derived(source === CRYPTO_SOURCE);
	const name = $derived(PRICE_SOURCE_NAMES[source]);
	let typed = $state('');
	let listings = $state<Listing[]>([]);
	let busy = $state<string | null>(null);
	let failure = $state('');
	let field = $state<HTMLInputElement>();
	let found = $state<HTMLElement>();
	const text = $derived(priceIssueText(issue));
	/** Back to typing, closed, or looking in the other source: an answer that comes later is for nobody. */
	let turn = 0;
	onDestroy(() => turn++);

	async function look() {
		if (busy !== null || !typed.trim()) return;
		busy = '';
		failure = '';
		listings = [];
		const mine = ++turn;
		const answer = await ask({ source, q: typed.trim() });
		if (mine !== turn) return;
		busy = null;
		if (answer && 'listings' in answer) {
			// One answer is the one asked for. Not among coins: several share a symbol, and one the app
			// cannot ask for is left out.
			if (!crypto && answer.listings.length === 1) return pick(answer.listings[0]);
			listings = answer.listings;
			// Read out and picked with the keyboard from here.
			await tick();
			found?.querySelector('button')?.focus();
		} else failure = answer && 'error' in answer ? answer.error : m.price_error_unread();
	}

	async function pick({ code: picked, name: called }: { code: string; name?: string }) {
		if (busy !== null) return;
		busy = picked;
		failure = '';
		const [asked, mine] = [source, ++turn];
		const answer = await ask({ source, code: picked });
		if (mine !== turn) return;
		busy = null;
		if (answer && 'quote' in answer) {
			onquote(asked, picked, answer.quote, called);
		} else failure = answer && 'error' in answer ? answer.error : m.price_error_unread();
	}

	$effect(() => {
		if (code === null) void tick().then(() => field?.focus());
	});
</script>

<!-- One box: the line that says why nothing came is there, empty, before it is needed. -->
<div>
	{#if code !== null}
		<div class="-mt-2 text-xs">
			<div class="flex items-center justify-between gap-3">
				<p {id} class="flex min-w-0 flex-wrap gap-x-2 wrap-anywhere text-zinc-500">
					<span>
						{code}{day ? ` · ${formatShortDate(day, getLocale())}` : ''}{crypto ? '' : ` · ${name}`}
					</span>
					{#if crypto}<PoweredByCoinGecko class="-my-3.5" />{/if}
				</p>
				<TapLink id="{id}-stop" describedby={id} class="shrink-0" onclick={onstop}>
					{m.price_stop()}
				</TapLink>
			</div>
			{#if text}
				<p class="text-amber-700">{text.long({ source: name })}</p>
				<TapLink onclick={() => void pick({ code })} disabled={busy !== null}>
					{m.price_retake()}
				</TapLink>
			{/if}
		</div>
	{:else}
		<div class="space-y-3">
			{#if sources.length > 1}
				<div>
					<SegmentedControl
						ariaLabel={m.price_kind()}
						value={source}
						options={sources.map((on) => ({
							value: on,
							label: on === CRYPTO_SOURCE ? m.price_kind_crypto() : m.price_kind_security()
						}))}
						onValueChange={(on) => {
							chosen = on;
							turn++;
							busy = null;
							listings = [];
							failure = '';
						}}
					/>
				</div>
			{/if}
			<div class="flex items-center text-xs font-medium text-zinc-600">
				<label for="{id}-code">{crypto ? m.price_code_crypto() : m.price_code()}</label>
				<span class="-my-3">
					<InfoTip
						text={crypto
							? m.price_code_crypto_info({ source: name })
							: m.price_code_info({ source: name })}
					/>
				</span>
			</div>
			<div class="flex gap-2">
				<input
					id="{id}-code"
					bind:this={field}
					bind:value={typed}
					type="text"
					class="min-w-0 flex-1 {inputBase}"
					placeholder={crypto ? 'BTC' : 'FR0010315770'}
					maxlength="24"
					autocomplete="off"
					autocapitalize="characters"
					spellcheck="false"
					onkeydown={(event) => {
						if (event.key !== 'Enter') return;
						// The search, never the whole window.
						event.preventDefault();
						void look();
					}}
				/>
				<Button variant="secondary" onclick={() => void look()} loading={busy === ''}>
					{m.price_find()}
				</Button>
			</div>
			{#if listings.length > 0}
				<ul bind:this={found} class="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
					{#each listings as listing (listing.code)}
						<li>
							<button
								type="button"
								class="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset {transitionHover}"
								aria-busy={busy === listing.code}
								onclick={() => void pick(listing)}
							>
								<span class="line-clamp-2 min-w-0 flex-1 text-sm wrap-anywhere text-zinc-900">
									{listing.name}
								</span>
								<span class="shrink-0 text-right text-xs text-zinc-500">
									{listing.code}<br />{listing.exchange}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
	{#if crypto && listings.length > 0}<PoweredByCoinGecko class="-mb-3" />{/if}
	<p class="text-xs text-rose-600 not-empty:mt-1.5" role="status">{failure}</p>
	{#if code === null}
		<div class="mt-4 flex border-t border-zinc-100 pt-3 lg:justify-end">
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={onstop}>
				{m.price_back()}
			</TapLink>
		</div>
	{/if}
</div>

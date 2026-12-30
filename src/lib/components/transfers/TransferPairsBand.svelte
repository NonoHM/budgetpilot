<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { focusNeighbour } from '$lib/focus';
	import { rowLeave } from '$lib/motion';
	import { enhance } from '$lib/forms/enhance';
	import Button from '$lib/components/Button.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import {
		cardBase,
		pressSurface,
		pressTransition,
		sectionTitle,
		transitionHover
	} from '$lib/styles';
	import { MAX_PAIRS_PER_REQUEST } from '$lib/domain/transferPair';
	import * as m from '$lib/paraglide/messages';
	import type { Denomination } from '$lib/domain/money';
	import ImpliedRate from './ImpliedRate.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';

	// #1189: the proposals the server computed, each from its outgoing leg to its incoming one. The
	// page never decides a pair: every button posts two ids that `confirmTransferPair` re-resolves.
	interface ProposedPair extends Denomination {
		outId: string;
		inId: string;
		fromAccount: string;
		toAccount: string;
		outDate: string;
		inDate: string;
		amountCents: number;
		/** #1455: what arrived, in its own currency; equal to the above in one currency. */
		inAmountCents: number;
		inCurrency: string;
		inExponent: number;
	}

	const received = (pair: ProposedPair) => ({
		amountCents: pair.inAmountCents,
		currency: pair.inCurrency,
		exponent: pair.inExponent
	});
	const crosses = (pair: ProposedPair) => pair.inCurrency !== pair.currency;

	let {
		pairs,
		total = pairs.length,
		ambiguousCount,
		waiting = false,
		formatAmount,
		formatDate
	}: {
		pairs: ProposedPair[];
		/** Every pair proposed, when the server sent only the first ones (#1900). */
		total?: number;
		ambiguousCount: number;
		/** Fresher proposals are on their way: nothing is linked from these (#1917). */
		waiting?: boolean;
		formatAmount: (cents: number, denomination: Denomination) => string;
		formatDate: (iso: string) => string;
	} = $props();

	/** The page is for the transactions: three proposals at most stand above them (#1900). */
	const VISIBLE = 3;
	let all = $state(false);
	const folds = $derived(pairs.length > VISIBLE);
	const folded = $derived(folds && !all);
	const shown = $derived(folded ? pairs.slice(0, VISIBLE) : pairs);

	let pending = $state<string | null>(null);

	// A linked pair stays drawn until the fresher proposals are in: its button keeps working until
	// then, and only after is there a neighbour to give the focus to.
	let fresh: (() => void) | null = null;
	$effect(() => {
		if (!waiting) fresh?.();
	});
	onDestroy(() => fresh?.());

	// Earliest to latest: the window is symmetric, so money can be dated in before it is dated out
	// (passes 1189-code-1A N21, 1B N17). ISO days compare as strings.
	function dates(pair: ProposedPair): string {
		const [first, last] = [pair.outDate, pair.inDate].sort();
		return first === last ? formatDate(first) : `${formatDate(first)} – ${formatDate(last)}`;
	}

	function submitting(key: string) {
		return ({ formElement }: { formElement: HTMLElement }) => {
			pending = key;
			const refocus = focusNeighbour(formElement.closest('li'));
			return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
				const held = document.activeElement;
				await update({ reset: false });
				await tick();
				if (waiting) await new Promise<void>((done) => (fresh = done));
				pending = null;
				await tick();
				refocus(held);
			};
		};
	}
</script>

{#if pairs.length > 0}
	<section
		aria-labelledby="transfer-pairs-title"
		class="{cardBase} flex flex-col gap-4 !bg-zinc-50 p-5"
		data-testid="transfer-pairs-band"
	>
		<div class="flex items-start gap-3.5">
			<span
				aria-hidden="true"
				class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-inverse text-on-inverse"
			>
				<Icon name="transactions" class="h-5 w-5" />
			</span>
			<div class="min-w-0 flex-1">
				<h2 id="transfer-pairs-title" class="{sectionTitle} text-zinc-900">
					{total === 1
						? m.transfer_pairs_title_one()
						: m.transfer_pairs_title_many({ count: total })}
				</h2>
				<p class="mt-0.5 text-[13px] leading-snug text-zinc-600">
					{m.transfer_pairs_subtitle()}
				</p>
			</div>
			<span class="-m-1.5 shrink-0"><InfoTip text={m.transfer_pairs_info()} /></span>
		</div>

		<ul id="transfer-pairs-list" class="flex flex-col gap-2">
			{#each shown as pair (pair.outId)}
				<li
					out:rowLeave={{ dealtWith: pending === pair.outId || pending === 'all' }}
					class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-zinc-200 bg-white px-3 py-2.5"
				>
					<!-- Below sm the text takes the whole first line and the amounts with Link the second:
					     three columns in 300 px wrapped the route to three lines (walk 1455, w390). -->
					<div class="min-w-0 flex-1 basis-full sm:basis-0">
						<!-- Wraps rather than truncates: the destination account is the fact being checked,
						     and at 390 an ellipsis cut it off (walk 1189, w390). -->
						<p class="text-sm font-semibold break-words text-zinc-900">
							{m.transfer_pairs_route({ from: pair.fromAccount, to: pair.toAccount })}
						</p>
						<p class="mt-0.5 text-[13px] text-zinc-600">{dates(pair)}</p>
						<ImpliedRate sent={pair} received={received(pair)} class="text-[13px] text-zinc-600" />
					</div>
					<span
						class="shrink-0 text-right text-sm font-semibold text-zinc-900 tabular-nums max-sm:mr-auto max-sm:text-left"
					>
						{formatAmount(pair.amountCents, pair)}
						{#if crosses(pair)}
							<span class="block font-normal text-zinc-700">
								<span aria-hidden="true">→</span>
								{formatAmount(pair.inAmountCents, received(pair))}
							</span>
						{/if}
					</span>
					<form
						method="POST"
						action="?/linkTransferPair"
						class="shrink-0"
						use:enhance={submitting(pair.outId)}
					>
						<input type="hidden" name="outId" value={pair.outId} />
						<input type="hidden" name="inId" value={pair.inId} />
						<Button
							type="submit"
							variant="secondary"
							size="field"
							loading={pending === pair.outId}
							disabled={pending !== null || waiting}
							aria-label={crosses(pair)
								? m.transfer_pairs_link_aria_received({
										amount: formatAmount(pair.amountCents, pair),
										from: pair.fromAccount,
										to: pair.toAccount,
										received: formatAmount(pair.inAmountCents, received(pair))
									})
								: m.transfer_pairs_link_aria({
										amount: formatAmount(pair.amountCents, pair),
										from: pair.fromAccount,
										to: pair.toAccount
									})}
						>
							{m.transfer_pairs_link()}
						</Button>
					</form>
				</li>
			{/each}
		</ul>

		{#if folds}
			<button
				type="button"
				class="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl text-sm font-semibold text-zinc-700 hover:bg-zinc-100 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
				aria-expanded={all}
				aria-controls="transfer-pairs-list"
				onclick={() => (all = !all)}
			>
				{all ? m.dashboard_todo_show_less() : m.dashboard_todo_see_all()}
				<Icon
					name="chevron-down"
					class="h-4 w-4 transition-transform duration-150 motion-reduce:transition-none {all
						? 'rotate-180'
						: ''}"
				/>
			</button>
		{/if}

		{#if !folded && total > pairs.length}
			<p class="text-[13px] leading-snug text-zinc-600">
				{m.transfer_pairs_shown({ shown: pairs.length, count: total })}
			</p>
		{/if}

		{#if ambiguousCount > 0}
			<p class="text-[13px] leading-snug text-zinc-600">
				{ambiguousCount === 1
					? m.transfer_pairs_ambiguous_one()
					: m.transfer_pairs_ambiguous_many({ count: ambiguousCount })}
			</p>
		{/if}

		<!-- Not while folded: one press never links a pair that is not on screen. -->
		{#if pairs.length > 1 && !folded}
			<form method="POST" action="?/linkAllTransferPairs" use:enhance={submitting('all')}>
				<Button
					type="submit"
					size="field"
					class="w-full lg:w-auto"
					loading={pending === 'all'}
					disabled={pending !== null || waiting}
				>
					<!-- What one press links: the server stops at the cap, the rest stay proposed. -->
					{m.transfer_pairs_link_all({ count: Math.min(total, MAX_PAIRS_PER_REQUEST) })}
				</Button>
			</form>
		{/if}
	</section>
{/if}

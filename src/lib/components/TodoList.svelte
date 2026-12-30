<script lang="ts">
	import { fade } from 'svelte/transition';
	import { resolve } from '$app/paths';
	import { formatBudgetDelta, formatCents } from '$lib/money/display';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { periodPresetRange } from '$lib/domain/periodPresets';
	import type { Todo } from '$lib/domain/todo';
	import { todoListCookie } from '$lib/domain/todoListFold';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { easeOut, MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { pressable } from '$lib/press';
	import { cardBase, pressSurface, pressTransition, transitionHover } from '$lib/styles';
	import Collapsible from './ui/Collapsible.svelte';
	import Icon, { type IconName } from './ui/Icon.svelte';

	let {
		todos,
		todayIso,
		folded: arrivesFolded = false
	}: { todos: Todo[]; todayIso: string; folded?: boolean } = $props();

	let pressed = $state<boolean>();
	const folded = $derived(pressed ?? arrivesFolded);
	function toggleList() {
		pressed = !folded;
		document.cookie = todoListCookie(pressed, location.protocol === 'https:');
	}

	const VISIBLE = 4;
	let all = $state(false);
	// A button that hides a single line would take that line's place.
	const folds = $derived(todos.length > VISIBLE + 1);

	const locale = getLocale();
	// #1451: every figure here but an account's own balance is a total, in the member's base.
	const baseUnit = $derived(baseDenomination());
	const money = (cents: number) => formatCents(cents, locale, baseUnit);

	/** This month's expenses of one category: the rows behind the figure on the line. */
	function expensesHref(category: string) {
		const { from, to } = periodPresetRange('thisMonth', todayIso);
		return `${resolve('/transactions')}?category=${encodeURIComponent(category)}&type=expense&from=${from}&to=${to}`;
	}

	type Row = {
		key: string;
		icon: IconName;
		tone: 'danger' | 'warning' | 'plain';
		title: string;
		state: string | null;
		action: string;
		href: string;
	};

	function describe(todo: Todo): Row {
		switch (todo.kind) {
			case 'consent':
				return {
					key: todo.key,
					icon: 'unplug',
					tone: todo.state === 'ended' ? 'danger' : 'warning',
					title: todo.bank ?? m.alerts_bank_unnamed(),
					state: todo.expiresOn
						? m.dashboard_todo_access_until({ date: formatShortDate(todo.expiresOn, locale) })
						: m.dashboard_todo_access_ended(),
					action: m.dashboard_todo_renew(),
					href: resolve('/imports/bank-connections')
				};
			case 'balance':
				return {
					key: todo.key,
					icon: 'net-worth',
					tone: 'danger',
					title: todo.account,
					state: m.dashboard_todo_low_balance({
						amount: formatCents(todo.balanceCents, locale, todo)
					}),
					action: m.dashboard_todo_view_account(),
					href: resolve('/net-worth')
				};
			case 'budget': {
				const over = todo.status === 'over_budget';
				// Kept on one line: « 18 » must not end one and « days » start the next.
				const days = (
					todo.remainingDays === 1
						? m.dashboard_todo_days_left_one({ count: 1 })
						: m.dashboard_todo_days_left_many({ count: todo.remainingDays })
				).replaceAll(' ', '\u00a0');
				return {
					key: `budget:${todo.category}`,
					icon: 'budgets',
					tone: over ? 'danger' : 'warning',
					title: categoryDisplayName(todo.category),
					state: over
						? m.dashboard_todo_over({ amount: money(todo.spentCents - todo.limitCents) })
						: `${formatBudgetDelta(todo.spentCents, todo.limitCents, baseUnit).text}, ${days}`,
					action: m.dashboard_todo_view_expenses(),
					href: expensesHref(todo.category)
				};
			}
			case 'late-bills':
				return {
					key: 'late-bills',
					icon: 'upcoming-bills',
					tone: 'warning',
					title:
						todo.count === 1
							? m.dashboard_todo_late_bills_one({ count: 1 })
							: m.dashboard_todo_late_bills_many({ count: todo.count }),
					state: null,
					action: m.dashboard_todo_view_bills(),
					href: resolve('/upcoming-bills')
				};
			case 'changed-charge': {
				const [min, max] = [money(todo.usualMinCents), money(todo.usualMaxCents)];
				return {
					key: 'changed-charge',
					icon: 'repeat',
					tone: 'plain',
					title: todo.label,
					state: m.dashboard_todo_changed_charge({
						amount: money(todo.amountCents),
						date: formatShortDate(todo.date, locale),
						usual:
							todo.usualMinCents === todo.usualMaxCents ? min : m.bills_amount_range({ min, max })
					}),
					action: m.dashboard_todo_check(),
					href: `${resolve('/transactions')}?ids=${encodeURIComponent(todo.transactionIds.join(','))}`
				};
			}
			case 'unusual-spending':
				return {
					key: 'unusual-spending',
					icon: 'trending-up',
					tone: 'plain',
					title: categoryDisplayName(todo.category),
					state: m.dashboard_todo_unusual_spending({
						current: money(todo.currentCents),
						baseline: money(todo.baselineCents)
					}),
					action: m.dashboard_todo_view_expenses(),
					href: expensesHref(todo.category)
				};
			case 'classify':
				return {
					key: 'classify',
					icon: 'inbox',
					tone: 'plain',
					title:
						todo.count === 1
							? m.dashboard_todo_classify_count_one({ count: 1 })
							: m.dashboard_todo_classify_count_many({ count: todo.count }),
					state: null,
					action: m.dashboard_todo_classify(),
					href: `${resolve('/transactions')}?type=classify`
				};
		}
	}

	const ink = { danger: 'text-rose-700', warning: 'text-amber-700', plain: 'text-zinc-500' };
	const tint = { danger: 'bg-rose-50', warning: 'bg-amber-50', plain: 'bg-zinc-100' };
	const solid = { danger: 'bg-rose-700', warning: 'bg-amber-700', plain: 'bg-zinc-600' };

	const rows = $derived(todos.map(describe));
	const shown = $derived(folds && !all ? rows.slice(0, VISIBLE) : rows);
	// The heading takes the tone of the worst line, so a folded list still says how urgent it is.
	const worst = $derived(
		(['danger', 'warning'] as const).find((tone) => rows.some((row) => row.tone === tone)) ??
			'plain'
	);
</script>

<section class="mt-6">
	{#if todos.length === 0}
		<!-- Said, not left out: an empty place could also mean the list was not read (#1880). -->
		<p class="flex min-h-11 items-center gap-2.5 text-sm text-zinc-500">
			<Icon name="check-circle" class="h-5 w-5 shrink-0 text-emerald-600" />
			{m.dashboard_todo_none()}
		</p>
	{:else}
		<div class="{cardBase} overflow-hidden">
			<Collapsible
				section
				label={m.dashboard_todo_heading()}
				open={!folded}
				ontoggle={toggleList}
				class="min-h-14 px-4 {tint[worst]}"
			>
				{#snippet badge()}
					<span
						class="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 font-sans text-xs font-bold tracking-normal text-white tabular-nums {solid[
							worst
						]}"
					>
						{todos.length}
					</span>
				{/snippet}
				<ul id="dashboard-todo" class="divide-y divide-zinc-100 border-t border-zinc-100">
					{#each shown as row (row.key)}
						<li in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}>
							<!-- Every href is built with `resolve` in `describe`. -->
							<!-- eslint-disable svelte/no-navigation-without-resolve -->
							<a
								use:pressable
								href={row.href}
								class="flex min-h-16 items-center gap-x-2.5 px-4 py-3 text-sm hover:bg-zinc-50 max-[359px]:flex-wrap {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
							>
								<!-- eslint-enable svelte/no-navigation-without-resolve -->
								<span
									class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full {tint[
										row.tone
									]}"
								>
									<Icon name={row.icon} class="h-4.5 w-4.5 {ink[row.tone]}" />
								</span>
								<span class="min-w-0 flex-1">
									<span class="block font-semibold break-words text-zinc-900">{row.title}</span>
									{#if row.state}
										<span class="mt-0.5 block break-words tabular-nums {ink[row.tone]}">
											{row.state}
										</span>
									{/if}
								</span>
								<!-- Under 360 px the action takes its own line, or the state wraps on three. -->
								<span
									class="flex shrink-0 items-center gap-1 font-medium text-zinc-900 max-[359px]:mt-1 max-[359px]:w-full max-[359px]:pl-10.5"
								>
									{row.action}
									<Icon name="chevron-right" class="h-4 w-4 text-zinc-400 rtl:-scale-x-100" />
								</span>
							</a>
						</li>
					{/each}
				</ul>
				{#if folds}
					<button
						use:pressable
						type="button"
						class="flex min-h-12 w-full items-center justify-center gap-1 border-t border-zinc-100 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
						aria-expanded={all}
						aria-controls="dashboard-todo"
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
			</Collapsible>
		</div>
	{/if}
</section>

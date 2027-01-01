<script lang="ts">
	import { formatCents, formatGoalDelta } from '$lib/money/display';
	import {
		computeSuggestedMonthlyPaceCents,
		type SavingsGoalStatus
	} from '$lib/domain/savingsGoal';
	import { fitFontSize } from '$lib/domain/textFit';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { lastOfEachDay } from '$lib/domain/netWorth';
	import ChartReader from '$lib/components/ui/ChartReader.svelte';
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import Modal from './Modal.svelte';
	import Badge from './ui/Badge.svelte';
	import TapLink from './ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	export interface SavingsGoalDetail {
		name: string;
		targetAmountCents: number;
		currentAmountCents: number;
		/** The goal's own pair (#1451): every amount below is formatted in it. */
		currency: string;
		exponent: number;
		targetDate: string | null;
		progressPercent: number;
		status: SavingsGoalStatus;
		linkedAccount: { id: string; name: string } | null;
		linkStale: boolean;
		retypedAccountName: string | null;
		history: Array<{ capturedAt: string; balanceCents: number }>;
	}

	let {
		goal,
		onClose,
		onEdit,
		onDelete
	}: {
		goal: SavingsGoalDetail;
		onClose: () => void;
		onEdit: () => void;
		onDelete: () => void;
	} = $props();

	const remainingCents = $derived(Math.max(0, goal.targetAmountCents - goal.currentAmountCents));
	const currentSize = $derived(
		fitFontSize(1.5, [formatCents(goal.currentAmountCents, getLocale(), goal)])
	);
	const delta = $derived(formatGoalDelta(goal.status, remainingCents, goal));

	function statusLabel(status: SavingsGoalStatus): string {
		if (status === 'reached') return m.savings_goal_status_reached();
		if (status === 'behind') return m.savings_goal_status_behind();
		return m.savings_goal_status_in_progress();
	}

	const targetDateObj = $derived(goal.targetDate ? new Date(goal.targetDate) : null);
	const monthlyPaceCents = $derived(
		targetDateObj
			? computeSuggestedMonthlyPaceCents(
					goal.targetAmountCents,
					goal.currentAmountCents,
					targetDateObj
				)
			: null
	);
	const monthsRemaining = $derived.by(() => {
		if (!targetDateObj) return 0;
		const msPerMonth = (365.25 / 12) * 24 * 60 * 60 * 1000;
		return Math.max(0, Math.ceil((targetDateObj.getTime() - Date.now()) / msPerMonth));
	});

	function formatDeadline(date: Date): string {
		return date.toLocaleDateString(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
	}

	// Drawn at the box's own size, which CSS sets: a fixed 400 x 100 shrank on a phone, line and all.
	const HEIGHT = 160;
	const PADDING = 6;
	let chartWidth = $state(0);
	const WIDTH = $derived(chartWidth || 400);
	const uid = $props.id();
	const gradientId = `savings-goal-gradient-${uid}`;

	/** From zero to the target, so the height of the curve says how far it is. */
	const points = $derived.by(() => {
		const history = lastOfEachDay(goal.history);
		const values = history.map((point) => point.balanceCents);
		const min = Math.min(...values, 0);
		const max = Math.max(...values, goal.targetAmountCents);
		const times = history.map((point) => new Date(point.capturedAt).getTime());
		const first = times[0];
		const timeSpan = times[times.length - 1] - first;

		return history.map(({ capturedAt, balanceCents }, index) => {
			// By time, not by rank: two days and six months do not take the same room.
			const x = timeSpan
				? PADDING + ((times[index] - first) / timeSpan) * (WIDTH - PADDING * 2)
				: WIDTH / 2;
			const y =
				HEIGHT - PADDING - ((balanceCents - min) / (max - min || 1)) * (HEIGHT - PADDING * 2);
			const day = formatShortDate(capturedAt.slice(0, 10), getLocale());
			const before = history[index - 1];
			const delta = before ? balanceCents - before.balanceCents : 0;
			const change = before
				? m.net_worth_chart_change_since({
						change: formatCents(delta, getLocale(), goal, 'exceptZero'),
						date: formatShortDate(before.capturedAt.slice(0, 10), getLocale())
					})
				: null;
			const amount = formatCents(balanceCents, getLocale(), goal);
			return {
				x,
				y,
				key: capturedAt,
				at: x / WIDTH,
				top: (y / HEIGHT) * 100,
				label: [amount, day, change].filter(Boolean).join(' · '),
				amount,
				day,
				delta,
				change
			};
		});
	});
	const latest = $derived(points[points.length - 1]);

	const linePath = $derived(
		points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`).join(' ')
	);
	const areaPath = $derived(
		points.length < 2 ? '' : `${linePath} L${latest.x},${HEIGHT} L${points[0].x},${HEIGHT} Z`
	);
</script>

<Modal open={true} title={goal.name} variant="reading" {onClose}>
	<div class="space-y-4">
		<div>
			<Badge
				tone={goal.status === 'reached'
					? 'success'
					: goal.status === 'behind'
						? 'warning'
						: 'neutral'}
				solid={goal.status === 'reached'}
			>
				{statusLabel(goal.status)}
			</Badge>

			<div data-amounts class="@container mt-2 flex flex-wrap items-baseline gap-x-2">
				<span
					class="text-2xl font-semibold text-zinc-900 tabular-nums"
					style:font-size={currentSize}
				>
					{formatCents(goal.currentAmountCents, getLocale(), goal)}
				</span>
				<span class="text-sm whitespace-nowrap text-zinc-400">
					/ {formatCents(goal.targetAmountCents, getLocale(), goal)}
				</span>
			</div>

			<ProgressBar
				class="mt-3"
				percent={goal.progressPercent}
				tone={goal.status === 'reached' ? 'ok' : goal.status === 'behind' ? 'warning' : 'neutral'}
			/>
			<div class="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
				<span class="text-zinc-500">
					{m.savings_goal_progress_percent({ percent: goal.progressPercent })}
				</span>
				<span
					class="font-medium tabular-nums"
					class:text-emerald-700={delta.tone === 'positive'}
					class:text-amber-600={delta.tone === 'warning'}
					class:text-zinc-500={delta.tone === 'neutral'}
				>
					{delta.text}
				</span>
			</div>

			{#if goal.linkedAccount}
				<p class="mt-2 text-xs text-zinc-500">
					{m.savings_goal_linked_to({ account: goal.linkedAccount.name })}
				</p>
			{:else if goal.retypedAccountName}
				<p class="mt-2 text-xs text-amber-600">
					{m.savings_goal_retyped_notice({ account: goal.retypedAccountName })}
				</p>
			{:else if goal.linkStale}
				<p class="mt-2 text-xs text-amber-600">{m.savings_goal_unlinked_notice()}</p>
			{/if}
		</div>

		{#if targetDateObj && monthlyPaceCents !== null}
			<div class="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
				<div class="text-xs font-medium text-amber-900">{m.savings_goal_pace_title()}</div>
				<div class="mt-1 text-lg font-semibold text-amber-900 tabular-nums">
					{m.savings_goal_pace_per_month({
						amount: formatCents(monthlyPaceCents, getLocale(), goal)
					})}
				</div>
				<div class="mt-1 text-xs text-amber-700">
					{monthsRemaining === 1
						? m.savings_goal_deadline_months_remaining_one({
								date: formatDeadline(targetDateObj),
								count: monthsRemaining
							})
						: m.savings_goal_deadline_months_remaining_many({
								date: formatDeadline(targetDateObj),
								count: monthsRemaining
							})}
				</div>
			</div>
		{/if}

		<div>
			<div class="text-xs font-medium text-zinc-600">{m.savings_goal_history_title()}</div>
			{#if points.length > 0}
				<div class="mt-2">
					<ChartReader label={m.savings_goal_history_title()} marks={points}>
						{#snippet drawing(read)}
							{@const marked = read ?? latest}
							<div
								bind:clientWidth={chartWidth}
								style:height="{HEIGHT}px"
								class="overflow-hidden text-zinc-500"
							>
								<svg width={WIDTH} height={HEIGHT}>
									<defs>
										<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
											<stop offset="0%" stop-color="currentColor" stop-opacity="0.2" />
											<stop offset="100%" stop-color="currentColor" stop-opacity="0" />
										</linearGradient>
									</defs>
									<path d={areaPath} fill="url(#{gradientId})" stroke="none" />
									{#if read}
										<line x1={read.x} x2={read.x} y1="0" y2={HEIGHT} class="stroke-zinc-300" />
									{/if}
									<path
										d={linePath}
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linejoin="round"
									/>
									<circle
										cx={marked.x}
										cy={marked.y}
										r="5"
										fill="currentColor"
										stroke="var(--color-white)"
										stroke-width="2"
									/>
								</svg>
							</div>
						{/snippet}
						{#snippet card({ amount, day, change, delta })}
							<div class="font-semibold text-zinc-900 tabular-nums">{amount}</div>
							<div class="mt-0.5 text-zinc-500">{day}</div>
							{#if change}
								<div
									class="mt-0.5 tabular-nums {delta > 0
										? 'text-emerald-600'
										: delta < 0
											? 'text-rose-600'
											: 'text-zinc-500'}"
								>
									{change}
								</div>
							{/if}
						{/snippet}
					</ChartReader>
				</div>
			{:else}
				<p class="mt-2 text-xs text-zinc-400">{m.savings_goal_history_unavailable()}</p>
			{/if}
		</div>

		<div class="flex items-center justify-between border-t border-zinc-100 pt-3 text-sm">
			<TapLink onclick={onEdit}>{m.savings_goal_edit()}</TapLink>
			<TapLink onclick={onDelete} tone="danger">{m.savings_goal_delete()}</TapLink>
		</div>
	</div>
</Modal>

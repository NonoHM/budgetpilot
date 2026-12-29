import type { ProgressTone } from '$lib/components/ui/ProgressBar.svelte';
import type { PlanStanding } from '$lib/domain/payoffPlan';
import * as m from '$lib/paraglide/messages';

/** A plan's standing in words, the same on the account's card and on its page. */
export function planStatus(standing: PlanStanding): {
	label: string;
	tone: 'neutral' | 'success' | 'warning';
	bar: ProgressTone;
} {
	const { status, stale, end, monthsOff } = standing;
	const months = Math.abs(monthsOff);
	if (status === 'repaid') return { label: m.loan_repaid(), tone: 'success', bar: 'ok' };
	if (stale) return { label: m.plan_stale(), tone: 'neutral', bar: 'neutral' };
	if (status === 'late') {
		const label = !end
			? m.plan_never()
			: months === 0
				? m.savings_goal_status_behind()
				: months === 1
					? m.plan_late_one()
					: m.plan_late({ months });
		return { label, tone: 'warning', bar: 'warning' };
	}
	if (status === 'ahead') {
		const label = months === 1 ? m.plan_ahead_one() : m.plan_ahead({ months });
		return { label, tone: 'success', bar: 'ok' };
	}
	return { label: m.plan_on_track(), tone: 'success', bar: 'ok' };
}

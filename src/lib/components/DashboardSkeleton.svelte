<script lang="ts">
	// Full dashboard-page skeleton, shown only during a same-route client-side
	// navigation (period-selector change — see +page.svelte's isNavigatingDashboard).
	// Mirrors the real layout's shape under the figures, which stay (collapsed insights bar, then the
	// member's own blocks in their two columns, #1882) so nothing shifts once real data replaces it.
	import { cardBase } from '$lib/styles';
	import BlockGrid from '$lib/components/blocks/BlockGrid.svelte';
	import Skeleton from '$lib/components/ui/Skeleton.svelte';
	import {
		dashboardBlocks,
		type DashboardBlock,
		type DashboardLayout
	} from '$lib/domain/dashboardLayout';
	import * as m from '$lib/paraglide/messages';

	let { layout }: { layout: DashboardLayout } = $props();

	const pulse = 'skeleton-pulse rounded bg-zinc-200';
</script>

<div
	role="status"
	aria-label={m.dashboard_loading_aria()}
	class="mt-6 flex flex-col gap-6 lg:gap-8"
>
	<!-- Insights bar (collapsed shape) -->
	<div class="{cardBase} flex h-[52px] items-center px-5 lg:px-4">
		<div class="{pulse} h-3.5 w-40"></div>
	</div>

	<BlockGrid page={dashboardBlocks} {layout} block={ghost} />
</div>

{#snippet ghost(name: DashboardBlock)}
	{#if name === 'transactions'}
		<div class="{cardBase} p-5">
			<div class="{pulse} h-3.5 w-44"></div>
			<div class="mt-3.5 flex flex-col gap-1">
				<Skeleton />
				<Skeleton />
				<Skeleton />
			</div>
		</div>
	{:else if name === 'analysis'}
		<div class="{cardBase} flex h-[52px] items-center px-5 lg:px-4">
			<div class="{pulse} h-3.5 w-32"></div>
		</div>
	{:else if name === 'budgets' || name === 'goals'}
		<div class="{cardBase} p-5">
			<div class="{pulse} h-3.5 w-32"></div>
			<div class="mt-4 flex flex-col gap-4">
				{#each [0, 1] as _ (_)}
					<div>
						<div class="{pulse} h-2.5 w-20"></div>
						<div class="{pulse} mt-2 h-2 w-full rounded-full"></div>
					</div>
				{/each}
			</div>
		</div>
	{:else if name === 'bills'}
		<!-- Upcoming bills (see UpcomingBillsCard) — 3 ghost rows, never 5: we don't yet know the
			     real count, and announcing a volume the engine hasn't confirmed would be inventing
			     data (design A2), not just a mobile-space constraint. A footer ghost too: the real
			     card's footer is always ~60px tall, and skipping it here would make the column jump
			     once real data replaces the skeleton — exactly what this skeleton exists to prevent. -->
		<div class="{cardBase} p-5">
			<div class="{pulse} h-3.5 w-32"></div>
			<div class="mt-3.5 flex flex-col gap-3.5">
				{#each [0, 1, 2] as _ (_)}
					<div class="flex items-center gap-3">
						<div class="{pulse} h-8 w-8 shrink-0 rounded-full"></div>
						<div class="min-w-0 flex-1">
							<div class="{pulse} h-3 w-3/5"></div>
							<div class="{pulse} mt-1.5 h-2.5 w-2/5"></div>
						</div>
						<div class="{pulse} h-3 w-10 shrink-0"></div>
					</div>
				{/each}
			</div>
			<div class="mt-4 flex items-center justify-between gap-3 border-t border-zinc-100 pt-3">
				<div class="min-w-0">
					<div class="{pulse} h-2.5 w-28"></div>
					<div class="{pulse} mt-1.5 h-3.5 w-16"></div>
				</div>
				<div class="{pulse} h-3.5 w-24"></div>
			</div>
		</div>
	{:else if name === 'forecast'}
		<div class="{cardBase} p-5">
			<div class="{pulse} h-3.5 w-36"></div>
			<div class="mt-4 rounded-xl border border-zinc-200 p-3.5">
				<div class="{pulse} h-3 w-24"></div>
				<div class="{pulse} mt-2.5 h-2 w-full rounded-full"></div>
			</div>
		</div>
	{/if}
{/snippet}

<style>
	.skeleton-pulse {
		animation: skeleton-pulse 1.6s ease-in-out infinite;
	}

	@keyframes skeleton-pulse {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.55;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.skeleton-pulse {
			animation: none;
			opacity: 1;
		}
	}
</style>

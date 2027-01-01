<script lang="ts">
	import { enhance } from '$lib/forms/enhance';
	import Modal from './Modal.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import AlertBanner from './AlertBanner.svelte';
	import GoalStatusCard from './ui/GoalStatusCard.svelte';
	import IconButton from './ui/IconButton.svelte';
	import SeeAll from './ui/SeeAll.svelte';
	import TapLink from './ui/TapLink.svelte';
	import SavingsGoalForm from './SavingsGoalForm.svelte';
	import SavingsGoalDetailModal from './SavingsGoalDetailModal.svelte';
	import { money, sameDenomination, toInputValue, type Denomination } from '$lib/domain/money';
	import { SUMMARY_ROWS } from '$lib/domain/paging';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { SavingsGoalStatus } from '$lib/domain/savingsGoal';
	import * as m from '$lib/paraglide/messages';
	import { cardBase } from '$lib/styles';
	import Icon from './ui/Icon.svelte';

	export interface SavingsGoalListItem {
		id: string;
		name: string;
		targetAmountCents: number;
		currentAmountCents: number;
		/** The goal's pair: the edit form is filled in the unit the server reads it in (#1451). */
		currency: string;
		exponent: number;
		targetDate: string | null;
		progressPercent: number;
		status: SavingsGoalStatus;
		linkedAccount: { id: string; name: string } | null;
		linkStale: boolean;
		retypedAccountName: string | null;
		reachedAt: string | null;
		reachedBannerDismissedAt: string | null;
		createdAt: string;
		history: Array<{ capturedAt: string; balanceCents: number }>;
	}

	// Goals are amounts entered manually (declarative) or read live from a linked
	// NetWorthAccount — never re-derived from raw transactions.
	let {
		goals,
		linkableAccounts,
		error
	}: {
		goals: SavingsGoalListItem[];
		/** Every linkable account with its pair; each form offers only those in its goal's pair. */
		linkableAccounts: Array<{ id: string; name: string } & Denomination>;
		error?: string;
	} = $props();

	let expanded = $state(false);
	const visibleGoals = $derived(expanded ? goals : goals.slice(0, SUMMARY_ROWS));

	/** One banner for all of them, dismissed together (#1912). */
	const reached = $derived(
		goals.filter((goal) => goal.reachedAt !== null && goal.reachedBannerDismissedAt === null)
	);
	let dismissForm = $state<HTMLFormElement>();

	let showCreateModal = $state(false);
	let goalSubmitting = $state(false);
	let editingGoal = $state<SavingsGoalListItem | null>(null);
	let deletingGoal = $state<SavingsGoalListItem | null>(null);
	let viewingGoal = $state<SavingsGoalListItem | null>(null);
	let deleteSubmitting = $state(false);

	function toFormValues(goal: SavingsGoalListItem | null) {
		return {
			id: goal?.id,
			name: goal?.name ?? '',
			targetAmountEuros: goal ? formatInput(goal.targetAmountCents, goal) : '',
			trackingMode: (goal?.linkedAccount || goal?.linkStale ? 'linked' : 'manual') as
				'manual' | 'linked',
			netWorthAccountId: goal?.linkedAccount?.id ?? '',
			currentAmountEuros: goal ? formatInput(goal.currentAmountCents, goal) : '',
			targetDate: goal?.targetDate ? goal.targetDate.slice(0, 10) : '',
			// #1451: a new goal is written in the base; an existing one keeps its own pair.
			currency: (goal ?? baseDenomination()).currency
		};
	}

	/** The server refuses a link across pairs, so a form never offers one. */
	function linkableFor(denomination: Denomination) {
		return linkableAccounts.filter((account) => sameDenomination(account, denomination));
	}

	function formatInput(cents: number, goal: Denomination): string {
		return toInputValue(money(cents, goal.currency, goal.exponent), getLocale());
	}
</script>

<section class="{cardBase} p-5">
	<div class="flex items-center justify-between gap-3">
		<h2 class="text-lg font-bold text-zinc-950">{m.savings_goals_title()}</h2>
		<!-- -my-2.5 cancels TapLink's 44px tap-target height so the header row
		     keeps its text height (tap target itself is untouched). -->
		<span class="-my-2.5 hidden lg:block">
			<TapLink onclick={() => (showCreateModal = true)}>
				{m.savings_goals_new()}
			</TapLink>
		</span>
		<IconButton
			class="lg:hidden"
			label={m.savings_goals_new_aria()}
			onclick={() => (showCreateModal = true)}
		>
			<Icon name="add" class="h-5 w-5" />
		</IconButton>
	</div>

	{#if reached.length > 0}
		<form
			bind:this={dismissForm}
			method="POST"
			action="?/dismissSavingsGoalReachedBanner"
			class="hidden"
			use:enhance={() =>
				async ({ update }) => {
					await update();
				}}
		>
			{#each reached as goal (goal.id)}
				<input type="hidden" name="id" value={goal.id} />
			{/each}
		</form>
		<div class="mt-3">
			<AlertBanner
				variant="success"
				autoDismissMs={Infinity}
				onDismiss={() => dismissForm?.requestSubmit()}
			>
				{reached.length === 1
					? m.savings_goal_reached_banner({ name: reached[0].name })
					: m.savings_goals_reached_banner({ count: reached.length })}
			</AlertBanner>
		</div>
	{/if}

	{#if goals.length === 0}
		<p class="mt-4 text-sm text-zinc-500">{m.savings_goals_empty()}</p>
	{:else}
		<div id="savings-goals-list" class="mt-4 space-y-3">
			{#each visibleGoals as goal (goal.id)}
				<GoalStatusCard
					name={goal.name}
					currentAmountCents={goal.currentAmountCents}
					targetAmountCents={goal.targetAmountCents}
					progressPercent={goal.progressPercent}
					status={goal.status}
					denomination={goal}
					onclick={() => (viewingGoal = goal)}
				/>
			{/each}
		</div>
		{#if goals.length > SUMMARY_ROWS}
			<SeeAll class="mt-1" count={goals.length} bind:all={expanded} controls="savings-goals-list" />
		{/if}
	{/if}
</section>

{#if showCreateModal}
	<Modal
		open={true}
		title={m.savings_goal_modal_create_title()}
		variant="compact"
		busy={goalSubmitting}
		onClose={() => (showCreateModal = false)}
	>
		<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.savings_goal_modal_create_title()}
		</p>
		<SavingsGoalForm
			action="?/createSavingsGoal"
			values={toFormValues(null)}
			linkableAccounts={linkableFor(baseDenomination())}
			{error}
			bind:submitting={goalSubmitting}
			onCancel={() => (showCreateModal = false)}
			onSuccess={() => (showCreateModal = false)}
		/>
	</Modal>
{/if}

{#if editingGoal}
	<Modal
		open={true}
		title={m.savings_goal_modal_update_title()}
		variant="compact"
		busy={goalSubmitting}
		onClose={() => (editingGoal = null)}
	>
		<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.savings_goal_modal_update_title()}
		</p>
		<SavingsGoalForm
			action="?/updateSavingsGoal"
			values={toFormValues(editingGoal)}
			linkableAccounts={linkableFor(editingGoal)}
			{error}
			bind:submitting={goalSubmitting}
			onCancel={() => (editingGoal = null)}
			onSuccess={() => (editingGoal = null)}
		/>
	</Modal>
{/if}

{#if viewingGoal}
	<SavingsGoalDetailModal
		goal={viewingGoal}
		onClose={() => (viewingGoal = null)}
		onEdit={() => {
			editingGoal = viewingGoal;
			viewingGoal = null;
		}}
		onDelete={() => {
			deletingGoal = viewingGoal;
			viewingGoal = null;
		}}
	/>
{/if}

{#if deletingGoal}
	<form
		method="POST"
		action="?/deleteSavingsGoal"
		use:enhance={() => {
			deleteSubmitting = true;
			return async ({ result, update }) => {
				await update();
				deleteSubmitting = false;
				if (result.type === 'success') deletingGoal = null;
			};
		}}
	>
		<input type="hidden" name="id" value={deletingGoal.id} />
		<ConfirmDialog
			open={true}
			title={m.savings_goal_delete_confirm_title({ name: deletingGoal.name })}
			confirmLabel={m.common_delete()}
			tone="danger"
			confirmLoading={deleteSubmitting}
			onClose={() => (deletingGoal = null)}
		>
			<p class="text-sm text-zinc-600">{m.savings_goal_delete_confirm_body()}</p>
			{#if error}
				<p class="mt-2 text-sm text-negative">{error}</p>
			{/if}
		</ConfirmDialog>
	</form>
{/if}

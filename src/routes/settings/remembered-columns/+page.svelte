<script lang="ts">
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { MAPPING_ROLES, type MappingRole } from '$lib/domain/mappingRoles';
	import { shownCount } from '$lib/domain/paging';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	/**
	 * The remembered column correspondances (#326). A cap with no way to free a row would be a
	 * permanent block: the refusal that enforces it, on the import page, leads here.
	 */
	let { data, form }: PageProps = $props();

	type Mapping = PageProps['data']['columnMappings'][number];

	const locale = getLocale();
	const day = (date: Date) => formatShortDate(date.toISOString().slice(0, 10), locale);
	const total = $derived(data.paging.total);
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	const countLine = $derived.by(() => {
		const count = shownCount(data.paging, locale);
		if (narrowed)
			return total === 1
				? m.settings_mappings_found_one({ count })
				: m.settings_mappings_found_many({ count });
		return total === 1
			? m.settings_mappings_count_one({ count, max: data.cap })
			: m.settings_mappings_count({ count, max: data.cap });
	});
	const columnsOf = ({ columnCount: count }: Mapping) =>
		count === 1
			? m.settings_mappings_columns_one({ count })
			: m.settings_mappings_columns({ count });
	const used = ({ useCount: count }: Mapping) =>
		count === 1 ? m.settings_mappings_used_one({ count }) : m.settings_mappings_used({ count });
	const batches = (count: number) =>
		count === 1
			? m.settings_mappings_confirm_batches_one({ count })
			: m.settings_mappings_confirm_batches({ count });

	const ROLES: Record<MappingRole, () => string> = {
		date: m.import_columns_role_date,
		label: m.import_columns_role_label,
		amount: m.import_columns_role_amount,
		category: m.import_columns_role_category
	};
	/** Each role with the column that carries it: by its name, or by its rank when it has none. */
	const carried = ({ columns, indices }: Mapping) =>
		MAPPING_ROLES.flatMap((role) => {
			const index = indices[role];
			const column =
				columns[role] ??
				(index === undefined
					? undefined
					: m.settings_mappings_column_position({ index: index + 1 }));
			return column ? [{ role: ROLES[role](), column }] : [];
		});
	/** All of them: two banks often share one or two. */
	const nameOf = (mapping: Mapping) =>
		carried(mapping)
			.map(({ column }) => column)
			.join(', ');

	let forgetting = $state<Mapping | null>(null);
	const dialog = new ReauthDialog(
		() => 'columnMappingError',
		() => (forgetting = null)
	);
</script>

<svelte:head>
	<title>{m.settings_mappings_heading()} · BudgetPilot</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/remembered-columns" />
		<div class="flex items-center">
			<h1 class={pageTitle}>{m.settings_mappings_heading()}</h1>
			<InfoTip text={m.settings_mappings_info()} />
		</div>
		{#if form && 'columnMappingSuccess' in form}
			{#key form}
				<AlertBanner variant="success">{form.columnMappingSuccess}</AlertBanner>
			{/key}
		{/if}

		{#if total === 0 && !narrowed}
			<EmptyState
				title={m.settings_mappings_empty_title()}
				description={m.settings_mappings_empty()}
			/>
		{:else}
			<LongList paging={data.paging} count={countLine} search={m.settings_mappings_search()}>
				<ul class="{cardBase} divide-y divide-zinc-100">
					{#each data.columnMappings as mapping (mapping.id)}
						<li class="flex items-center justify-between gap-3 px-4 py-3 lg:px-5">
							<div class="min-w-0">
								{#if mapping.matchBy === 'position'}
									<!-- It has no name to show, and reads the wrong columns if the bank moves them: the
									     row says which kind it is, and the icon what that costs. -->
									<p class="-my-1.5 flex items-center">
										<Badge tone="warning">{m.settings_mappings_by_position()}</Badge>
										<InfoTip text={m.settings_mappings_by_position_note()} />
									</p>
								{/if}
								<ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
									{#each carried(mapping) as { role, column } (role)}
										<li class="min-w-0 wrap-anywhere">
											<span class="text-xs text-zinc-500">{role}</span>
											<span class="font-medium text-zinc-900">{column}</span>
										</li>
									{/each}
								</ul>
								<p class="mt-1 text-xs text-zinc-500">
									<span class="hidden lg:inline">
										{`${columnsOf(mapping)} · `}
									</span>{m.settings_mappings_remembered_on({
										date: day(mapping.createdAt)
									})} · {used(mapping)}
								</p>
							</div>
							<Button
								variant="ghost"
								size="field"
								class="-mr-2 shrink-0"
								aria-label={m.settings_mappings_forget_aria({ name: nameOf(mapping) })}
								onclick={() => (forgetting = mapping)}
							>
								{m.settings_mappings_forget()}
							</Button>
						</li>
					{/each}
				</ul>
			</LongList>
		{/if}
	</section>
</main>

<!-- The body says what forgetting takes from PAST imports, which a member cannot guess: the
     transactions stay, and a row of /imports stops offering « Voir les colonnes ». -->
<form
	bind:this={dialog.formEl}
	method="POST"
	action={actionHere(page.url, 'deleteColumnMapping')}
	use:enhance={dialog.submit}
>
	<input type="hidden" name="id" value={forgetting?.id ?? ''} />
	<ConfirmDialog
		open={forgetting !== null}
		title={m.settings_mappings_confirm_title()}
		confirmLabel={m.settings_mappings_confirm_action()}
		tone="danger"
		phase={dialog.phase}
		error={dialog.error}
		onClose={dialog.close}
	>
		{#if forgetting}
			<p class="mb-2 text-sm font-medium wrap-anywhere text-zinc-900">{nameOf(forgetting)}</p>
		{/if}
		<p class="text-sm text-zinc-600">{m.settings_mappings_confirm_body()}</p>
		{#if forgetting && forgetting.importBatchCount > 0}
			<p class="mt-2 text-sm text-zinc-600">{batches(forgetting.importBatchCount)}</p>
		{/if}
	</ConfirmDialog>
</form>

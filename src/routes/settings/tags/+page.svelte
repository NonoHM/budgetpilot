<script lang="ts">
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import ColorSwatchGroup from '$lib/components/ui/ColorSwatchGroup.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import RowActions from '$lib/components/ui/RowActions.svelte';
	import { tagColorBgClass } from '$lib/domain/colors';
	import { shownCount } from '$lib/domain/paging';
	import { MAX_TAG_NAME_LENGTH, TAG_COLOR_TOKENS } from '$lib/domain/tags';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, inputBase, pageShell, pageTitle, transitionHover } from '$lib/styles';
	import type { PageProps } from './$types';

	/** The member's tags (#1909). No way to create one here: that is done by typing it on a transaction. */
	let { data, form }: PageProps = $props();

	type Tag = PageProps['data']['tags'][number];

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);
	const total = $derived(data.paging.total);
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	const countLine = $derived(
		total === 1
			? m.tags_picker_result_count_one({ n: 1 })
			: m.tags_picker_result_count_many({ n: shownCount(data.paging, locale) })
	);
	const usedBy = ({ transactionCount: count }: Tag) =>
		count === 1
			? m.tags_tx_count_one({ count })
			: m.tags_tx_count_many({ count: number.format(count) });

	// The accessible name of a colour is its token capitalised: TAG_COLOR_TOKENS is the only place
	// the names are written down.
	const swatches = TAG_COLOR_TOKENS.map((token) => ({
		value: token,
		label: token.charAt(0).toUpperCase() + token.slice(1),
		class: tagColorBgClass(token)
	}));

	let editing = $state<Tag | null>(null);
	/** What the dialog holds. Never null: a saved form is reset after its dialog closed. */
	let draft = $state({ name: '', colorToken: '' });
	let deleting = $state<Tag | null>(null);
	function edit(tag: Tag) {
		draft = { name: tag.name, colorToken: tag.colorToken };
		editing = tag;
	}
	const editDialog = new ReauthDialog(
		() => 'tagsError',
		() => (editing = null)
	);
	const deleteDialog = new ReauthDialog(
		() => 'tagsError',
		() => (deleting = null)
	);

	const columns: DataColumn<Tag>[] = [
		{ key: 'name', label: m.tags_filter_dimension(), cell: nameCell },
		{
			key: 'transactions',
			label: m.categories_table_transactions(),
			cell: transactionsCell,
			width: 'w-36',
			end: true
		},
		{
			key: 'actions',
			label: m.admin_table_actions(),
			cell: actionsCell,
			width: 'w-32',
			end: true,
			titleHidden: true
		}
	];
	/** The mouse opens the row from anywhere on it; the keyboard has the button on the name. */
	const openFromRow = (tag: Tag) => (event: MouseEvent) => {
		if ((event.target as Element).closest('button') || getSelection()?.isCollapsed === false)
			return;
		edit(tag);
	};
</script>

<svelte:head>
	<title>{m.tags_settings_heading()} · BudgetPilot</title>
</svelte:head>

<!-- Not `TagChips`: it is a list with a name of its own, which inside a button hides the tag's. -->
{#snippet chip(tag: Tag)}
	<span class="flex min-w-0 items-center gap-2 text-sm font-medium text-zinc-900">
		<span
			class="h-2.5 w-2.5 shrink-0 rounded-full {tagColorBgClass(tag.colorToken)}"
			aria-hidden="true"
		></span>
		<span class="truncate">{tag.name}</span>
	</span>
{/snippet}
{#snippet nameCell(tag: Tag)}
	<button
		type="button"
		aria-haspopup="dialog"
		title={tag.name}
		class="-mx-2 -my-3 flex h-11 max-w-full min-w-0 items-center rounded-lg px-2 text-left focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
		onclick={() => edit(tag)}
	>
		{@render chip(tag)}
	</button>
{/snippet}
{#snippet transactionsCell({ transactionCount }: Tag)}
	<span class="text-zinc-500 tabular-nums">{number.format(transactionCount)}</span>
{/snippet}
{#snippet actionsCell(tag: Tag)}
	<RowActions
		name={tag.name}
		actions={[
			{ label: m.common_edit(), icon: 'edit', onSelect: () => edit(tag) },
			{ label: m.common_delete(), icon: 'delete', onSelect: () => (deleting = tag) }
		]}
	/>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/tags" />
		<div class="flex items-center">
			<h1 class={pageTitle}>{m.tags_settings_heading()}</h1>
			<InfoTip text={m.tags_settings_info()} />
		</div>
		{#if form && 'tagsSuccess' in form}
			{#key form}
				<AlertBanner variant="success">{form.tagsSuccess}</AlertBanner>
			{/key}
		{/if}

		{#if total === 0 && !narrowed}
			<EmptyState title={m.tags_settings_empty_title()} description={m.tags_settings_empty()} />
		{:else}
			<LongList paging={data.paging} count={countLine} search={m.tags_search()}>
				<ul class="space-y-2 lg:hidden">
					{#each data.tags as tag (tag.id)}
						<li>
							<ListCard
								onOpen={() => edit(tag)}
								menuLabel={m.common_actions_for({ name: tag.name })}
								menuItems={[
									{ label: m.common_edit(), onSelect: () => edit(tag) },
									{ label: m.common_delete(), danger: true, onSelect: () => (deleting = tag) }
								]}
							>
								{@render chip(tag)}
								<span class="mt-1 block text-[12.5px] text-zinc-500">{usedBy(tag)}</span>
							</ListCard>
						</li>
					{/each}
				</ul>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<DataTable
						{columns}
						rows={data.tags}
						row={(tag) => ({
							class: `cursor-pointer hover:bg-zinc-50 ${transitionHover}`,
							onclick: openFromRow(tag)
						})}
					/>
				</div>
			</LongList>
		{/if}
	</section>
</main>

<form
	bind:this={editDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'editTag')}
	oninput={editDialog.resume}
	use:enhance={editDialog.submit}
>
	<input type="hidden" name="id" value={editing?.id ?? ''} />
	<ConfirmDialog
		open={editing !== null}
		title={m.tags_edit_title()}
		icon="edit"
		confirmLabel={m.common_save()}
		phase={editDialog.phase}
		error={editDialog.error}
		startInField
		onClose={editDialog.close}
	>
		{#if editing}
			<div class="space-y-4 text-left">
				<label class="grid gap-1 text-sm font-medium text-zinc-700">
					{m.categories_name_label()}
					<input
						type="text"
						name="newName"
						maxlength={MAX_TAG_NAME_LENGTH}
						required
						autocomplete="off"
						bind:value={draft.name}
						class={inputBase}
					/>
				</label>
				<div class="grid gap-3">
					<span id="tag-colour" class="text-sm font-medium text-zinc-700">
						{m.tags_edit_color()}
					</span>
					<ColorSwatchGroup
						name="colorToken"
						options={swatches}
						bind:selected={draft.colorToken}
						ariaLabelledby="tag-colour"
					/>
				</div>
			</div>
		{/if}
	</ConfirmDialog>
</form>

<form
	bind:this={deleteDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'deleteTag')}
	use:enhance={deleteDialog.submit}
>
	<input type="hidden" name="id" value={deleting?.id ?? ''} />
	<ConfirmDialog
		open={deleting !== null}
		title={m.tags_delete_confirm_title({ name: deleting?.name ?? '' })}
		confirmLabel={m.common_delete()}
		tone="danger"
		phase={deleteDialog.phase}
		error={deleteDialog.error}
		onClose={deleteDialog.close}
	>
		{#if deleting && deleting.transactionCount > 0}
			<OutcomeList rows={[{ what: usedBy(deleting), becomes: m.tags_delete_outcome_removed() }]} />
		{:else}
			<p class="text-sm text-zinc-600">{m.tags_delete_confirm_irreversible()}</p>
		{/if}
	</ConfirmDialog>
</form>

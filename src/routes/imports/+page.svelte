<script lang="ts">
	import {
		headerAction,
		headerActionPair,
		headerActions,
		cardBase,
		pageShell,
		pageTitle,
		transitionHover
	} from '$lib/styles';
	import { enhance } from '$lib/forms/enhance';
	import { goto, invalidateAll } from '$app/navigation';
	import { isOpening } from '$lib/navigation/isOpening';
	import ImportCardSkeleton from '$lib/components/import/ImportCardSkeleton.svelte';
	import { createDelayedFlag } from '$lib/delayedFlag.svelte';
	import { resolve } from '$app/paths';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import type { ActionData, PageData } from './$types';
	import ImportDeleteButton from '$lib/components/import/ImportDeleteButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { formatDayAndMonth } from '$lib/domain/dateFormat';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { importTimestamp } from '$lib/i18n/importTimestamp';
	import { lockedRowsOutcome } from '$lib/i18n/statementLock';
	import { formatCents } from '$lib/money/display';
	import { importProfileLabel } from '$lib/domain/importProfileLabel';
	import type { CollidingBatchView } from '$lib/domain/importCollision';
	import Icon from '$lib/components/ui/Icon.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import { navigating, page } from '$app/state';
	import { IMPORT_SORT } from '$lib/domain/importSort';
	import { shownCount } from '$lib/domain/paging';
	import { parseTableSort, pressedSort, sortParam } from '$lib/domain/tableSort';
	import { actionHere, listHref } from '$lib/navigation/listAddress';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const collisionPair = $derived(data.collisions[0] ?? null);
	const otherCollisions = $derived(Math.max(0, data.collisions.length - 1));

	type Batch = PageData['batches'][number];

	const searched = $derived(Boolean(page.url.searchParams.get('q')));
	const sort = $derived(parseTableSort(page.url.searchParams.get('sort'), IMPORT_SORT));
	const number = new Intl.NumberFormat(getLocale());
	const countLine = $derived(
		data.paging.total === 1
			? m.imports_count_one({ count: 1 })
			: m.imports_count_many({ count: shownCount(data.paging, getLocale()) })
	);
	const ORDERS = [
		{ value: '', label: m.imports_sort_newest() },
		{ value: 'date:asc', label: m.imports_sort_oldest() },
		{ value: 'file:asc', label: m.imports_sort_file() },
		{ value: 'file:desc', label: m.imports_sort_file_desc() }
	];
	const figure = { width: 'w-24', end: true };
	const columns: DataColumn<Batch>[] = [
		{ key: 'date', label: m.imports_table_date(), cell: dateCell, width: 'w-44' },
		{ key: 'file', label: m.imports_table_file(), cell: fileCell },
		{ key: 'read', label: m.imports_table_read(), cell: readCell, ...figure },
		{ key: 'imported', label: m.imports_table_imported(), cell: importedCell, ...figure },
		{ key: 'duplicates', label: m.imports_table_duplicates(), cell: duplicatesCell, ...figure },
		{ key: 'invalid', label: m.imports_table_invalid(), cell: invalidCell, ...figure },
		{
			key: 'actions',
			label: m.imports_table_actions(),
			cell: actionsCell,
			width: 'w-40',
			end: true,
			titleHidden: true
		}
	];

	/**
	 * The import the confirmation is about to destroy, named by the one attribute two candidates do
	 * not share.
	 *
	 * `createdAt` is here for the title. After a correction `/imports` holds two rows agreeing on
	 * file name, profile, period and all four counts, because that is what a re-import of the same
	 * statement produces, and the withheld case of the replace leaves exactly that pair behind on
	 * purpose. A confirmation naming the file name would state an identity both satisfy while
	 * calling itself irreversible.
	 */
	let pendingCancel = $state<{
		id: string;
		fileName: string | null;
		/**
		 * #652: the dialog branches on the LIVE row count (`_count.transactions`, sent down as
		 * `transactionCount`), never on the stored counter. Since D3 the page's `importedRows` is
		 * that same live count, both read through `importedCount.ts`: the stored
		 * `ImportBatch.importedRows` can say 0 over rows the delete is about to destroy (a lost
		 * connection, a batch damaged before D3, a restore), and this dialog once told a user
		 * "this import created no transactions" while about to destroy real ones.
		 */
		transactionCount: number;
		/** How many of them a checked statement covers (#187). */
		lockedRows: number;
		createdAt: string;
	} | null>(null);
	/**
	 * The three times of the delete (Planche 5f), and the rule that governs them is one sentence: the
	 * modal does not close on the press, it closes on the answer.
	 *
	 * A dialog that closes on the press moves the answer out of the screen where the finger was and
	 * where the focus is. The row is still there, nothing has changed, and it reads exactly like a
	 * press that did nothing, which is the defect this wave exists to remove arriving AFTER the press
	 * instead of during it.
	 *
	 * TWO FAILURE CLASSES, and they are told apart by their ACTION and not only by their sentence.
	 * The server answered and refused: nothing was removed, so retrying is the right offer. Nothing
	 * answered at all: the deletion may have gone through, so the offer is to refresh the list,
	 * because retrying an irreversible action blind is the worst advice a banner can give.
	 *
	 * A THIRD CLASS THE PLATE DESCRIBES IS NOT BUILT, and that is a finding rather than an omission.
	 * The delete plate's 2k models a permanent business refusal (« import verrouillé, droits
	 * insuffisants ») whose destructive button DISAPPEARS. No route produces it: `deleteImportBatch`
	 * answers 404 for a batch that is not this user's and 500 for a database failure, and there is no
	 * locked-import rule anywhere. Building it would be a branch nothing can reach, which is the
	 * shape this repository checks for by name.
	 */
	let deletePhase = $state<'idle' | 'busy' | 'error'>('idle');
	let deleteFailure = $state<'refused' | 'noAnswer' | null>(null);

	/** 20 s, from the plate: past it the answer is not late, it is absent. */
	const DELETE_NO_ANSWER_MS = 20_000;
	let noAnswerTimer: ReturnType<typeof setTimeout> | null = null;

	function clearNoAnswerTimer() {
		if (noAnswerTimer !== null) {
			clearTimeout(noAnswerTimer);
			noAnswerTimer = null;
		}
	}

	function closeCancelDialog() {
		clearNoAnswerTimer();
		pendingCancel = null;
		deletePhase = 'idle';
		deleteFailure = null;
	}

	const deleteError = $derived(
		deleteFailure === null
			? undefined
			: deleteFailure === 'noAnswer'
				? {
						message: m.imports_delete_no_answer_message(),
						actionLabel: m.imports_delete_no_answer_action(),
						onAction: () => void invalidateAll().then(closeCancelDialog)
					}
				: {
						message: m.imports_delete_failed_message(),
						actionLabel: m.imports_delete_failed_action(),
						onAction: () => {
							deletePhase = 'idle';
							deleteFailure = null;
							cancelFormEl?.requestSubmit();
						}
					}
	);

	let cancelFormEl = $state<HTMLFormElement | null>(null);

	/**
	 * Brique 9's skeleton, at the destination Planche 5f moves it to.
	 *
	 * `/imports` on arrival is a server WRITE followed by a list re-read, two round trips one of
	 * which writes the rows, so the 300 ms threshold is crossed even on a fast network. That is why
	 * the plate calls this the place it was really missing, and why the designation screen, whose
	 * cards exist because the file is already in memory, could never show one.
	 *
	 * Scoped to this route, following the pattern `/` and `/upcoming-bills` already use: navigating
	 * away from this page must not paint a skeleton over the page being left. And to the return from
	 * a delete: a search, a sort or another page keeps the list, whose field is still typed in.
	 */
	const listLoading = createDelayedFlag();
	$effect(() => {
		listLoading.set(isOpening('/imports') && navigating.to!.url.searchParams.has('cancelled'));
	});
	$effect(() => () => listLoading.destroy());
	// The no-answer timer follows the same discipline as the skeleton's, and it was the one timer in
	// this file that did not. Navigating away with a delete still in flight left it armed to fire
	// twenty seconds later into state nothing was reading.
	$effect(() => () => clearNoAnswerTimer());

	/**
	 * The timestamp this page identifies an import BY, to the second. The function is shared
	 * (`$lib/i18n/importTimestamp.ts`, where the measurement behind « to the second » lives) because
	 * the write-failure banner on both import doors names the import to delete with it, and the
	 * user compares that name with this row.
	 */
	const formatDate = importTimestamp;

	// A day has no time zone: read in the browser's own, west of Greenwich it would be the day before.
	const long = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long', timeZone: 'UTC' });
	const formatDateOnly = (iso: string): string => long.format(new Date(iso));

	/** « June 1 – 30, 2026 », one date when a side is unknown, nothing without any. */
	function periodOf({ periodStart, periodEnd }: Batch): string {
		const [from, to] = [periodStart ?? periodEnd, periodEnd ?? periodStart];
		return from && to ? long.formatRange(new Date(from), new Date(to)) : '';
	}

	const askToDelete = (batch: Batch) =>
		(pendingCancel = {
			id: batch.id,
			fileName: batch.fileName,
			transactionCount: batch.transactionCount,
			lockedRows: batch.lockedRows,
			createdAt: batch.createdAt
		});

	/**
	 * The two imports named, with the figures that make them look alike.
	 *
	 * Named rather than resolved. For an import already written the certainty the pre-write check has
	 * is gone: its fingerprints cannot be recomputed, so « the same statement twice » and « two
	 * statements that happen to agree on all three figures » are no longer distinguishable from here.
	 * The copy says « peut-être » because that is what is known, and the banner's job is to make the
	 * pair findable rather than to decide for the user. Each import already links to its own
	 * transactions from its row below, which is where a comparison actually happens.
	 */
	function collisionFigures(batch: CollidingBatchView): string {
		return m.imports_collision_figures({
			count: batch.transactionCount,
			debit: formatCents(batch.debitCents, undefined, batch.denomination),
			credit: formatCents(batch.creditCents, undefined, batch.denomination),
			from: batch.periodStart ? formatDateOnly(batch.periodStart) : '',
			to: batch.periodEnd ? formatDateOnly(batch.periodEnd) : ''
		});
	}

	/** What deleting an import takes with it. Read from the live count, never the stored one (#652). */
	function deleteOutcomes(count: number, locked: number) {
		return [
			count > 1
				? {
						what: m.imports_delete_tx_many({ count }),
						becomes: m.outcome_transactions_deleted_many()
					}
				: { what: m.imports_delete_tx_one(), becomes: m.outcome_transactions_deleted_one() },
			...lockedRowsOutcome(locked),
			{ what: m.imports_delete_work(), becomes: m.imports_delete_work_becomes() }
		];
	}

	/**
	 * « Correspondance mémorisée le 12 juillet, utilisée 4 fois. »
	 *
	 * The plate writes the date as day and month with no year, and that is a choice rather than an
	 * omission: the sentence exists to let a user place the memorisation against their own memory of
	 * using the application, not to date a record.
	 */
	function memorisedSentence(mapping: { memorisedAt: string; useCount: number }): string {
		const date = formatDayAndMonth(mapping.memorisedAt, getLocale());
		return mapping.useCount === 1
			? m.import_columns_memorised_one({ date, count: mapping.useCount })
			: m.import_columns_memorised_many({ date, count: mapping.useCount });
	}
</script>

<!-- One line whatever the name: the pill's height is fixed, so a wrapped name spilled out of it. -->
{#snippet accountPill(name: string)}
	<Badge tone="neutral" class="max-w-40">
		<span class="truncate" title={name}>{name}</span>
	</Badge>
{/snippet}

<!--
	The plate's §3.7 block: a check glyph, `Colonnes reconnues`, the memorisation sentence, and a
	TapLink that opens the recap. Drawn under the file, in both chromes.

	It is the ONLY thing standing between a wrong designation and a permanent one. A correspondance
	that named the wrong column imports every row of every file with nothing invalid, so no count is
	wrong and no banner appears; without this the user has no route back to the four rows at all, and
	the mistake repeats unattended on every statement of that shape.

	The check glyph is BLACK, not green (§8): it is the state of a condition, not the result of an
	action, and this screen carries no tinted surface.
-->
{#snippet recognisedColumns(batchId: string, mapping: { memorisedAt: string; useCount: number })}
	<div class="flex items-start gap-2">
		<Icon name="check" class="mt-0.5 h-4 w-4 shrink-0 text-zinc-900" />
		<div class="min-w-0">
			<p class="text-[13.5px] font-semibold text-zinc-900">{m.import_columns_recognised()}</p>
			<p class="text-[12.5px] text-zinc-500">{memorisedSentence(mapping)}</p>
			<a
				href={resolve('/imports/[batchId]/columns', { batchId })}
				class="flex min-h-[44px] items-center text-[13.5px] font-semibold text-zinc-600 hover:text-zinc-900"
			>
				{m.import_columns_view()}
			</a>
		</div>
	</div>
{/snippet}

<!--
	Two imports that look like the same statement, surfaced on the page that lists them.

	A banner above the history rather than a badge on a row, because the finding is about a PAIR and
	a row cannot express one.

	`AlertBanner` (brique 8) rather than a surface built here. The first draft of this block was a
	bordered `<section>` with its own heading and five paragraphs, which is a seventeenth pattern for
	a job the referential already has a piece for, on the one page that owns page-level messages.

	`warning` and not `info`, decided from AlertBanner's own rule: info « carries no judgement »
	and is for a banner that merely offers a choice. This is not an offer. Something in the user's
	data is probably wrong and they are the only one who can settle it.

	AlertBanner's root is a `<p>`, so every line here is phrasing content. `<strong>` and
	`<span class="block">` rather than headings and paragraphs, which would be invalid inside it.

	No « Supprimer » button. Deleting an import takes its transactions, and with them, by cascade,
	every répartition and every étiquette added since. Offering that as the one-tap answer to a
	finding the app is explicitly unsure about is the class of destructive shortcut this codebase has
	spent a fortnight removing. The way out is the row's own Supprimer, which now states that cost.
-->
{#snippet collisionNotice()}
	{#if collisionPair}
		<AlertBanner variant="warning">
			<strong class="block font-semibold">{m.imports_collision_title()}</strong>
			<span class="mt-1 block font-normal">
				{m.imports_collision_body({
					first: collisionPair.first.fileName ?? m.imports_default_file_name(),
					second: collisionPair.second.fileName ?? m.imports_default_file_name()
				})}
			</span>
			<span class="mt-0.5 block text-xs font-normal">{collisionFigures(collisionPair.first)}</span>
			<span class="mt-2 block font-semibold">{m.imports_collision_consequence()}</span>
			<span class="mt-0.5 block text-xs font-normal">{m.imports_collision_advice()}</span>
			{#if otherCollisions > 0}
				<span class="mt-2 block text-xs font-normal">
					{otherCollisions === 1
						? m.imports_collision_more_one({ count: otherCollisions })
						: m.imports_collision_more_many({ count: otherCollisions })}
				</span>
			{/if}
			{#if data.repeated || searched || data.paging.hasNext || data.paging.hasPrevious}
				<!-- Both are this page's own address. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -->
				<a
					href={data.repeated ? listHref(page.url, { repeated: '' }) : '/imports?repeated=1'}
					class="mt-1 inline-flex min-h-11 items-center underline"
				>
					{data.repeated ? m.imports_collision_all() : m.imports_collision_only()}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/if}
		</AlertBanner>
	{/if}
{/snippet}

{#snippet dateCell(batch: Batch)}
	<span class="text-zinc-600" title={batch.createdAt}>{formatDate(batch.createdAt)}</span>
{/snippet}
{#snippet fileCell(batch: Batch)}
	<p class="truncate font-medium" title={batch.fileName}>
		{batch.fileName ?? m.imports_default_file_name()}
	</p>
	<p class="mt-0.5 text-[12.5px] text-zinc-500">
		{[importProfileLabel(batch.profile), periodOf(batch)].filter(Boolean).join(' · ')}
	</p>
	<!-- Which account these rows went into. Absent, not « none », on an import made before that was
	     recorded: an empty pill would be a claim about where they went. -->
	{#if batch.accountName}
		<div class="mt-1" data-testid="import-account-pill">
			{@render accountPill(batch.accountName)}
		</div>
	{/if}
	{#if batch.columnMapping}
		<div class="mt-1">{@render recognisedColumns(batch.id, batch.columnMapping)}</div>
	{/if}
{/snippet}
{#snippet figureCell(value: number, tone: string)}
	<span class="tabular-nums {value > 0 ? tone : 'text-zinc-500'}">{number.format(value)}</span>
{/snippet}
{#snippet readCell({ rowCount }: Batch)}{@render figureCell(rowCount, 'text-zinc-700')}{/snippet}
{#snippet importedCell({ importedRows }: Batch)}
	{@render figureCell(importedRows, 'text-zinc-700')}
{/snippet}
{#snippet duplicatesCell({ duplicateRows }: Batch)}
	{@render figureCell(duplicateRows, 'text-amber-600')}
{/snippet}
{#snippet invalidCell({ invalidRows }: Batch)}
	{@render figureCell(invalidRows, 'text-rose-600')}
{/snippet}
{#snippet actionsCell(batch: Batch)}
	<div class="-my-1.5 flex items-center justify-end gap-2">
		<Button
			variant="secondary"
			size="sm"
			href={resolve(`/transactions?importBatch=${batch.id}` as `/transactions?${string}`)}
		>
			{m.imports_view()}
		</Button>
		<ImportDeleteButton namedAt={formatDate(batch.createdAt)} onPress={() => askToDelete(batch)} />
	</div>
{/snippet}

<svelte:head>
	<title>{m.imports_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-7xl space-y-6">
		<!-- Header -->
		<div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
			<div>
				<h1 class={pageTitle}>{m.imports_heading()}</h1>
				<p class="mt-0.5 text-sm text-zinc-500">
					{m.imports_subtitle()}
				</p>
			</div>
			<!-- Stacks by width, never by the words (owner 2026-12-05): a wrapping row put « New
			     import » beside the links in English and under them in French. -->
			<div data-header-actions class={headerActions}>
				<Button href="/import" class="{headerAction} lg:order-last">
					{m.imports_new()}
				</Button>
				<div class={headerActionPair}>
					<Button href={resolve('/transactions')} variant="secondary" class={headerAction}>
						{m.imports_transactions_link()}
					</Button>
					<Button
						href={resolve('/imports/bank-connections')}
						variant="secondary"
						class={headerAction}
					>
						{m.bank_connections_heading()}
					</Button>
				</div>
			</div>
		</div>

		{#if data.cancelled}
			<!--
				« Import supprimé », not « Import annulé ». A label naming something other than what it
				labels, and this one said the wrong thing about an irreversible act: nothing was
				cancelled, an import was deleted, and every other control on this path already says
				« Supprimer ». An action keeps the same name through the whole flow, so the button that
				says Supprimer produces a message that says supprimé.

				The route keeps `?/cancel` and `?cancelled=1`: those are internal names, and renaming
				them is a change to an address for the sake of a caption.
			-->
			<AlertBanner variant="success">{m.imports_deleted_notice()}</AlertBanner>
		{/if}
		{@render collisionNotice()}
		<!-- Gated to skip while the cancel-import ConfirmDialog is open: it already shows its own
		     contextual AlertBanner for the same form.error — without this, both would mount
		     role="alert" simultaneously for the same message, double-announcing it to screen
		     readers. -->
		{#if form?.error && !pendingCancel}
			<AlertBanner variant="error">{form.error}</AlertBanner>
		{/if}

		{#if listLoading.shown}
			<ImportCardSkeleton />
		{:else if data.paging.total === 0 && !searched}
			{#snippet emptyIcon()}
				<Icon name="imports" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<EmptyState
				icon={emptyIcon}
				title={m.imports_empty_title()}
				description={m.imports_empty_description()}
				ctaLabel={m.imports_empty_cta()}
				ctaVariant="secondary"
				ctaHref="/import"
			/>
		{:else}
			<LongList
				paging={data.paging}
				count={countLine}
				search={m.imports_search()}
				orders={ORDERS}
				size={data.size}
			>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<DataTable
						{columns}
						rows={data.batches}
						{sort}
						sortable={['date', 'file']}
						sortHref={(key) =>
							listHref(page.url, {
								sort: sortParam(pressedSort(sort, key, IMPORT_SORT), IMPORT_SORT)
							})}
						row={() => ({ class: `hover:bg-zinc-50 ${transitionHover}` })}
					/>
				</div>

				<!-- ============ MOBILE (<lg) ============ -->
				<div class="lg:hidden">
					<div class="space-y-3">
						{#each data.batches as batch (batch.id)}
							<ListCard>
								<div class="flex items-start justify-between gap-3">
									<p class="font-bold text-zinc-950" title={batch.createdAt}>
										{formatDate(batch.createdAt)}
									</p>
									<span class="shrink-0">
										<Badge tone="neutral">{importProfileLabel(batch.profile)}</Badge>
									</span>
								</div>
								{#if batch.accountName}
									<div class="mt-1" data-testid="import-account-pill">
										{@render accountPill(batch.accountName)}
									</div>
								{/if}
								<p class="mt-1 truncate text-sm text-zinc-500">
									{batch.fileName ?? m.imports_default_file_name()}
								</p>
								{#if periodOf(batch)}
									<p class="mt-1 text-sm text-zinc-500">{periodOf(batch)}</p>
								{/if}
								<p class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600">
									<span>
										{m.imports_table_read()}
										<span class="font-semibold text-zinc-900">{batch.rowCount}</span>
									</span>
									<span>
										{m.imports_table_imported()}
										<span class="font-semibold text-zinc-900">{batch.importedRows}</span>
									</span>
									<span class:text-amber-600={batch.duplicateRows > 0}>
										{m.imports_table_duplicates()}
										<span class="font-semibold" class:text-amber-600={batch.duplicateRows > 0}>
											{batch.duplicateRows}
										</span>
									</span>
									<span class:text-rose-600={batch.invalidRows > 0}>
										{m.imports_table_invalid()}
										<span class="font-semibold" class:text-rose-600={batch.invalidRows > 0}>
											{batch.invalidRows}
										</span>
									</span>
								</p>
								{#if batch.columnMapping}
									<div class="mt-3 border-t border-zinc-100 pt-3">
										{@render recognisedColumns(batch.id, batch.columnMapping)}
									</div>
								{/if}
								<!--
								The action row of Planche 5e's anatomy. The destructive control joins the row
								that already existed, to the right of « Voir », on the far side of the rule
								that already separates the data from the actions: no new zone to invent, the
								card had a foot and it changes contents.

								12 px between the two targets and not 8, because one of them is irreversible:
								that gap is the margin between a mistyped tap and a deletion. « Voir » rises to
								48 so the row's two targets align rather than one sitting under the floor.

								The 12 px optical overhang is what drops the glyph under the right edge of the
								content, like the profile badge above it; without it a transparent 48 px box
								leaves 15 px of air and the right column reads as broken. It bites into the
								card's own 16 px padding and never past it, so the target stays inside the card.
							-->
								<div class="mt-3 flex items-center justify-end gap-3 border-t border-zinc-100 pt-3">
									<a
										href={resolve(
											`/transactions?importBatch=${batch.id}` as `/transactions?${string}`
										)}
										class="flex min-h-12 items-center px-2 text-sm font-semibold text-zinc-700 hover:text-zinc-900"
									>
										{m.imports_view()}
									</a>
									<span class="-mr-3">
										<ImportDeleteButton
											namedAt={formatDate(batch.createdAt)}
											onPress={() => askToDelete(batch)}
										/>
									</span>
								</div>
							</ListCard>
						{/each}
					</div>
				</div>
			</LongList>
		{/if}
	</section>
</main>

<!-- ConfirmDialog — supprimer un import -->
{#if pendingCancel}
	<form
		bind:this={cancelFormEl}
		method="POST"
		action={actionHere(page.url, 'cancel')}
		use:enhance={() => {
			deletePhase = 'busy';
			deleteFailure = null;
			// The absence of an answer is a state of its own, so it is armed here rather than inferred
			// from a rejection that may never come: a request that hangs produces no event at all.
			clearNoAnswerTimer();
			noAnswerTimer = setTimeout(() => {
				deletePhase = 'error';
				deleteFailure = 'noAnswer';
			}, DELETE_NO_ANSWER_MS);

			return async ({ result, update }) => {
				clearNoAnswerTimer();
				await update();
				// CLOSES ON THE ANSWER, and only on the successful one. A redirect is what the action
				// returns once the rows are gone; anything else leaves the dialog mounted with the
				// failure inside it, where the press happened.
				if (result.type === 'redirect') {
					closeCancelDialog();
					// NAVIGATED EXPLICITLY, with the load invalidated, and it is a repair rather than a
					// flourish. Measured in a browser: after the enhanced delete the address bar read
					// `/imports?cancelled=1` and the success banner was ABSENT, while a fresh navigation
					// to that same address rendered it. The load reads the flag off the query string, so
					// the run that produced the redirect was the only one not to re-read it, and the
					// delete finished in silence on the one screen whose whole job is to report it.
					//
					// That is A3's family, and Planche 5f's success row requires the banner by name.
					// The location comes from the server action's own redirect, so it is already a
					// resolved address rather than a route id this file could pass through `resolve()`.
					// eslint-disable-next-line svelte/no-navigation-without-resolve
					await goto(result.location, { invalidateAll: true });
					return;
				}
				// A statement recorded since the page loaded: the same dialog then asks to unlock.
				if (result.type === 'failure' && result.data?.lockedRows && pendingCancel) {
					pendingCancel.lockedRows = Number(result.data.lockedRows);
					deletePhase = 'idle';
					return;
				}
				deletePhase = 'error';
				deleteFailure = 'refused';
			};
		}}
	>
		<input type="hidden" name="batchId" value={pendingCancel.id} />
		{#if pendingCancel.lockedRows > 0}
			<input type="hidden" name="unlock" value="1" />
		{/if}
		<!--
			The plate's §2g. The title is the dialog's `aria-labelledby` target, so the name a screen
			reader announces and the sentence on screen are one node and cannot diverge.

			`formatDate` rather than a second formatter: it is what the row above already shows for
			this import, so the user is comparing two renderings of the same string rather than a
			timestamp against a date. That is also why the date is written in words. `01/07/2026
			10:59` is read out as digits and slashes, which is not comparable button to button.

			The confirm is short because the dialog is already named. Repeating the object in the
			button, « Supprimer l'import », says less than « Supprimer » does under a title that has
			just said WHICH import.

			TWO DEVIATIONS FROM THE PLATE, both deliberate and recorded rather than rounded away.

			The dismiss keeps « Garder l'import » where the plate writes « Annuler ». Settled by the
			owner: this change exists partly to stop « Annuler » naming a deletion, so adopting the
			plate's value here would work against the change it is making. A dismiss that says what it
			PRESERVES also beats one that says what it abandons.

			And the plate's drawn body claims « Les transactions déjà importées ne seront pas
			supprimées », which is the opposite of what this action does and contradicts the plate's
			own description of the existing copy. Treated as a transcription slip and not
			implemented; the cost note below is what ships.
		-->
		<ConfirmDialog
			open={true}
			title={m.imports_delete_confirm_title({ date: formatDate(pendingCancel.createdAt) })}
			description={pendingCancel.transactionCount === 0
				? m.imports_delete_confirm_description_count_zero()
				: m.imports_delete_confirm_irreversible()}
			confirmLabel={pendingCancel.lockedRows > 0
				? m.statement_lock_confirm()
				: m.imports_delete_confirm_label()}
			cancelLabel={m.imports_delete_keep_label()}
			tone="danger"
			phase={deletePhase}
			busyLabel={m.imports_delete_busy()}
			error={deleteError}
			onClose={closeCancelDialog}
		>
			<p class="text-sm text-zinc-600">
				{m.imports_delete_file_prefix()}
				<span class="font-medium">{pendingCancel.fileName ?? m.imports_default_file_name()}</span>
			</p>
			<!-- The splits and tags are the member's own work, which a new import does not bring back, so
			     they are named. At zero there is neither, and the description says so. -->
			{#if pendingCancel.transactionCount > 0}
				<!-- A status: the covered rows can join the list after a refusal. -->
				<div class="mt-3" role="status">
					<OutcomeList
						rows={deleteOutcomes(pendingCancel.transactionCount, pendingCancel.lockedRows)}
					/>
				</div>
			{/if}
			<!--
				The failure is no longer rendered here. It is the dialog's own `error` slot now, which
				puts it between the body and the actions, announces it with `role="alert"` AND moves the
				focus onto it. A banner inside the body announced itself and left the reader on the
				confirm button, which is where the focus already was.
			-->
		</ConfirmDialog>
	</form>
{/if}

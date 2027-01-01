<script lang="ts" module>
	export type ExportSource =
		/** Opened from the list: its filters are the choice, and it already knows how many rows. */
		| {
				kind: 'list';
				count: number;
				/** Every filter in force, one short text each. */
				filters: string[];
				/** The query of the list, without the format. */
				rows: string;
				/** The member has several accounts and the list is not filtered on one. */
				severalAccounts: boolean;
				/** A category filter shows only a part of some split transactions. */
				cutsSplits: boolean;
		  }
		/** Opened from Settings: the period and the account are chosen here. */
		| { kind: 'choose'; accounts: { id: string; name: string }[]; todayIso: string };
</script>

<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import {
		EXPORT_FORMATS,
		exportFormatCookie,
		isRareFormat,
		isStatementFormat,
		lastExportFormat,
		type ExportFormat
	} from '$lib/domain/exportFormats';
	import { periodPresetRange, type PeriodPresetId } from '$lib/domain/periodPresets';
	import { periodSummary } from '$lib/domain/periodSummary';
	import { MAX_EXPORTED_RECEIPT_BYTES } from '$lib/domain/receipts/limits';
	import {
		exportedPhotosCookie,
		lastExportedPhotos,
		parsePhotoTarget,
		type PhotoTarget
	} from '$lib/domain/receipts/photoFormats';
	import { fileSizeText } from '$lib/i18n/fileSize';
	import { chosenRows, exportAddress } from '$lib/export/address';
	import { download } from '$lib/export/download';
	import { leaveOpen, takeLeftOpen } from '$lib/navigation/origin';
	import { convertPhotos } from '$lib/receipts/exportPhotos';
	import { photoTargets } from '$lib/receipts/photo';
	import AlertBanner from '../AlertBanner.svelte';
	import BottomSheet from '../BottomSheet.svelte';
	import Button from '../Button.svelte';
	import Modal from '../Modal.svelte';
	import CheckboxField from '../ui/CheckboxField.svelte';
	import Collapsible from '../ui/Collapsible.svelte';
	import DateField from '../ui/DateField.svelte';
	import ProgressBar from '../ui/ProgressBar.svelte';
	import OptionRows from '../ui/OptionRows.svelte';
	import PeriodCalendar from '../ui/PeriodCalendar.svelte';
	import { PERIOD_PRESET_TEXT } from '../ui/periodPresetText';
	import type { RangeCalendarRange } from '../ui/RangeCalendar.svelte';
	import Select from '../ui/Select.svelte';
	import SettingRow from '../ui/SettingRow.svelte';
	import TapLink from '../ui/TapLink.svelte';
	import { EXPORT_FORMAT_TEXT } from './formatText';

	/**
	 * The one export dialog, behind the arrow of Transactions and Settings > Data. It says what leaves
	 * before it leaves, stays open on a refusal with the choices kept, and closes once the browser has
	 * the file.
	 */
	let {
		open,
		onClose,
		onReopen,
		source,
		formats = EXPORT_FORMATS
	}: {
		open: boolean;
		onClose: () => void;
		/** The member is back on a page left with this dialog open. */
		onReopen: () => void;
		source: ExportSource;
		formats?: readonly ExportFormat[];
	} = $props();

	const PERIODS = [
		'thisMonth',
		'lastMonth',
		'thisQuarter',
		'thisYear',
		'last12Months',
		'allTime'
	] as const satisfies PeriodPresetId[];
	type Period = (typeof PERIODS)[number] | 'custom';
	const ALL_ACCOUNTS = 'all';
	const ORIGINAL = 'original';
	interface Choices {
		format: ExportFormat;
		ticked: boolean;
		photos: PhotoTarget | null;
		period: Period;
		account: string;
		dates: RangeCalendarRange;
	}

	const uid = $props.id();
	const wide = new MediaQuery('(min-width: 1024px)', true);

	let format = $state(untrack(() => formats[0]));
	let period = $state<Period>('thisYear');
	let account = $state(ALL_ACCOUNTS);
	let dates = $state<RangeCalendarRange>({ start: null, end: null });
	let datesOpen = $state(true);
	let datesEl = $state<HTMLElement>();

	const range = $derived.by(() => {
		if (source.kind === 'list' || period === 'allTime') return { from: '', to: '' };
		if (period !== 'custom') return periodPresetRange(period, source.todayIso);
		const { start, end } = dates;
		return start && end && start <= end ? { from: start, to: end } : null;
	});
	const backwards = $derived(!!dates.start && !!dates.end && dates.start > dates.end);

	/** The rows as the server reads them, without the format. Null while the dates are being picked. */
	const query = $derived.by(() => {
		if (source.kind === 'list') return source.rows;
		return range && chosenRows({ ...range, account: account === ALL_ACCOUNTS ? '' : account });
	});

	/** What the server finds under this choice. A figure it could not read leaves the export possible. */
	interface Found {
		count: number | null;
		/** Rows of the list that the file leaves out: filed under its category, their money elsewhere. */
		elsewhere: number;
		/** `photos`: those a browser can turn into another format, which a HEIC is not. */
		receipts: { count: number; photos: number; heic: number; bytes: number };
	}
	// Undefined until this choice is counted.
	let counted = $state<Found & { query: string }>();
	const count = $derived.by(() => {
		const found = counted?.query === query ? counted : undefined;
		if (source.kind === 'list') return source.count - (found?.elsewhere ?? 0);
		return found?.count;
	});
	/** Null when no row has a receipt: a member without any never meets the box. */
	const receipts = $derived(
		counted?.query === query && counted?.receipts.count ? counted.receipts : null
	);
	let ticked = $state(false);
	/** Ticked, the box stays while another choice is counted: what is sent is always on the screen. */
	const offersReceipts = $derived(
		receipts !== null || (ticked && query !== null && counted?.query !== query)
	);
	const withReceipts = $derived(ticked && offersReceipts);
	const PHOTO_TEXT: Record<PhotoTarget, { label: string; hint: string }> = {
		jpeg: { label: 'JPEG', hint: m.export_photos_jpeg_hint() },
		webp: { label: 'WebP', hint: m.export_photos_webp_hint() }
	};
	/** The formats this browser can turn a photo into. Empty until it has been tried. */
	let targets = $state<PhotoTarget[]>([]);
	let probed: Promise<unknown> | undefined;
	let photos = $state<PhotoTarget | null>(null);
	/** Like the box, a choice made stays on the screen while the rows are counted again. */
	const offersPhotos = $derived(
		withReceipts && targets.length > 0 && (receipts ? receipts.photos > 0 : photos !== null)
	);
	const turnedInto = $derived(
		offersPhotos ? (targets.find((target) => target === photos) ?? null) : null
	);
	const tooHeavy = $derived(
		withReceipts && receipts !== null && receipts.bytes > MAX_EXPORTED_RECEIPT_BYTES
			? m.export_error_receipts_too_large({
					max: fileSizeText(MAX_EXPORTED_RECEIPT_BYTES, getLocale())
				})
			: null
	);
	const rowsOf = (offered: readonly ExportFormat[]) =>
		offered.map((id) => ({
			value: id,
			label: EXPORT_FORMAT_TEXT[id].label,
			hint: EXPORT_FORMAT_TEXT[id].hint()
		}));

	/** What the chosen format does that its row does not say. */
	const formatNote = $derived.by(() => {
		if (!isRareFormat(format)) return '';
		const list = source.kind === 'list' ? source : null;
		const several = list
			? list.severalAccounts
			: source.kind === 'choose' && source.accounts.length > 1 && account === ALL_ACCOUNTS;
		return [
			EXPORT_FORMAT_TEXT[format].loses?.(),
			isStatementFormat(format) && several && m.export_statement_accounts(),
			list?.cutsSplits && m.export_statement_splits()
		]
			.filter(Boolean)
			.join(' ');
	});
	const empty = $derived(query !== null && count === 0);
	const emptyHint = $derived.by(() => {
		if (source.kind === 'list') return m.export_empty_list_hint();
		// Everything is already chosen: no other choice would hold more.
		return period === 'allTime' && account === ALL_ACCOUNTS ? '' : m.export_empty_choice_hint();
	});

	$effect(() => {
		if (!open || query === null || (source.kind === 'list' && source.count === 0)) return;
		const asked = query;
		const asking = new AbortController();
		fetch(`${resolve('/transactions/export/count')}?${asked}`, { signal: asking.signal })
			.then(async (response) => (await response.json()) as Partial<Found>)
			.catch((): Partial<Found> => ({}))
			.then(
				({
					count = null,
					elsewhere = 0,
					receipts = { count: 0, photos: 0, heic: 0, bytes: 0 }
				}) => {
					if (!asking.signal.aborted) counted = { query: asked, count, elsewhere, receipts };
				}
			);
		return () => asking.abort();
	});

	let running = $state<AbortController | null>(null);
	let converted = $state<{ done: number; total: number } | null>(null);
	let refusal = $state<string | null>(null);

	/** What was chosen in the dialog left open here, for the opening that follows. */
	let reopened: Pick<Choices, 'format' | 'ticked' | 'photos'> | null = null;

	// Before the dialog is drawn: it puts the focus on the row chosen at that moment.
	$effect.pre(() => {
		if (!open) return;
		untrack(() => {
			format = reopened?.format ?? lastExportFormat(document.cookie, formats);
			ticked = reopened?.ticked ?? false;
			photos = reopened ? reopened.photos : lastExportedPhotos(document.cookie);
			reopened = null;
			probed = photoTargets().then((able) => (targets = able));
		});
	});

	// A page opened from here leads back here, with the same choices (`PageTrail`).
	beforeNavigate(({ to, type }) => {
		// Back and Forward have already moved: the entry is no longer this page's.
		if (!open || type === 'popstate' || !to || to.url.pathname === location.pathname) return;
		// Also for a departure put on hold by a question, which hides this dialog meanwhile.
		reopened = { format, ticked, photos };
		leaveOpen('export', $state.snapshot({ format, ticked, photos, period, account, dates }));
	});
	onMount(() => {
		const left = takeLeftOpen('export');
		if (!left) return;
		const choices = left.choices as Choices;
		if (formats.includes(choices.format)) reopened = choices;
		if (source.kind === 'choose') {
			period = choices.period;
			dates = choices.dates;
			datesOpen = !dates.start || !dates.end;
			// It may have been deleted in the meantime.
			if (source.accounts.some(({ id }) => id === choices.account)) account = choices.account;
		}
		onReopen();
	});
	// The page may refuse the departure (unsaved changes): closed after that, it is not left open.
	// After `onMount`, which reads it first.
	$effect(() => {
		if (!open) untrack(() => takeLeftOpen('export'));
	});

	$effect(() => {
		if (!open) return;
		void [query, format, ticked, photos];
		refusal = null;
		// Closed, or another choice made, while the file is on its way: nobody waits for it any more.
		return () => {
			running?.abort();
			running = null;
			converted = null;
		};
	});

	async function run(event: SubmitEvent) {
		event.preventDefault();
		if (running || query === null || empty || tooHeavy) return;
		const mine = new AbortController();
		running = mine;
		refusal = null;
		const chosen = format;
		try {
			// Pressed before the formats are known: the one remembered is about to show.
			await probed;
			if (mine.signal.aborted) return;
			const target = turnedInto;
			const answer = await download(
				exportAddress(resolve('/transactions/export'), query, chosen, withReceipts, target),
				mine.signal,
				async (file) => {
					if (!target) return file;
					const turned = await convertPhotos(file, target, mine.signal, (done, total) => {
						if (!mine.signal.aborted) converted = { done, total };
					});
					return turned ?? { reason: m.export_error_photos() };
				}
			);
			if (mine.signal.aborted) return;
			running = null;
			converted = null;
			if (answer.ok) {
				const secure = location.protocol === 'https:';
				document.cookie = exportFormatCookie(chosen, secure);
				if (offersPhotos) document.cookie = exportedPhotosCookie(target, secure);
				onClose();
			} else if ('signedOut' in answer) location.reload();
			else refusal = answer.reason;
		} catch {
			// Aborted by the close above, which has already put everything back.
		}
	}

	async function pick(next: RangeCalendarRange) {
		dates = next;
		if (!next.start || !next.end || next.start > next.end) return;
		datesOpen = false;
		// The pressed day leaves with the calendar.
		await tick();
		datesEl?.querySelector('button')?.focus();
	}
</script>

{#snippet summary()}
	<div aria-live="polite">
		{#if empty}
			<p class="text-sm font-semibold text-zinc-950">{m.export_empty()}</p>
			{#if emptyHint}<p class="mt-0.5 text-sm text-zinc-600">{emptyHint}</p>{/if}
		{:else}
			{#if count === undefined}
				<div class="skeleton-pulse h-5 w-32 rounded bg-zinc-200" aria-hidden="true"></div>
			{:else if count !== null}
				<p class="text-sm font-semibold text-zinc-950 tabular-nums">
					{count === 1
						? m.reports_top_categories_count_one({ count })
						: m.reports_top_categories_count_many({ count: count.toLocaleString(getLocale()) })}
				</p>
			{/if}
			{#if source.kind === 'list' && source.filters.length > 0}
				<!-- One box per filter: a line breaks between two of them, not inside a short one. -->
				<p class="mt-0.5 text-sm wrap-anywhere text-zinc-600">
					{#each source.filters as filter, i (i)}
						{i > 0 ? ' · ' : ''}<span class="inline-block max-w-full">{filter}</span>
					{/each}
				</p>
			{/if}
		{/if}
	</div>
{/snippet}

{#snippet customDates(todayIso: string)}
	<div bind:this={datesEl} class="rounded-xl border border-zinc-200">
		<Collapsible
			label={m.export_dates()}
			value={range ? periodSummary(range.from, range.to, getLocale()) : m.export_dates_choose()}
			open={datesOpen}
			ontoggle={() => (datesOpen = !datesOpen)}
		>
			<div class="@container border-t border-zinc-100 px-2 pt-2 pb-3">
				<div class="mx-auto w-fit">
					<PeriodCalendar
						value={backwards ? { start: null, end: null } : dates}
						onValueChange={pick}
						size={wide.current ? 'mouse' : 'touch'}
						cell={wide.current ? undefined : 'min(44px, calc(100cqw / 7))'}
						locale={getLocale()}
						{todayIso}
						anchorIso={dates.end ?? dates.start ?? todayIso}
					/>
				</div>
			</div>
			<div class="grid grid-cols-2 gap-2 border-t border-zinc-100 p-3">
				{#each [{ side: 'start', label: m.reports_from_label() }, { side: 'end', label: m.reports_to_label() }] as const as { side, label } (side)}
					<div class="flex min-w-0 flex-col gap-0.5">
						<label for="{uid}-{side}" class="text-xs text-zinc-500">{label}</label>
						<DateField
							id="{uid}-{side}"
							name={side}
							value={dates[side] ?? ''}
							onvalue={(iso) => (dates = { ...dates, [side]: iso || null })}
						/>
					</div>
				{/each}
				{#if backwards}
					<p class="col-span-2 text-xs text-rose-700" role="alert">
						{m.export_dates_backwards()}
					</p>
				{/if}
			</div>
		</Collapsible>
	</div>
{/snippet}

{#snippet body()}
	<form id="{uid}-form" class="space-y-4" onsubmit={run}>
		{#if source.kind === 'choose'}
			<div class={['grid gap-2', source.accounts.length > 1 && 'min-[360px]:grid-cols-2']}>
				<Select
					ariaLabel={m.transactions_filter_dimension_period()}
					value={period}
					onValueChange={(next) => {
						period = next as Period;
						datesOpen = !dates.start || !dates.end;
					}}
					options={[
						...PERIODS.map((id) => ({ value: id, label: PERIOD_PRESET_TEXT[id]() })),
						{ value: 'custom', label: m.export_period_other() }
					]}
				/>
				{#if source.accounts.length > 1}
					<Select
						ariaLabel={m.transactions_account_label()}
						bind:value={account}
						options={[
							{ value: ALL_ACCOUNTS, label: m.export_account_all() },
							...source.accounts.map(({ id, name }) => ({ value: id, label: name }))
						]}
					/>
				{/if}
			</div>
			{#if period === 'custom'}{@render customDates(source.todayIso)}{/if}
		{/if}
		{#if query !== null}
			{@render summary()}
			{#if !empty && formats.length > 1}
				<div>
					<OptionRows
						legend={m.export_format()}
						name="format"
						options={rowsOf(formats.filter((id) => !isRareFormat(id)))}
						more={rowsOf(formats.filter(isRareFormat))}
						moreLabel={m.export_formats_more()}
						bind:value={() => format, (next) => (format = next as ExportFormat)}
						autofocus
					/>
					<!-- Kept in the page while empty, or its first words would not be read out. -->
					<p class="mt-3 text-sm text-zinc-600 empty:sr-only" aria-live="polite">{formatNote}</p>
					{#if format === 'pdf'}
						<TapLink href={resolve('/settings/pdf')}>{m.pdf_style_customize()}</TapLink>
					{/if}
				</div>
			{/if}
		{/if}
		{#if offersReceipts}
			<CheckboxField
				name="receipts"
				label={m.export_receipts()}
				count={receipts?.count.toLocaleString(getLocale())}
				aside={receipts
					? m.export_receipts_size({ size: fileSizeText(receipts.bytes, getLocale(), true) })
					: undefined}
				bind:checked={ticked}
			/>
		{/if}
		{#if offersPhotos}
			<div class="-mt-3">
				<SettingRow label={m.export_photos()}>
					{#snippet control()}
						<Select
							ariaLabel={m.export_photos()}
							class="w-32!"
							value={turnedInto ?? ORIGINAL}
							onValueChange={(next) => (photos = parsePhotoTarget(next))}
							options={[
								{ value: ORIGINAL, label: m.export_photos_original() },
								...targets.map((target) => ({ value: target, ...PHOTO_TEXT[target] }))
							]}
						/>
					{/snippet}
				</SettingRow>
				{#if turnedInto && receipts?.heic}
					<p class="text-sm text-zinc-600">{m.export_photos_heic()}</p>
				{/if}
			</div>
		{/if}
		{#if converted}
			<div class="space-y-1.5">
				<p class="text-sm text-zinc-600 tabular-nums">{m.export_photos_progress(converted)}</p>
				<ProgressBar percent={(converted.done / converted.total) * 100} tone="neutral" />
			</div>
		{/if}
		{#if tooHeavy ?? refusal}
			<AlertBanner variant="error" size="sm">{tooHeavy ?? refusal}</AlertBanner>
		{/if}
	</form>
{/snippet}

{#snippet submit(size: string)}
	<Button
		type="submit"
		form="{uid}-form"
		disabled={query === null || tooHeavy !== null}
		loading={running !== null}
		busyLabel=""
		aria-label={running ? m.common_loading() : undefined}
		data-autofocus={formats.length > 1 ? undefined : ''}
		class={size}
	>
		{formats.length > 1
			? m.transactions_export_button()
			: m.export_submit_only({ format: EXPORT_FORMAT_TEXT[formats[0]].label })}
	</Button>
{/snippet}

{#if wide.current}
	<Modal
		{open}
		title={m.transactions_export_button()}
		widthClass="lg:max-w-md"
		variant="compact"
		{onClose}
	>
		{@render body()}
		<div class="mt-5 flex justify-end gap-2">
			<Button variant="secondary" onclick={onClose}>
				{empty ? m.common_close() : m.common_cancel()}
			</Button>
			{#if !empty}{@render submit('')}{/if}
		</div>
	</Modal>
{:else}
	<BottomSheet {open} ariaLabel={m.transactions_export_button()} {onClose}>
		{#snippet header()}
			<h2 class="text-base font-bold text-zinc-950">{m.transactions_export_button()}</h2>
		{/snippet}
		{@render body()}
		{#snippet footer()}
			{#if empty}
				<Button class="h-11 w-full" variant="secondary" onclick={onClose}>
					{m.common_close()}
				</Button>
			{:else}
				{@render submit('h-11 w-full')}
			{/if}
		{/snippet}
	</BottomSheet>
{/if}

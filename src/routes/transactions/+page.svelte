<script lang="ts">
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { isOpening } from '$lib/navigation/isOpening';
	import { tick, untrack } from 'svelte';
	import { formatCents } from '$lib/money/display';
	import { textPx } from '$lib/domain/textFit';
	import { ADD_TRANSACTION_LINK } from '$lib/domain/addTransactionLink';
	import { categoryColor, hexToBgClass } from '$lib/domain/colors';
	import { transactionSourceLabel } from '$lib/domain/transactionSourceLabel';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { proposalSource } from '$lib/i18n/proposalSource';
	import { natureLabel } from '$lib/domain/natureLabels';
	import { isTransactionNature } from '$lib/domain/transaction';
	import { isTagColorToken, MAX_TAG_NAME_LENGTH, type TagColorToken } from '$lib/domain/tags';
	import { getInitials } from '$lib/domain/initials';
	import {
		buildSelectionHref,
		buildTransactionsHref,
		buildTransactionsExportHref,
		filterHiddenInputs
	} from './hrefs';
	import { splitSaveFailureMessage } from './split-save-failure';
	import { normalizeForMatch } from '$lib/domain/normalize';
	import type { SubmitFunction } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import Button from '$lib/components/Button.svelte';
	import RuleOfferCard from '$lib/components/RuleOfferCard.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import BottomSheet from '$lib/components/BottomSheet.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Combobox from '$lib/components/ui/Combobox.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import SplitBadge from '$lib/components/splits/SplitBadge.svelte';
	import TransferPairBanner from '$lib/components/transfers/TransferPairBanner.svelte';
	import TransferProposals from '$lib/components/transfers/TransferProposals.svelte';
	import ImpliedRate from '$lib/components/transfers/ImpliedRate.svelte';
	import { sentAndReceived } from '$lib/domain/transferPair';
	import Avatar from '$lib/components/Avatar.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import TransactionProposalCard from '$lib/components/TransactionProposalCard.svelte';
	import { encodeSeenRow, seenRowOf } from '$lib/domain/seenRow';
	import TransactionNoteEditor from '$lib/components/TransactionNoteEditor.svelte';
	import TransactionTagsEditor from '$lib/components/TransactionTagsEditor.svelte';
	import BannerLines from '$lib/components/ui/BannerLines.svelte';
	import TransactionReceipts from '$lib/components/TransactionReceipts.svelte';
	import SplitEditor from '$lib/components/splits/SplitEditor.svelte';
	import TransactionFocusOverlay from '$lib/components/TransactionFocusOverlay.svelte';
	import TagChips from '$lib/components/ui/TagChips.svelte';
	import FilterDropdown from '$lib/components/ui/FilterDropdown.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import PeriodFilter from '$lib/components/ui/PeriodFilter.svelte';
	import AddTransactionDialog from '$lib/components/AddTransactionDialog.svelte';
	import ExportDialog from '$lib/components/export/ExportDialog.svelte';
	import { listFilterTexts } from '$lib/export/listFilters';
	import ManageTagsFooter from '$lib/components/ui/ManageTagsFooter.svelte';
	import { tagColorBgClass, tagColorTextClass, tagTintBgClass } from '$lib/domain/colors';
	import { MAX_BULK_TAG_TRANSACTIONS } from '$lib/domain/tags';
	import {
		getAdjacentFocusStackId,
		getFocusOutcomeForAction,
		getRemainingFocusStackIds
	} from '$lib/domain/transactionFocus';
	import {
		cardBase,
		inputBase,
		popoverMotion,
		tableHead,
		pageShell,
		pageTitle,
		reveal,
		transitionHover
	} from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Pager from '$lib/components/ui/Pager.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import { focusNeighbour } from '$lib/focus';
	import { rowHasLeft, rowLeave, slidePill } from '$lib/motion';
	import SearchBar from '$lib/components/ui/SearchBar.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Skeleton from '$lib/components/ui/Skeleton.svelte';
	import ColumnsMenu from '$lib/components/ui/ColumnsMenu.svelte';
	import CategoryPicker from '$lib/components/ui/CategoryPicker.svelte';
	import CheckMark from '$lib/components/ui/CheckMark.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import { Popover } from 'bits-ui';
	import { MAX_SELECTED } from '$lib/domain/transactionSelection';
	import { heldRow, rowGestures } from '$lib/rowGestures';
	import { createRowSelection } from '$lib/rowSelection.svelte';
	import { columnsCookie, placeColumn } from '$lib/domain/tableColumns';
	import { TRANSACTION_COLUMNS, type TransactionColumn } from '$lib/domain/transactionColumns';
	import RowsPerPage from '$lib/components/ui/RowsPerPage.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { PAGE_SIZES, parseRowsPerPage, rowsPerPageCookie } from '$lib/domain/rowsPerPage';
	import { parseTableSort, pressedSort, sortParam } from '$lib/domain/tableSort';
	import { TRANSACTION_SORT, type TransactionSort } from '$lib/domain/transactionSort';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { Denomination } from '$lib/domain/money';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let openSections = $state(new Set<string>());
	/** Receipts refused once their panel was closed (#1459). */
	let lateReceiptRefusals = $state<string[]>([]);
	let ignoredIds = $state(new Set<string>());
	let resolvedIds = $state(new Set<string>());
	let manualCategoryValue = $state('');
	let manualNatureValue = $state('');
	let createRuleOpen = $state(false);
	let deleteConfirmOpen = $state(false);
	// Snapshot of the transaction being deleted, independent of data.selectedTransaction:
	// the mobile flow deselects (closes the bottom sheet) at the same moment it opens this
	// dialog, so the dialog can't rely on selection staying put while it's open.
	let pendingDelete = $state<
		| ({
				id: string;
				label: string;
				amountCents: number;
				lockedBy: string | null;
				receiptCount: number;
		  } & Denomination)
		| null
	>(null);
	/** Receipts leave with their transaction, and there is no getting them back. */
	const receiptsOutcome = (count: number) =>
		count === 0
			? []
			: [
					count === 1
						? { what: m.receipts_count_one({ count }), becomes: m.outcome_receipts_deleted_one() }
						: { what: m.receipts_count_many({ count }), becomes: m.outcome_receipts_deleted_many() }
				];
	let ruleTarget = $state<{
		id: string;
		label: string;
		matchText: string;
		targetCategory: string;
		targetNature: string;
	} | null>(null);
	// Correct as-is (this effect below DOES track data.filters.qMode, unlike the dashboard's
	// flagged case): a writable $derived would be a valid idiom simplification, deferred rather
	// than forced during this lint cleanup since it touches this page's most exercised reactive
	// state.
	// eslint-disable-next-line svelte/prefer-writable-derived
	let searchIsRegex = $state(false);
	let mobileCategoryFormEl = $state<HTMLFormElement | null>(null);
	let mobileNatureFormEl = $state<HTMLFormElement | null>(null);
	// Focus mode (/transactions "to classify" one at a time): purely client-side,
	// deliberately not persisted in the URL — a refresh always exits it (consistent with
	// ignoredIds/resolvedIds, already non-persistent). The "Focus mode" button pushes
	// `?type=classify&selected=<id>` to reuse the existing state management
	// (data.selectedTransaction/selectedSuggestion).
	let focusOpen = $state(false);
	// Stack frozen when focus mode opens (NOT continuously derived from data.classifyStackIds):
	// accepting/ignoring a transaction removes it from the server-recomputed stack (reloaded by
	// each form's update()), so a reactive stack would make getAdjacentFocusStackId lose the
	// original position of the id we just processed (no longer present in the stack at all, not
	// just "handled") — it returned null and focus mode closed after every action. Actual
	// progress is still driven by resolvedIds/ignoredIds (session), not by this frozen stack.
	let focusStackIds = $state<string[]>([]);
	// Target of the direct rule creation in focus mode (no intermediate modal, see hidden
	// form below) — distinct from `ruleTarget`, which remains for the existing modal flow
	// (aside/list). "Create a rule" ALSO categorizes the current transaction (like Accept):
	// quickAcceptTarget drives a 2nd hidden form (?/acceptSuggestion) submitted before the rule
	// is created — only the rule itself is never applied retroactively to other pending transactions.
	let quickAcceptTarget = $state<{
		id: string;
		proposed: string;
		seen: string;
		category: string;
		nature: string;
	} | null>(null);
	let quickAcceptFormEl = $state<HTMLFormElement | null>(null);
	let quickCreateRuleTarget = $state<{
		id: string;
		name: string;
		matchText: string;
		targetCategory: string;
		targetNature: string;
	} | null>(null);
	let quickCreateRuleFormEl = $state<HTMLFormElement | null>(null);
	// Remaining ids of the frozen stack (excluding the current transaction), sent to the server
	// for automatic classification scoped to the current focus session — see createRuleInFocusMode.
	let quickCreateRuleRemainingIds = $state<string[]>([]);
	// Submission-in-flight tracking for the button spinner (Button's `loading` prop) — see
	// ui/Spinner.svelte / ui/Skeleton.svelte migration. `acceptSubmittingIds` is per-transaction
	// (several accept-suggestion forms can be visible at once, one per row/card).
	let acceptAllSubmitting = $state(false);
	// One undo in flight at a time: a second post would find every row restored and its answer,
	// arriving last, would say they were kept (code pass 1A U1).
	let undoAcceptSubmitting = $state(false);
	let acceptSubmittingIds = $state(new Set<string>());
	let deleteSubmitting = $state(false);
	let createRuleSubmitting = $state(false);
	// Bulk-tag confirmation dialog (Task 6.2, steps 3-4). `bulkTagName` is the tag name being
	// typed, reset every time the dialog opens so a previous, unrelated name never survives into
	// a fresh confirmation.
	/** The rows ticked, and whether the list is one to tick (#1879). */
	const selection = createRowSelection();
	/** The row ticked last, where « Shift and click » starts from. */
	let pickedLast = '';
	/** Entered from a row and not from the button: no tick left means no mode left. */
	let enteredByRow = false;
	let bulkTagOpen = $state(false);
	let bulkTagName = $state('');
	let bulkTagSubmitting = $state(false);
	let bulkTagUndoSubmitting = $state(false);

	$effect(() => {
		searchIsRegex = data.filters.qMode === 'regex';
	});

	const classificationMode = $derived(data.filters.type === 'classify');
	// The heading reads the payee; the raw bank label stays under it, one tap from the list (#1520).
	const selectedPayee = $derived(data.selectedTransaction?.payee ?? '');
	// The bank label is shown only when cleaning took something out, not when it only fixed the case.
	const showRawLabel = $derived(
		selectedPayee.toLowerCase() !== (data.selectedTransaction?.label ?? '').toLowerCase()
	);
	const visibleTransactions = $derived(
		data.transactions.filter((tx) => !resolvedIds.has(tx.id) && !ignoredIds.has(tx.id))
	);
	// #1230: « Accept all » names exactly the proposals this page shows, so never one the member
	// ignored (#1776), and posts them back as shown: the server writes its own proposal for each,
	// and only where it is still this one.
	// A similar proposal (#1016) is accepted one row at a time; the server skips it too.
	const shownProposals = $derived(
		classificationMode
			? visibleTransactions.flatMap((tx) =>
					tx.suggestion && tx.suggestion.source !== 'similar'
						? [{ id: tx.id, category: tx.suggestion.category, nature: tx.suggestion.nature }]
						: []
				)
			: []
	);
	// Real perceptible-delay site (see CLAUDE.md's Skeleton decision): a paginated transactions
	// list, potentially thousands of rows server-side, reloaded via `load()` on every filter/page
	// link click. `isOpening` is only true for the duration of that client-side navigation —
	// scoped to this same route so switching to another page of the app never shows it.
	const isNavigatingTransactions = $derived(isOpening('/transactions'));

	// Focus mode: classifyStackIds is computed server-side (independent of the current tab, see
	// +page.server.ts) and frozen into focusStackIds when opened (see declaration above). We
	// combine it with the session Sets resolvedIds/ignoredIds already used elsewhere on the page
	// to derive the remaining stack and the current position.
	const focusHandledIds = $derived(new Set([...resolvedIds, ...ignoredIds]));
	const focusRemainingIds = $derived(getRemainingFocusStackIds(focusStackIds, focusHandledIds));
	const focusPosition = $derived(
		data.selectedTransaction ? focusStackIds.indexOf(data.selectedTransaction.id) + 1 : 0
	);
	const focusPreviousId = $derived(
		data.selectedTransaction
			? getAdjacentFocusStackId(
					focusStackIds,
					focusHandledIds,
					data.selectedTransaction.id,
					'previous'
				)
			: null
	);
	const focusNextId = $derived(
		data.selectedTransaction
			? getAdjacentFocusStackId(focusStackIds, focusHandledIds, data.selectedTransaction.id, 'next')
			: null
	);

	// Safety net: if the stack empties while the overlay is open (e.g. "Accept all" triggered
	// just before), close it and fall back to the existing "all classified" state rather than
	// staying stuck on an id that no longer exists in the stack.
	$effect(() => {
		if (focusOpen && focusRemainingIds.length === 0) {
			focusOpen = false;
			goto(resolve(buildFilterHref('classify')), { reset: false });
		}
	});

	function handleAccepted(transactionId: string) {
		applyFocusOutcome('accept', transactionId);
	}

	function handleIgnore(transactionId: string) {
		applyFocusOutcome('ignore', transactionId);
	}

	/** A row answered in the list itself. Resolves once it has left, so the reload cannot cut it. */
	async function rowHandled(pressed: Element, action: 'accept' | 'ignore', transactionId: string) {
		const refocus = focusNeighbour(pressed.closest('[data-row]'));
		applyFocusOutcome(action, transactionId);
		await tick();
		refocus();
		await rowHasLeft();
		return refocus;
	}

	// Routes a focus-mode action into the right session bucket (resolvedIds vs
	// ignoredIds) via getFocusOutcomeForAction, then advances the stack.
	function applyFocusOutcome(action: 'accept' | 'ignore' | 'createRule', transactionId: string) {
		if (getFocusOutcomeForAction(action) === 'accepted') {
			resolvedIds = new Set([...resolvedIds, transactionId]);
		} else {
			ignoredIds = new Set([...ignoredIds, transactionId]);
		}
		maybeAdvanceFocus(transactionId);
	}

	// Advances the stack after Accept/Ignore/Create a rule, only while the focus overlay is
	// open (no-op otherwise, to keep behavior unchanged outside focus mode).
	function maybeAdvanceFocus(transactionId: string) {
		if (!focusOpen) return;
		const handled = new Set([...resolvedIds, ...ignoredIds]);
		const nextId = getAdjacentFocusStackId(focusStackIds, handled, transactionId, 'next');
		if (nextId) {
			goto(resolve(buildSelectedHref(nextId)), { reset: false });
		} else {
			focusOpen = false;
			goto(resolve(buildFilterHref('classify')), { reset: false });
		}
	}

	const buildFocusHref = (id: string) =>
		buildTransactionsHref(data.filters, { type: 'classify', selected: id }, { keepIds: false });

	function openFocusMode() {
		const firstId = getRemainingFocusStackIds(data.classifyStackIds, focusHandledIds)[0];
		if (!firstId) return;
		focusStackIds = data.classifyStackIds;
		focusOpen = true;
		goto(resolve(buildFocusHref(firstId)), { reset: false });
	}

	function closeFocusMode() {
		focusOpen = false;
	}

	// Gates the "Enregistrer" buttons (category/nature, desktop+mobile): disabled until the
	// selected value actually differs from what's saved, so a no-op submit isn't offered.
	const categoryIsDirty = $derived(
		manualCategoryValue !== (data.selectedTransaction?.manualCategory ?? '')
	);
	const natureIsDirty = $derived(
		manualNatureValue !== (data.selectedTransaction?.manualNature ?? '')
	);

	/**
	 * The unsaved-changes guard.
	 *
	 * Dirtiness has several sources: manual category, manual nature, tags and the note. The first two are the
	 * two deriveds above; the others are owned by their editor and mirrored out through its
	 * `dirty` prop rather than recomputed here, so the two surfaces cannot disagree about what
	 * "unsaved" means. Both mounts are bound and the two flags are OR-ed: the desktop panel and the
	 * mobile sheet render simultaneously (a documented duplication on this page), the user edits in
	 * exactly one of them, and "some editor holds unsaved work" is the question the guard asks.
	 *
	 * ONE mechanism covers all six paths, because every one of them is a navigation: selection is
	 * `?selected=`, closing drops the param, and a nav link or the browser's Back button is a
	 * navigation by definition. Before this, switching rows silently discarded pending edits — the
	 * `$effect` further down resets `manualCategoryValue`/`manualNatureValue` on every selection
	 * change with nothing asked.
	 *
	 * There is a seventh way to lose an edit and it is NOT a navigation, so it is not here: saving
	 * one form in this panel re-runs the load while its siblings stay mounted. It is answered where
	 * it happens, by the selection `$effect` below and by `TransactionTagsEditor`, both of which
	 * reset on the row and on what the server says rather than on every fresh object. Routing it
	 * through this guard would mean asking « Abandonner les modifications ? » about a save.
	 */
	let tagsDirtyDesktop = $state(false);
	let tagsDirtyMobile = $state(false);
	let noteDirtyDesktop = $state(false);
	let noteDirtyMobile = $state(false);
	// A fourth source, and it joins the guard for exactly the reason the third did: a répartition in
	// progress is hand-typed work, and up to twenty rows of it. Losing that to a row click would be
	// the most expensive silent discard on this page.
	let splitsDirtyDesktop = $state(false);
	let splitsDirtyMobile = $state(false);
	/** Work outside the split editor, which a refresh of the page would throw away. */
	const panelIsDirty = $derived(
		// An editor that left with its row cannot take its flag back.
		data.selectedTransaction !== null &&
			(categoryIsDirty ||
				natureIsDirty ||
				tagsDirtyDesktop ||
				tagsDirtyMobile ||
				noteDirtyDesktop ||
				noteDirtyMobile)
	);
	const hasUnsavedChanges = $derived(
		panelIsDirty || (data.selectedTransaction !== null && (splitsDirtyDesktop || splitsDirtyMobile))
	);

	/**
	 * The split editor's presence, design 1b and 1j.
	 *
	 * ONE flag for both surfaces, not one each. The desktop panel and the mobile sheet are mounted
	 * simultaneously — a documented duplication on this page — but only ever one is visible, so a
	 * per-surface flag would let the mode be on in the hidden one and produce two Save buttons for a
	 * répartition the user opened once. `dirty` is still mirrored per surface, because that answers a
	 * different question: which editor is holding work.
	 */
	let splitDraftOpen = $state(false);
	/** 1i: a répartition write is in flight. Set by `use:enhance`, read by both mounts. */
	let splitSaving = $state(false);
	/**
	 * 1i's failure sentence for the answers that never reach `form` — see `split-save-failure.ts`
	 * for the measurement. ONE flag for both mounts, for the same reason `splitSaving` is one: the
	 * répartition is opened once and the two surfaces are two views of it, so a per-surface flag
	 * would leave the hidden one holding a stale failure.
	 *
	 * IT CARRIES THE TRANSACTION IT IS ABOUT, and that is not defensive bookkeeping. Selecting
	 * another row does not remount this page — it changes `?selected=`, so `data` moves and every
	 * `$state` here does not. A bare string would go on being rendered above a DIFFERENT
	 * transaction's editor, attributing a failure to a save that was never attempted on it. Scoped
	 * structurally through `splitSaveFailureForSelection` below rather than through an `$effect`
	 * that clears it, because a derivation cannot be forgotten by whoever adds the next navigation
	 * path.
	 */
	let splitSaveFailure = $state<{ transactionId: string; message: string } | null>(null);
	const splitParts = $derived(data.selectedTransaction?.splits ?? []);
	/**
	 * Remounts `SplitEditor` when — and only when — the SAVED parts change.
	 *
	 * The editor takes a snapshot of its parts at initialisation, deliberately: that snapshot is the
	 * BEFORE its dirty check compares against, and a reactive one would track the after so nothing
	 * would ever read as dirty. Under a full-page POST that snapshot was refreshed by the navigation
	 * remounting the component. `use:enhance` keeps the page, so without this the editor would still
	 * be comparing against the parts as they were BEFORE the save — « Enregistrer » would stay lit
	 * on a répartition that was just written, and the reason line would never say « rien n'a changé ».
	 *
	 * Keyed on the saved parts rather than on any save at all, which is what makes it safe: a FAILED
	 * save leaves them untouched, so the editor is not remounted and the user's draft survives —
	 * exactly what 1i promises with « vos parts sont conservées ». Same for the tab-return refresh
	 * when nothing has changed.
	 */
	const splitPartsSignature = $derived(JSON.stringify(splitParts));
	/** 1j-B when parts exist, 1j-A once the entry row is pressed. Same editor, same mechanics. */
	const splitEditorActive = $derived(splitParts.length > 0 || splitDraftOpen);

	// Two ids rather than one, kept apart HERE rather than inside the editor: the sentence belongs to
	// the editor and the control it explains belongs to this page, so the id has to be owned by
	// whichever of the two renders twice — and that is this page. See SplitEditor's `parentLockId`.
	const pageInstanceId = $props.id();
	const desktopParentLockId = `split-parent-lock-desktop-${pageInstanceId}`;
	const mobileParentLockId = `split-parent-lock-mobile-${pageInstanceId}`;

	const splitsError = $derived(
		form && 'splitsError' in form ? (form.splitsError as string) : undefined
	);
	/**
	 * The ONE sentence the editor is handed, whichever half produced it.
	 *
	 * THE CLIENT-SIDE SIGNAL WINS, AND THE ORDER IS LOAD-BEARING RATHER THAN ARBITRARY. The two can
	 * never both describe the same submission — a redirect or a transport error carries no
	 * `ActionData` — so this only decides what happens ACROSS two submissions, and there the two are
	 * not equally fresh:
	 *
	 * - `splitSaveFailure` is cleared at the start of every submission, so a non-null value can only
	 *   have come from the most recent one.
	 * - `splitsError` derives from `form`, which is replaced only by `update()` — and the failure
	 *   branch is defined as the branch that does NOT call `update()`. So it survives from whichever
	 *   earlier submission last answered, however long ago.
	 *
	 * The first draft of this had the opposite order, with a comment asserting the stale case could
	 * not arise because "`form` is replaced by `update()` on every submission that answers". True,
	 * and beside the point: the failing submission is exactly the one that does not answer. A user
	 * whose sum was refused, and whose session then expired before the retry, was told « les parts
	 * doivent totaliser… » — a false sentence sending them to re-check arithmetic that was fine,
	 * while the real cause went unsaid. Found by review, pinned by the two specs below.
	 */
	const splitSaveFailureForSelection = $derived(
		splitSaveFailure && splitSaveFailure.transactionId === data.selectedTransaction?.id
			? splitSaveFailure.message
			: null
	);
	const splitEditorError = $derived(splitSaveFailureForSelection ?? splitsError ?? undefined);

	/**
	 * ONE handler for the two `?/saveSplits` mounts, not one each.
	 *
	 * They were byte-identical copies before this, which was harmless while they only flipped a
	 * flag; it stops being harmless the moment they carry a decision about which answers are
	 * failures. A decision written twice is the shape this repo has been caught by repeatedly —
	 * the fix lands on the copy that was noticed and the other one goes on shipping the defect.
	 */
	const enhanceSplitForm: SubmitFunction = ({ formData }) => {
		splitSaving = true;
		// Cleared HERE rather than on success, so the banner belongs to the attempt in flight: a
		// failure sentence surviving into the next submission would describe a request that is over.
		splitSaveFailure = null;
		// Read off the FORM, not off `data.selectedTransaction`: the form field is what the server
		// acts on, so a banner keyed on it can never be attributed to a row the request did not name.
		const submittedTransactionId = String(formData.get('transactionId') ?? '');
		return async ({ result, update }) => {
			const failure = splitSaveFailureMessage(result);
			if (failure) {
				// Deliberately NOT `update()`, and this is the whole fix. `update()` hands the result
				// to `applyAction`, which follows a redirect with `goto('/login?…')` — taking the
				// draft with it, or, since the editor is dirty by construction whenever Save can be
				// pressed, being cancelled by this page's own unsaved-changes guard and asking
				// « Abandonner les modifications ? » about a save the user believes succeeded.
				// Measured 2026-08-09; see `split-save-failure.ts`.
				splitSaveFailure = { transactionId: submittedTransactionId, message: failure };
				splitSaving = false;
				return;
			}
			// `reset: false` because this editor is state-driven, not value-driven: resetting the
			// form would clear the native fields under a component that is not reading them.
			await update({ reset: false });
			splitSaving = false;
		};
	};
	/**
	 * 1r, the save-response half. Only the `category` refusal reaches the panel as « choisissez une
	 * catégorie pour la part N » — every other refusal carries positions too, so the discriminator is
	 * what stops an over-long note being reported as a missing category.
	 */
	const splitsConflictPositions = $derived.by(() => {
		// Read through one narrow cast rather than `'key' in form`: `ActionData` here is intersected
		// with `Record<string, unknown>`, so the `in` operator is true for every member of the union
		// and narrows nothing — the same reason the neighbouring deriveds read a single property each.
		const result = form as { splitsCategoryConflict?: boolean; splitsPositions?: number[] } | null;
		return result?.splitsCategoryConflict ? (result.splitsPositions ?? []) : [];
	});
	const splitsSavedCount = $derived(
		form && 'splitsSaved' in form && form.splitsSaved ? (form.splitsCount as number) : null
	);
	/**
	 * 1r's FIRST moment: « aux deux moments où l'application rafraîchit déjà — au retour sur
	 * l'onglet et à la réponse d'enregistrement. Aucun sondage périodique n'est introduit pour un
	 * cas qui se compte en unités par an. »
	 *
	 * The refresh is the whole mechanism. `SplitEditor` decides the conflict by comparing its draft
	 * against the options it is currently handed, so reloading is all this has to do, and the second
	 * moment reuses the same derivation rather than a second code path.
	 *
	 * THE GUARDS ARE THE CAREFUL PART, and each is here for a specific reason rather than for
	 * caution. `invalidateAll` re-runs the load and hands every editor on this page a fresh object.
	 * The split draft survives that — it is `$state` initialised once, never a `$derived` — but
	 * `TransactionTagsEditor`'s selection IS a writable `$derived` off `tags`, so it re-derives and
	 * a pending tag edit would be discarded by a gesture as innocent as coming back to the tab. So:
	 * only when there is an editor whose conflict this could reveal, and only when no sibling editor
	 * is holding work the refresh would throw away.
	 */
	function handleTabReturn() {
		if (document.visibilityState !== 'visible') return;
		if (!splitEditorActive) return;
		if (panelIsDirty) return;
		invalidateAll();
	}

	/**
	 * A list row's accept has no place to print a refusal (`acceptError` renders inside the proposal
	 * card only), so a refused accept reloads the list and the row shows what it is now: filed since
	 * the page loaded (#1014's 409), split, or gone. Same guard as above, so no held edit is lost.
	 */
	function refreshAfterRefusedAccept() {
		if (panelIsDirty) return;
		invalidateAll();
	}

	const splitsRemoved = $derived(
		form && 'splitsRemoved' in form ? Boolean(form.splitsRemoved) : false
	);

	// Set for exactly one hop, by "Abandonner". Without it, replaying the navigation would be
	// caught by the very guard that asked the question and the dialog would reopen forever.
	let bypassUnsavedGuard = $state(false);
	let pendingNavigation = $state<URL | null>(null);
	// Whether the cancelled navigation stays on this page (a filter, a month) or leaves it.
	let pendingStaysHere = false;

	beforeNavigate((nav) => {
		if (!hasUnsavedChanges || bypassUnsavedGuard) return;
		// Nothing to replay means nothing to ask about. Cancelling here would swallow the gesture
		// with no dialog and no way forward while the editor stays dirty — the user would click and
		// see nothing happen. `nav.to` is null today only for `type: 'leave'`, which is handled
		// below on its own terms, so this is a guard against the API gaining a third case rather
		// than against a reachable state.
		if (!nav.willUnload && !nav.to) return;
		// Cancel FIRST. `beforeNavigate` is synchronous, so there is no awaiting a dialog here: the
		// navigation is stopped unconditionally and replayed later if the user says so.
		nav.cancel();
		// Two facts about this API, verified against SvelteKit's client runtime rather than assumed:
		//   - a cancelled `popstate` is counteracted with `history.go(-delta)`, so the Back button
		//     correctly stays put instead of leaving the address bar one entry ahead of the page;
		//   - for `type: 'leave'` (tab close, external link) the cancel becomes `preventDefault()` on
		//     `beforeunload`, i.e. THE BROWSER'S OWN dialog, not ours. We cannot render over it and
		//     must not try. So "the confirmation always looks the same" is false, and a test written
		//     on that premise would go red for the wrong reason.
		if (nav.willUnload) return;
		pendingNavigation = nav.to?.url ?? null;
		pendingStaysHere = nav.from?.url.pathname === nav.to?.url.pathname;
	});

	/** Counts the navigations given up, so the controls that asked for one show the list as it is. */
	let givenUp = $state(0);

	function keepEditing() {
		if (!pendingNavigation) return;
		pendingNavigation = null;
		givenUp += 1;
		if (classificationMode) return;
		const shown = parseRowsPerPage(String(data.pagination.pageSize));
		document.cookie = rowsPerPageCookie(shown, location.protocol === 'https:');
	}

	async function discardAndNavigate() {
		const target = pendingNavigation;
		pendingNavigation = null;
		if (!target) return;
		bypassUnsavedGuard = true;
		try {
			// `target` is the URL SvelteKit itself produced for the navigation it just handed us, so
			// it is already resolved; `resolve()` takes a route id and would not even type-check here.
			// Another page takes SvelteKit's default reset of focus and scroll, so a screen reader
			// announces it; this page keeps the reader's place, as `noScroll` did before SvelteKit 3,
			// which has one `reset` for both (#1336).
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			await goto(target, pendingStaysHere ? { reset: false } : undefined);
		} finally {
			// In a `finally`, so a rejected navigation (an offline load, a server error) cannot leave
			// the guard permanently switched off — which would silently disarm it for the rest of the
			// session, and a disarmed guard looks exactly like a working one until work is lost.
			bypassUnsavedGuard = false;
		}
	}

	// Whether the id filter is actually active (see the idsFilterNotice snippet). The count shown alongside it is `pagination.totalTransactions`, not
	// the id count: an anchor can point at a transaction since deleted, and the row count is the
	// honest number of what is actually on screen.
	const idsFilterActive = $derived(Boolean(data.filters.ids));

	/**
	 * ON A RÉPARTIE ROW THE CATÉGORIE COLUMN SHOWS THE DOMINANT PART, NOT THE PARENT (design 1l) —
	 * AND UNDER A CATEGORY FILTER IT SHOWS THE MATCHED PART INSTEAD OF THE DOMINANT ONE (PR5).
	 *
	 * The parent keeps a category, but it is a restoration value rather than a display truth:
	 * writing « Alimentation » on a transaction of which 20 € went to Maison is false, and false in
	 * a way that cannot be seen — which is the worst kind. The dot follows the same value, because a
	 * colour disagreeing with the name beside it is a second false statement rather than a decoration.
	 *
	 * `matchedCategoryAllocation` is `null` outside a category filter, so this falls through to the
	 * pre-PR5 rule exactly. Inside one, the dominant category can differ from the one the filter
	 * actually found — a row can be dominated by Alimentation while `?category=Loisirs` matched a
	 * smaller part — and naming the dominant one there would be the same false-but-invisible claim
	 * the badge exists to prevent, just moved one filter later.
	 */
	function rowCategory(tx: (typeof data.transactions)[number]): string {
		return (
			tx.matchedCategoryAllocation?.category ?? tx.splitIndicator?.dominantCategory ?? tx.category
		);
	}

	/**
	 * The matched allocation's amount, but only when it is a genuine FRAGMENT of the row's own
	 * total — never for an unsplit row (its one allocation IS the total) and never when the filter
	 * happens to match every part (their sum is the total too). `null` in both of those cases and
	 * outside a category filter, so the primary amount and the "sur {total}" secondary line both
	 * fall back to the row's own total exactly as before PR5.
	 *
	 * COMPARED AS MAGNITUDES, and that is not defensive rounding — it is what stops this predicate
	 * depending on a sign convention it does not own. `matched.amountCents` is signed by the row's
	 * resolved KIND. `tx.amountCents` is signed by whatever the loader decided, and the two write
	 * paths disagree: manual entry stores a signed value while `import/persist.ts` stores
	 * `Math.abs(...)` and puts the direction in `type`. Compared signed, an unsplit IMPORTED expense
	 * reads -4290 against +4290, reports itself a fragment of itself, and renders « -42,90 € » over
	 * « sur 42,90 € » — the same number twice, one announced as part of the other.
	 *
	 * Found by review on this branch alone, and it does NOT reproduce once the loader signs the
	 * column (a change landing on another branch of this chantier). That is exactly why it is fixed
	 * HERE rather than left to that: a predicate whose correctness rests on a sibling branch's
	 * behaviour regresses silently the day that behaviour is reverted, and nothing would point back
	 * to this line. Magnitudes are true under either convention.
	 */
	function rowPartialMatch(
		tx: (typeof data.transactions)[number]
	): { category: string; amountCents: number } | null {
		const matched = tx.matchedCategoryAllocation;
		return matched && Math.abs(matched.amountCents) !== Math.abs(tx.amountCents) ? matched : null;
	}

	/** The primary amount a row shows: the matched allocation's when it is a genuine fragment (see
	 *  `rowPartialMatch`), the transaction's own total otherwise. */
	function rowAmountCents(tx: (typeof data.transactions)[number]): number {
		return rowPartialMatch(tx)?.amountCents ?? tx.amountCents;
	}

	/** The second line of a partly matched row: « of <the row's own total> ». */
	function rowMatchedOf(tx: (typeof data.transactions)[number]): string {
		return m.transactions_row_matched_of({
			amount: formatCents(tx.amountCents, getLocale(), tx)
		});
	}

	/** The badge renders what it is given, so the sentinel is resolved here rather than inside it. */
	function badgeParts(
		indicator: NonNullable<(typeof data.transactions)[number]['splitIndicator']>
	): Array<{ category: string; amountCents: number }> {
		return indicator.parts.map((part) => ({
			category: categoryDisplayName(part.category),
			amountCents: part.amountCents
		}));
	}

	// Maps the flat { id, name, colorToken: string } rows the load returns into TagChips'
	// TagChipItem shape. `colorToken` arrives as a plain string from the database column, not the
	// closed TagColorToken union; isTagColorToken re-validates it here rather than casting blindly,
	// so a value that somehow fell outside the palette renders TagChips' honest neutral dot instead
	// of a bogus Tailwind class.
	/**
	 * The active tag filter, as a chip. One of the only two surfaces the design lets a tag's colour
	 * leave its 8px dot, and the one where that colour does real work: it says at a glance WHICH
	 * filter is applied, without reading the control.
	 */
	const activeFilterTag = $derived(
		data.filters.tag ? (data.allTags.find((t) => t.id === data.filters.tag) ?? null) : null
	);

	/** Clears the tag filter, keeping every other one. */
	function clearTagFilter() {
		goto(resolve(buildTransactionsHref({ ...data.filters, tag: '' }, {}, { keepIds: false })), {
			reset: false
		});
	}

	/**
	 * The existing tag a typed bulk name resolves to, matched the way the server matches it (folded,
	 * accent-insensitive) rather than by raw string equality.
	 *
	 * The second allowed tinted surface. It answers the question the dialog otherwise leaves open:
	 * whether this is about to add to a tag that already exists, and which one — shown in that
	 * tag's own colour so it is the same object the user sees on their rows.
	 */
	const bulkTagMatch = $derived.by(() => {
		const typed = normalizeForMatch(bulkTagName.trim());
		if (!typed) return null;
		return data.allTags.find((t) => normalizeForMatch(t.name) === typed) ?? null;
	});

	function toTagChipItems(tags: Array<{ id: string; name: string; colorToken: string }>) {
		return tags.map((tag) => ({
			key: tag.id,
			name: tag.name,
			colorToken: isTagColorToken(tag.colorToken) ? (tag.colorToken as TagColorToken) : null
		}));
	}

	/**
	 * Applies one dimension of the filter, from a FilterDropdown selection.
	 *
	 * It navigates rather than submitting the surrounding GET form, and rather than letting the
	 * browser serialise a <select>: the trigger is a button opening a listbox, so there is no form
	 * control holding the value. `data.filters` is the server's own view of the filter, so this
	 * cannot drift from what produced the current page.
	 *
	 * `reset: false` (`keepFocus` before SvelteKit 3) matters and is not decoration. SvelteKit's router blurs the active element and
	 * calls reset_focus() after a client-side navigation, which would throw focus to the body right
	 * after a selection and undo the focus-return the dropdown just performed. The same flag is why
	 * the period arrows on /upcoming-bills stopped stealing focus.
	 */
	function applyFilterDimension(patch: {
		category?: string;
		tag?: string;
		account?: string;
		from?: string;
		to?: string;
		split?: string;
	}) {
		goto(resolve(buildTransactionsHref({ ...data.filters, ...patch }, {}, { keepIds: false })), {
			reset: false
		});
	}

	/**
	 * The category dimension's rows. No counts: the design puts a count on the tag menu only, and
	 * a per-category count is a separate load-shaped decision that has not been taken.
	 */
	const categoryFilterOptions = $derived(
		data.categoryOptions.map((name) => ({ value: name, label: categoryDisplayName(name) }))
	);

	/**
	 * The tag dimension's rows, alphabetical, always — one arrives with a name in mind, not with a
	 * volume, and a count-descending order would move rows on every filter change so a tag's
	 * position could never be memorised. Zero counts keep their alphabetical place, dimmed.
	 *
	 * A missing `tagCounts` (the server could not answer) is NOT zero: it yields `null`, which the
	 * dropdown renders as a placeholder rather than a digit, and leaves every row selectable —
	 * waiting on a count before choosing a name you already know would be absurd.
	 */
	const tagFilterOptions = $derived(
		data.allTags.map((tag) => {
			const count = data.tagCounts?.find((c) => c.tagId === tag.id)?.count ?? null;
			return {
				value: tag.id,
				label: tag.name,
				count: data.tagCounts === null ? null : (count ?? 0),
				// Reachable by the arrows so its state is announced, never activable: selecting it
				// would apply a filter the menu has just said returns nothing. Hiding it instead
				// would be indistinguishable from a deletion — and since a tag on zero transactions
				// really does disappear on its own, that confusion has a concrete cost.
				disabled: data.tagCounts !== null && (count ?? 0) === 0,
				swatchClass: isTagColorToken(tag.colorToken) ? tagColorBgClass(tag.colorToken) : undefined
			};
		})
	);

	/**
	 * The total for the "Toutes" return row: the filtered set with the tag dimension removed.
	 *
	 * `tagScopeTotal`, NOT `pagination.totalTransactions`. The latter is the tag-FILTERED total, so
	 * with `?tag=Portugal` active it rendered "Toutes 1" beside "Portugal 1" — telling the user that
	 * clearing the filter would change nothing, on the one row whose entire job is to say how much
	 * is waiting outside the current tag.
	 */
	const tagFilterAllCount = $derived(data.tagCounts === null ? null : data.tagScopeTotal);

	const activeCategoryLabel = $derived(
		data.filters.category
			? m.transactions_filter_active_trigger({
					dimension: m.transactions_filter_dimension_category(),
					value: categoryDisplayName(data.filters.category)
				})
			: undefined
	);

	/** Rendered from two accounts up: with one, the filter could only return the whole list. */
	const accountFilterOptions = $derived(
		data.accounts.map(({ id, name }) => ({ value: id, label: name }))
	);
	const accountFilterAvailable = $derived(data.accounts.length > 1);
	const activeAccountName = $derived(
		data.accounts.find(({ id }) => id === data.filters.account)?.name
	);
	const activeAccountLabel = $derived(
		activeAccountName
			? m.transactions_filter_active_trigger({
					dimension: m.transactions_account_label(),
					value: activeAccountName
				})
			: undefined
	);

	const activeTagLabel = $derived(
		activeFilterTag
			? m.transactions_filter_active_trigger({
					dimension: m.tags_filter_dimension(),
					value: activeFilterTag.name
				})
			: undefined
	);

	/**
	 * The Répartition dimension. Exactly two rows plus the « Toutes » return row the component
	 * renders itself — "trois rangées, jamais plus".
	 *
	 * The zero row is written « 0 » and aria-disabled, following the tag rows, and the design notes
	 * that it can only ever be « Non répartie »: the control is not rendered at all until at least
	 * one répartition exists, so the répartie count cannot be zero while this list is on screen.
	 * The disabled flag is still computed from the count rather than hard-coded to the unsplit row —
	 * a rule derived from data outlives the reasoning that made it true today.
	 */
	const splitFilterOptions = $derived([
		{
			value: 'split',
			label: m.splits_filter_option_split(),
			count: data.splitCounts?.splitCount ?? null,
			disabled: data.splitCounts !== null && data.splitCounts.splitCount === 0
		},
		{
			value: 'unsplit',
			label: m.splits_filter_option_unsplit(),
			count: data.splitCounts?.unsplitCount ?? null,
			disabled: data.splitCounts !== null && data.splitCounts.unsplitCount === 0
		}
	]);

	const splitFilterAllCount = $derived(
		data.splitCounts === null ? null : data.splitCounts.splitCount + data.splitCounts.unsplitCount
	);

	const activeSplitLabel = $derived(
		data.filters.split === 'all'
			? undefined
			: m.transactions_filter_active_trigger({
					dimension: m.splits_filter_dimension(),
					value:
						data.filters.split === 'split'
							? m.splits_filter_option_split()
							: m.splits_filter_option_unsplit()
				})
	);

	/**
	 * Phone only: every dimension lives in one « Filtres » sheet, and only the ones that narrow the
	 * list show under the search, each with its own way to clear it (#1979). The search stays in view.
	 */
	let mobileFiltersOpen = $state(false);
	let mobilePeriod = $state<ReturnType<typeof PeriodFilter>>();
	const mobilePeriodLabel = $derived(mobilePeriod?.valueText() ?? '');
	/** The rare choices of the search show once the field is entered (#1979). */
	let mobileSearchOpen = $state(false);

	/** What waits for the member, one line on a phone (#1979). */
	let lateTransfers = $state(0);
	/** What came with the page counts at once, on the server too; a later answer counts when it is in. */
	const proposedTransfers = $derived(
		data.transferProposals
			? data.transferProposals.pairs.length && data.transferProposals.total
			: lateTransfers
	);
	let waitingOpen = $state(false);
	/** Nothing else waits on screen while the pile is being classified. */
	const waitingLine = $derived(
		classificationMode
			? ''
			: [
					data.uncategorizedCount > 0
						? m.transactions_waiting_classify({ count: data.uncategorizedCount })
						: '',
					proposedTransfers === 1
						? m.transactions_waiting_transfers_one()
						: proposedTransfers > 1
							? m.transactions_waiting_transfers_many({ count: proposedTransfers })
							: ''
				]
					.filter(Boolean)
					.join(' · ')
	);
	let mobileFilterSubDimension = $state<'category' | 'tag' | 'account' | 'split' | null>(null);

	/** Leaving an untouched search folds its choices back. A tap on nothing says nothing (`null`). */
	function closeIdleMobileSearch(event: FocusEvent & { currentTarget: HTMLFormElement }) {
		const form = event.currentTarget;
		const next = event.relatedTarget as Node | null;
		if (!next || form.contains(next)) return;
		const fold = () => {
			if (form.contains(document.activeElement)) return;
			if (new FormData(form).get('q') === data.filters.q) mobileSearchOpen = false;
		};
		// Folding under a press would move what is being pressed: the click comes first.
		if (document.querySelector(':active')) {
			window.addEventListener('click', () => setTimeout(fold), { once: true });
		} else fold();
	}

	function closeMobileFiltersSheet() {
		mobileFiltersOpen = false;
	}

	function closeMobileFilterSubSheet() {
		mobileFilterSubDimension = null;
	}

	type Tab = { t: string; label: string; badge?: number };
	const TABS: Tab[] = [
		{ t: 'all', label: m.transactions_filter_all() },
		{ t: 'expense', label: m.reports_kpi_expense() },
		{ t: 'income', label: m.reports_kpi_income() }
	];
	const visibleTabs = $derived<Tab[]>(
		data.uncategorizedCount > 0 || data.filters.type === 'classify'
			? [
					...TABS,
					{
						t: 'classify',
						label: m.transactions_classify_tab_label(),
						badge: data.uncategorizedCount
					}
				]
			: TABS
	);

	/** The type in force, by name. The pile to classify has a card of its own while it holds a row. */
	const activeType = $derived(
		data.filters.type === 'all' || (classificationMode && data.uncategorizedCount > 0)
			? ''
			: visibleTabs.find(({ t }) => t === data.filters.type)?.label
	);

	/** Every dimension of the sheet that narrows the list; each also has its chip under the search. */
	const activeMobileFilterDimensionCount = $derived(
		[
			activeType,
			data.filters.category,
			activeFilterTag,
			activeAccountName,
			data.filters.from || data.filters.to,
			data.splitFilterAvailable && data.filters.split !== 'all'
		].filter(Boolean).length
	);

	const mobileFiltersTriggerAriaLabel = $derived(
		activeMobileFilterDimensionCount === 0
			? m.transactions_filters_sheet_label()
			: activeMobileFilterDimensionCount === 1
				? m.transactions_filters_sheet_aria_one({ count: activeMobileFilterDimensionCount })
				: m.transactions_filters_sheet_aria_many({ count: activeMobileFilterDimensionCount })
	);

	/**
	 * The validation button says how many results the CURRENT filter set already returns, never
	 * "Appliquer": a selection made in the sub-sheet has already navigated — applyFilterDimension
	 * calls goto() immediately, same as the desktop dropdown — so `pagination.totalTransactions`
	 * is already the answer by the time this button is visible. Nothing is pending behind it.
	 */
	const mobileFiltersApplyLabel = $derived(
		data.pagination.totalTransactions === 1
			? m.transactions_filters_sheet_apply_one({ count: data.pagination.totalTransactions })
			: m.transactions_filters_sheet_apply_many({ count: data.pagination.totalTransactions })
	);

	// Same re-validation, for TagPicker's option list (TransactionTagsEditor -> TagPicker), whose
	// TagPickerOption.colorToken is the closed union rather than the raw database string. A row
	// that somehow failed the check is dropped rather than coerced: TagPicker has no "unknown
	// colour" rendering path the way TagChips does, so there is nothing honest to show for it.
	const allTagOptions = $derived(
		data.allTags.flatMap((tag) =>
			isTagColorToken(tag.colorToken) ? [{ ...tag, colorToken: tag.colorToken }] : []
		)
	);

	// Gates the bulk-tag trigger (design 6.5: "enabled only when a filter is active") and, by
	// construction, the dialog's own filter description below — the same fields decide both,
	// so the trigger can never be enabled on a state the dialog would describe as empty. `type`
	// (the Toutes/Dépenses/Revenus/À classer tabs) is deliberately NOT one of them: this codebase's
	// vocabulary reserves "filter" for the narrowing controls the design lists by name (period,
	// category, search term, tag) and the account beside them, the tab is a view. An invalid range/search must not enable it
	// either — a dialog naming an error as if it were a set of transactions is worse than a
	// momentarily inert button.
	const bulkTagFilterActive = $derived(
		Boolean(
			(data.filters.category ||
				data.filters.tag ||
				data.filters.account ||
				data.filters.from ||
				data.filters.to ||
				data.filters.q) &&
			!data.dateRangeError &&
			!data.queryError
		)
	);

	/**
	 * The trigger writes its own scope: "Étiqueter les 6 résultats", never a bare verb.
	 *
	 * The design puts the count in the LABEL and says why: "on sait ce qu'on va toucher avant même
	 * d'ouvrir la modale". Shipping it as "Appliquer une étiquette" moved that knowledge one click
	 * later, into the ConfirmDialog — which names the count correctly, but only once the user has
	 * already committed to opening it. Observed live against a filter matching 66 rows, and again
	 * at 301: nothing on the button said so.
	 *
	 * It is also what answers "should a `.*` regex, matching every row, count as a filter?" — it
	 * does, and it now announces itself as the whole set before anything opens, which is what the
	 * question was really asking for. Comparing the filtered count against the unfiltered total
	 * instead would disable the button on coincidence (one category that happens to match
	 * everything) and make the disabled hint's "activate a filter first" a false statement.
	 *
	 * `pagination.totalTransactions` is the FILTERED set size, not the page's — the same number the
	 * dialog quotes, so the two can never disagree.
	 */
	/**
	 * Whether ANY narrowing filter is on. Distinct from `bulkTagFilterActive`, which additionally
	 * requires the filter to be valid: an invalid range or regex still means the user is filtering
	 * (so the summary row must offer "Réinitialiser") while the bulk action must stay inert (a
	 * dialog naming an error as if it were a set of transactions is worse than a dead button).
	 */
	/**
	 * The two column sets, switched by the selection alone.
	 *
	 * Selected — `1fr / 140 / 190 / 110` — is TODAY'S set, byte for byte. The unselected set is the
	 * one that gains air; nothing is taken away when the panel opens, so a user who has learnt where
	 * a column sits does not find it moved. The chip cap (110px, in `TagChips`) is the same figure in
	 * both: the column breathes, the chip does not grow.
	 *
	 * The narrowing is strictly HORIZONTAL and carries no transition on purpose. Animating it over
	 * 160ms moves the targets during the exact window in which a user chains a second gesture, and
	 * `prefers-reduced-motion` would have to remove it anyway — two behaviours specified for one
	 * aesthetic gain. The row aimed at therefore stays on its own line at its exact ordinate.
	 */
	const detailOpen = $derived(data.selectedTransaction !== null);
	/**
	 * CATÉGORIE IS 176/200, NOT THE PLATE'S 140/160, AND THE PLATE'S OWN FIGURE IS WHAT MOVED.
	 *
	 * 1m states « à 140 px, "Alimentation" plus le badge occupent 126 px des 140 disponibles ». That
	 * measured the wrong box: 140 is the COLUMN, and `px-4` on the inner block takes 16 + 16, so the
	 * usable content is 108. Measured in Chromium at 14px, the real figures are dot 8 + gap 6 + name,
	 * plus gap 6 + badge 24 when the row is répartie:
	 *
	 *   Alimentation        79.28 → 93.28 plain, 123.28 with the badge
	 *   Abonnements         87.11 → 101.11 plain, 131.11 with the badge
	 *   Factures & énergie 115.56 → 129.56 plain   (the longest DEFAULT category)
	 *   Produits ménagers  118.03 → 132.03 plain   (a user-authored one, and the reported case)
	 *
	 * So at 108 the plate's own demonstration row truncates, and « Abonnements » truncates at the
	 * roomy set too. 184 gives 152 of content — 138 to the name on a plain row, 108 with a badge —
	 * and 200 gives 168, i.e. 154 plain and 124 with a badge. Both hold every label above on a plain
	 * row, including the 134.28 of « Loisirs et équipement », which 176 still cut by four pixels.
	 * A répartie row is a different promise and the plate makes it explicitly: « l'ellipse fait son
	 * travail sans que le décompte ne cède » — the badge is `shrink-0`, so what gives way there is
	 * the name, never the count.
	 *
	 * THE 36/40 px COME FROM LIBELLÉ, THE 1fr COLUMN, AND FROM NOTHING ELSE. Étiquettes has no slack
	 * to give: `TagChips` caps a chip at 110px, so two chips already exceed the 158 of content that
	 * 190 leaves — the column is at its own minimum, and it is empty in the reported fixture only by
	 * accident of that data. Libellé measured 682.5 roomy and 348.5 open against a `max-w-[260px]`
	 * label, so it is the only column carrying real slack; after the change it is 642.5 and 304.5,
	 * both still above the 292 that cap plus padding needs.
	 */
	const colCategory = $derived(detailOpen ? 'w-[184px]' : 'w-[200px]');
	/**
	 * Montant is as wide as the page's longest amount needs, from its usual width up, and Libellé
	 * gives the difference (#1744). The steps are a closed set, so the column stands still from one
	 * page of ordinary amounts to the next. The last one holds ten billion with three decimals.
	 */
	const colAmount = $derived.by(() => {
		const need =
			32 +
			Math.max(
				0,
				...data.transactions.flatMap((tx) => [
					textPx(formatCents(rowAmountCents(tx), getLocale(), tx), 14),
					rowPartialMatch(tx) ? textPx(rowMatchedOf(tx), 12) : 0
				])
			);
		if (need <= 110 && detailOpen) return 'w-[110px]';
		if (need <= 130) return 'w-[130px]';
		if (need <= 170) return 'w-[170px]';
		return 'w-[210px]';
	});
	/**
	 * The columns the member keeps, in their order. Read once, then the page's own: an answer asked
	 * for before the last change would bring the old choice back.
	 */
	let shownColumns = $state.raw<readonly TransactionColumn[]>(untrack(() => data.columns));
	function keepColumns(next: readonly TransactionColumn[]) {
		shownColumns = next;
		document.cookie = columnsCookie(next, TRANSACTION_COLUMNS, location.protocol === 'https:');
	}
	const columnFits = (key: TransactionColumn) =>
		document.querySelector(`th[data-key="${key}"]`)?.checkVisibility() ?? true;
	const crowded = $derived(shownColumns.some((key) => TRANSACTION_COLUMNS.extra.includes(key)));
	/** Étiquettes gives its room to a widened Montant, or to a column added, when no row of the page
	 *  has a tag. */
	const colTags = $derived.by(() => {
		if (detailOpen) return 'w-[190px]';
		const empty = data.transactions.every((tx) => tx.tags.length === 0);
		if (crowded) return empty ? 'w-[120px]' : 'w-[190px]';
		// Below xl the label would be left with less than its neighbours.
		return empty && colAmount !== 'w-[130px]' ? 'w-[120px]' : 'w-[190px] xl:w-[240px]';
	});
	/**
	 * Where the table has not room for both, Étiquettes or Date steps aside, never the label: tags
	 * keep their column on a page that has some, and the date joins the label. At 1280 the open panel
	 * leaves room for neither (#1514), and holds the row's tags itself. `folded`: what stands in for
	 * the Date column, its day in the label and its order in the menu. A Date the member hid leaves no
	 * day behind, and its order stays in the menu.
	 */
	const narrow = $derived.by(() => {
		const { folded, ...steps } = steppedAside;
		return shownColumns.includes('date')
			? { ...steps, day: folded, order: folded }
			: { ...steps, day: 'hidden', order: '' };
	});
	const steppedAside = $derived.by(() => {
		const tagged =
			shownColumns.includes('tags') && data.transactions.some((tx) => tx.tags.length > 0);
		if (detailOpen)
			return tagged
				? { date: 'hidden', tags: 'xl:hidden 2xl:table-cell', folded: '' }
				: {
						date: 'xl:hidden 2xl:table-cell',
						tags: 'hidden',
						folded: 'hidden xl:block 2xl:hidden'
					};
		return tagged
			? {
					date: 'hidden xl:table-cell',
					// The assistant beside the page takes the room of one more column.
					tags: 'max-[80rem]:in-data-assistant-open:hidden',
					folded: 'xl:hidden'
				}
			: {
					date: 'max-[80rem]:in-data-assistant-open:hidden',
					tags: 'hidden xl:table-cell',
					folded: 'hidden max-[80rem]:in-data-assistant-open:block'
				};
	});

	type ListedTransaction = (typeof data.transactions)[number];
	const COLUMN_LABELS: Record<TransactionColumn, string> = {
		date: m.transactions_table_date(),
		label: m.transactions_table_label(),
		category: m.transactions_table_category(),
		tags: m.transactions_table_tags(),
		account: m.transactions_account_label(),
		nature: m.transactions_summary_nature(),
		note: m.transactions_table_note(),
		amount: m.transactions_table_amount()
	};
	/** The open panel holds what an added column says, and takes its room. */
	const extra = $derived({
		width: 'w-[160px]',
		shown: detailOpen ? 'xl:hidden' : ''
	});
	/** The label takes what the others leave. A tag column is there even without a tag, so that a
	 *  first one moves nothing. */
	const drawn: Record<
		TransactionColumn,
		Omit<DataColumn<ListedTransaction>, 'key' | 'label'>
	> = $derived({
		date: { cell: dateCell, width: 'w-[120px]', shown: narrow.date },
		label: { cell: labelCell },
		category: { cell: categoryCell, width: colCategory },
		tags: { cell: tagsCell, width: colTags, shown: narrow.tags },
		account: { cell: accountCell, ...extra },
		nature: { cell: natureCell, ...extra },
		note: { cell: noteCell, ...extra },
		amount: { cell: amountCell, width: colAmount, end: true }
	});
	const columns: DataColumn<ListedTransaction>[] = $derived(
		shownColumns.map((key) => ({ key, label: COLUMN_LABELS[key], ...drawn[key] }))
	);
	const accountNames = $derived(new Map(data.accounts.map(({ id, name }) => [id, name])));
	const textAction = `inline-flex min-h-11 items-center -mx-1 rounded px-1 text-sm font-medium text-zinc-900 underline decoration-zinc-400 underline-offset-4 hover:decoration-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none aria-disabled:cursor-default aria-disabled:opacity-60 ${transitionHover}`;
	/** One row that shows a part writes a second line: every row of its page takes that height. */
	const rowHeight = $derived(data.transactions.some(rowPartialMatch) ? 'h-17' : '');
	const rowAttributes = (tx: ListedTransaction) => ({
		class: `${rowStateClass(tx.id)} ${rowHeight} ${heldRow}`,
		'data-pick-row': tx.id,
		'data-testid': `tx-row-${tx.id}`,
		'aria-current': data.selectedTransaction?.id === tx.id ? ('true' as const) : undefined
	});

	const sort = $derived(parseTableSort(data.filters.sort || null, TRANSACTION_SORT));
	// A new order starts at its first page.
	const buildSortHref = (next: TransactionSort) =>
		buildTransactionsHref(
			{ ...data.filters, sort: sortParam(next, TRANSACTION_SORT) },
			{},
			{ keepIds: true }
		);
	/** The same orders in words, where no column title can carry them. */
	const SORT_CHOICES = [
		{ value: 'date:desc', label: m.transactions_sort_newest() },
		{ value: 'date:asc', label: m.transactions_sort_oldest() },
		{ value: 'amount:asc', label: m.transactions_sort_expenses() },
		{ value: 'amount:desc', label: m.transactions_sort_income() }
	];
	/** Offered once a smaller page would change something; the pile keeps its own size. */
	const canResize = $derived(
		!classificationMode && data.pagination.totalTransactions > PAGE_SIZES[0]
	);
	const hasFoot = $derived(canResize || data.pagination.hasPrevious || data.pagination.hasNext);
	/** Days head the phone's rows only while the rows follow them. */
	const byDay = $derived(!classificationMode && sort.key === 'date');
	const manyRows = $derived(data.pagination.totalTransactions > 1);
	/** A phone reads ten rows at a glance; an order already chosen keeps its menu. */
	const worthSorting = $derived(
		data.pagination.totalTransactions > 10 || sort.key !== 'date' || sort.dir !== 'desc'
	);

	/**
	 * How a row says it is the selected one.
	 *
	 * NOT `aria-selected`. That attribute is only supported on `option`, `row` inside a
	 * `grid`/`treegrid`, `tab`, `columnheader`, `rowheader` and `gridcell`. This is a plain
	 * `<table>`: a `<tr>` does get the implicit `row` role, but outside a grid that role does not
	 * support `aria-selected`, so setting it is invalid ARIA that assistive technology may ignore or
	 * misreport. Adopting `role="grid"` to make it valid is not a one-attribute change — it obliges
	 * the full grid keyboard model (arrows cell to cell, Home/End, one tab stop with roving
	 * tabindex) for the entire transactions table, changing how every existing user navigates it.
	 *
	 * `aria-current="true"` is what is actually true here: selecting a row is a NAVIGATION (the label
	 * is an `<a href="?selected=id">` and the server answers with `selectedTransaction`), and
	 * `aria-current` means exactly "the current item within a set of related items". It is a global
	 * attribute, valid on any element.
	 *
	 * The 3px black left edge is the non-chromatic half of the signal, and it is the half the design
	 * actually protects: it doubles the zinc-50 fill so selection never rests on a shade of grey.
	 * Unselected rows carry the same 3px in `transparent` — without it, selecting a row would shift
	 * every cell 3px to the right, which is the horizontal twin of the vertical jump this whole
	 * reflow exists to avoid.
	 */
	function rowStateClass(id: string): string {
		if (selection.on) return '';
		return data.selectedTransaction?.id === id
			? 'border-l-[3px] border-l-zinc-900 bg-zinc-50 ring-1 ring-zinc-900/10 ring-inset'
			: 'border-l-[3px] border-l-transparent hover:bg-zinc-50/50';
	}

	const anyFilterActive = $derived(
		Boolean(
			data.filters.category ||
			data.filters.tag ||
			data.filters.account ||
			data.filters.from ||
			data.filters.to ||
			data.filters.q
		)
	);

	/**
	 * The trigger is RENDERED whenever a filter is active and merely inert when it cannot act —
	 * including when the user owns no tag at all. Deliberately unlike the tag FILTER, which is not
	 * rendered at all in that case: a filter with no possible value has nothing to offer, whereas an
	 * unavailable action has to teach the condition under which it becomes available.
	 */
	const bulkTagEnabled = $derived(
		bulkTagFilterActive && data.allTags.length > 0 && data.pagination.totalTransactions > 0
	);

	/**
	 * Why the trigger is inert, in the three states where it is rendered and cannot act.
	 *
	 * There is deliberately no "activate a filter first" branch any more. The trigger is not
	 * rendered at all without a filter — its absence IS that message, and tagging 142 transactions
	 * in one gesture is out of scope by design: the trigger is born with the first filter, which is
	 * what defines it. Keeping the old sentence would have made it fire in the one remaining case
	 * that reaches it, an INVALID filter, where "activate a filter first" is simply false: one is
	 * active, it just does not parse.
	 */
	const bulkTagDisabledReason = $derived(
		!bulkTagFilterActive
			? m.tags_bulk_cta_invalid_filter_hint()
			: data.allTags.length === 0
				? m.tags_bulk_cta_no_tags_hint()
				: m.tags_bulk_cta_no_results_hint()
	);

	const bulkTagCtaLabel = $derived(
		!bulkTagEnabled
			? m.tags_bulk_cta_disabled()
			: data.pagination.totalTransactions === 1
				? m.tags_bulk_cta_one()
				: m.tags_bulk_cta_many({ count: data.pagination.totalTransactions })
	);

	/**
	 * Human description of the active filter for the bulk-tag ConfirmDialog, built from the exact
	 * same fields as `bulkTagFilterActive`. A count alone is ambiguous — it lets a stale or
	 * partially-applied filter pass unnoticed — so the dialog must say WHICH transactions, not just
	 * how many (task 6.2 step 3). Joined with " · ", the same ad-hoc separator `sheetMeta` in
	 * upcoming-bills/+page.svelte already uses for fragment lists: punctuation, not translated
	 * content.
	 */
	function describeBulkTagFilter(): string[] {
		const fragments: string[] = [];
		if (data.filters.from && data.filters.to) {
			fragments.push(
				m.tags_bulk_filter_period_between({
					from: formatDate(data.filters.from),
					to: formatDate(data.filters.to)
				})
			);
		} else if (data.filters.from) {
			fragments.push(m.tags_bulk_filter_period_from({ from: formatDate(data.filters.from) }));
		} else if (data.filters.to) {
			fragments.push(m.tags_bulk_filter_period_until({ to: formatDate(data.filters.to) }));
		}
		if (data.filters.category) {
			fragments.push(
				m.tags_bulk_filter_category({ category: categoryDisplayName(data.filters.category) })
			);
		}
		if (data.filters.q) {
			fragments.push(m.tags_bulk_filter_search({ query: data.filters.q }));
		}
		if (data.filters.tag) {
			const tagName = data.allTags.find((t) => t.id === data.filters.tag)?.name ?? '';
			if (tagName) fragments.push(m.tags_bulk_filter_tag({ tag: tagName }));
		}
		if (activeAccountLabel) fragments.push(activeAccountLabel);
		return fragments;
	}

	function openBulkTag(): void {
		if (!bulkTagFilterActive && !selection.on) return;
		bulkTagName = '';
		bulkTagOpen = true;
	}

	const bulkTagCount = $derived(selection.on ? selection.size : data.pagination.totalTransactions);

	function closeBulkTag(): void {
		bulkTagOpen = false;
	}

	// The action URL is built from the SAME filters `?/bulkTag` reads server-side
	// (via `resolveTransactionScope` in $lib/server/transactions/scope.ts, driven from
	// `url.searchParams`), because the plain shorthand `action="?/bulkTag"` would resolve against
	// the current URL and REPLACE its query string entirely — dropping every active filter and
	// applying the tag to an unfiltered set. `buildTransactionsHref` already emits exactly the
	// params `resolveTransactionScope` consumes (q, qMode, category, from, to, importBatch, tag,
	// type, ids), so appending the bare action marker to it keeps the two in lockstep with no
	// separate list to maintain.
	const bulkTagActionHref = $derived(
		`${buildTransactionsHref(data.filters, {}, { keepIds: true })}&/bulkTag`
	);

	const bulkTagResult = $derived(form && 'bulkTagResult' in form ? form.bulkTagResult : null);
	const bulkTagEmpty = $derived(form && 'bulkTagEmpty' in form ? form.bulkTagEmpty : false);
	const undoBulkTagSuccess = $derived(
		form && 'undoBulkTagSuccess' in form ? form.undoBulkTagSuccess : false
	);

	// Closes the dialog on any successful outcome (applied or empty); an error leaves it open so
	// `form.bulkTagError` renders next to the field the user just submitted, same as the delete
	// confirmation's own `form?.deleteError`.
	$effect(() => {
		if (bulkTagResult || bulkTagEmpty) bulkTagOpen = false;
	});

	/**
	 * The panel's editors are reset from the load, and the question this answers is WHEN.
	 *
	 * "Every fresh `data`" was the answer, and it was the right one for as long as a submit in this
	 * panel was a NAVIGATION: a fresh `data` and a new screen were the same event, so resetting on
	 * one was resetting on the other. `use:enhance` on this panel's forms split them apart. A save in
	 * one form now re-runs the load while its three siblings stay mounted, and resetting them there
	 * discards work in progress with no dialog and no banner. Measured at 1280: a category picked and
	 * not saved, a tag chip picked and not saved, and an open accordion, all three gone after saving
	 * the nature in the section between them.
	 *
	 * So each line below now names the event it actually cares about. `handleTabReturn` states the
	 * same rule from the other side and answers it by refusing to refresh at all while any editor is
	 * dirty; this is that rule made local, so the refresh no longer has to choose between being
	 * correct and being safe. `TransactionTagsEditor` owns the same decision for its own selection.
	 *
	 * The trackers are plain `let`: they are this effect's memory of what it last acted on, read and
	 * written nowhere else and rendered by nothing, and making them `$state` would feed the effect's
	 * own writes back into its dependencies.
	 */
	let lastSelectedId: string | null = null;
	let lastServerCategory: string | null = null;
	let lastServerNature: string | null = null;
	let lastSplitPartsSignature: string | null = null;

	$effect(() => {
		const tx = data.selectedTransaction;
		const serverCategory = tx?.manualCategory ?? '';
		const serverNature = tx?.manualNature ?? '';
		const partsSignature = splitPartsSignature;
		const rowChanged = (tx?.id ?? null) !== lastSelectedId;

		// A value the user has changed and not saved is overwritten only when the SERVER's value for
		// it moved: a save landing, « Réinitialiser » clearing it, or another tab. Both of those still
		// have to reach here, which is why this is not simply "never reset" — « Réinitialiser »
		// submits an empty value and leaves the local one untouched, so without this line the field
		// would go on showing the category the server no longer holds.
		if (rowChanged || serverCategory !== lastServerCategory) manualCategoryValue = serverCategory;
		if (rowChanged || serverNature !== lastServerNature) manualNatureValue = serverNature;
		// An editor opened on one transaction must not be found open on the next one. The same one
		// reloading is not the next one.
		if (rowChanged) openSections = new Set();
		// « Saved » is about the row that was saved.
		if (rowChanged)
			for (const saved of [categorySaved, natureSaved, tagsSaved, noteSaved]) saved.clear();
		// The DRAFT only, never a real répartition: `splitParts` is what keeps a saved one on screen.
		// Keyed on the parts rather than on the row so that REMOVING a répartition still collapses the
		// editor, which is what closing it on every load used to do by accident.
		if (rowChanged || partsSignature !== lastSplitPartsSignature) splitDraftOpen = false;

		lastSelectedId = tx?.id ?? null;
		lastServerCategory = serverCategory;
		lastServerNature = serverNature;
		lastSplitPartsSignature = partsSignature;
		// Only dismiss a pending delete confirmation when the user actively switches to a
		// *different* transaction (desktop: clicking another row). Deselecting to null — which
		// is exactly what the mobile flow does to close the sheet behind the dialog — must not
		// close it; pendingDelete already carries what the dialog needs independently.
		if (pendingDelete && tx && tx.id !== pendingDelete.id) {
			deleteConfirmOpen = false;
			pendingDelete = null;
		}
	});

	function openDeleteConfirm(
		tx: {
			id: string;
			payee: string;
			amountCents: number;
			lockedBy: string | null;
		} & Denomination
	) {
		pendingDelete = {
			id: tx.id,
			label: tx.payee,
			amountCents: tx.amountCents,
			currency: tx.currency,
			exponent: tx.exponent,
			// The panel's own transaction is the only one that can be deleted from here.
			receiptCount: data.selectedReceipts.length,
			lockedBy: tx.lockedBy
		};
		deleteConfirmOpen = true;
	}

	function closeDeleteConfirm() {
		deleteConfirmOpen = false;
		pendingDelete = null;
	}

	function toggleSection(id: string) {
		// Plain Set + copy-and-reassign idiom (not SvelteSet): already correct and tested as-is;
		// migrating to SvelteSet's in-place add()/delete() is a real reactivity-pattern change,
		// deferred rather than forced during this lint cleanup.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const next = new Set(openSections);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		openSections = next;
	}

	function getCategoryColor(categoryName: string): string {
		return hexToBgClass(categoryColor(data.categoryColors, categoryName));
	}

	const CURRENT_YEAR = new Date().getFullYear();
	function formatDate(dateStr: string): string {
		const [y, m, d] = dateStr.split('-').map(Number);
		const monthName = new Date(y, m - 1, 1).toLocaleString(getLocale(), { month: 'long' });
		return y === CURRENT_YEAR ? `${d} ${monthName}` : `${d} ${monthName} ${y}`;
	}

	const momentFormatter = new Intl.DateTimeFormat(getLocale(), {
		dateStyle: 'medium',
		timeStyle: 'short'
	});
	const formatMoment = (iso: string) => momentFormatter.format(new Date(iso));

	function formatNatureLabel(nature: string | null): string {
		return nature && isTransactionNature(nature) ? natureLabel(nature) : m.nature_uncategorized();
	}

	function formatNatureSource(source: string) {
		if (source === 'manual') return m.transactions_nature_source_manual();
		if (source === 'category') return m.transactions_nature_source_category();
		return m.transactions_nature_source_default();
	}

	// Always passes the DESTINATION tab, never {}. An absent override means "keep the ambient
	// filter", which is what paging needs and the exact opposite of what a filter tab needs:
	// passing {} for 'all' made the "Toutes" tab re-emit the filter it exists to clear.
	const buildFilterHref = (filterType: string) =>
		buildTransactionsHref(data.filters, { type: filterType }, { keepIds: false });
	/**
	 * The over-cap banner's escape route, and NOT `buildFilterHref`.
	 *
	 * `buildFilterHref` drops `?ids=` on purpose — a tab switch visibly changes the list, so the user
	 * should see they left "the transactions linked to this bill" behind. That rule is right for a
	 * tab and wrong here: the count in the banner was MEASURED inside the id filter, so a link that
	 * drops it lands the user somewhere the number does not describe. A banner that names a figure
	 * has to carry every filter that figure was measured under.
	 *
	 * Unreachable today only by coincidence: `MAX_TRANSACTION_ID_FILTER` caps `?ids=` at 250 and
	 * `MAX_BULK_TAG_TRANSACTIONS` is also 250, so the over-cap gate cannot open while an id filter is
	 * active. Both constants document that they are free to diverge, and the day either moves this
	 * becomes a false claim with a number the user can check — the /upcoming-bills defect from #99,
	 * in the feature whose own comment cites #99 as the reason to compute the count at all.
	 */
	const buildBulkFallbackHref = (kind: string) =>
		buildTransactionsHref(data.filters, { type: kind }, { keepIds: true });

	const buildPageHref = (page: number) =>
		buildTransactionsHref(data.filters, { page: String(page) }, { keepIds: true });
	const buildSelectedHref = (id: string) =>
		buildTransactionsHref(
			data.filters,
			{ page: String(data.pagination.page), selected: id },
			{ keepIds: true }
		);
	// Closing the panel is a navigation dropping `selected`, not a local flag: the selection lives in
	// the URL, so a component-level `open = false` would be undone by the next reload or Back. The
	// param is OMITTED rather than emitted empty — `{ selected: '' }` would put a bare `selected=` in
	// the address bar, which reads as a broken link even though the server treats it as no selection.
	const buildDeselectedHref = () =>
		buildTransactionsHref(data.filters, { page: String(data.pagination.page) }, { keepIds: true });
	/**
	 * The row's own link toggles. A second click on the already-selected row closes the panel, which
	 * is one of the four closing gestures; the other three are the header cross, Escape from inside
	 * the panel, and — deliberately — NOT a click beside it. The panel is not modal, so it has no
	 * outside; a click-away would close it every time the user reached for anything else on the page.
	 */
	const buildRowHref = (id: string) =>
		data.selectedTransaction?.id === id ? buildDeselectedHref() : buildSelectedHref(id);

	/**
	 * The action URL for every POST form inside the detail panel, carrying the CURRENT selection and
	 * filters through the submit.
	 *
	 * A bare `action="?/saveSplits"` posts to `/transactions?/saveSplits`, and that query string is
	 * the WHOLE query string — `selected` goes with it, so the panel the form lives in is gone by the
	 * time the response renders. Measured, not reasoned: the first e2e run of the split flow saved the
	 * répartition correctly (the Répartition filter appeared, which only happens once the user owns a
	 * part) and then found no success banner, because there was no panel left to hold one. SvelteKit
	 * reads the action from the search param whose key starts with `/`, so every other param riding
	 * along is preserved rather than parsed.
	 *
	 * ONE builder for the panel's forms rather than one derived each. The répartition carried the
	 * selection while manual category, manual nature and étiquettes did not, and sibling forms
	 * behaving two different ways is the drift this repository keeps finding: the fix lands on the
	 * site that was noticed and the others go on shipping the defect.
	 *
	 * THE VERDICT FOR THE FORMS THAT DO NOT USE THIS, recorded here because #200 asked for it and
	 * because this is where the next person adding a form will be looking. `acceptAllProposals`,
	 * `deleteTransaction`, `undoBulkTag`, `createRule` and `acceptSuggestion` all keep a bare
	 * `action="?/..."`. Every one of them is `use:enhance`d, so no navigation happens and nothing a
	 * reader can see is lost; without javascript they would drop the filters, and that is a decision
	 * rather than an oversight. `bulkTag` is the exception in the other direction and its own comment
	 * says why: it is the only action that READS `url.searchParams`, so a bare action changes what
	 * gets written rather than what gets shown, and `enhance` does not rescue it.
	 *
	 * `acceptSuggestion` is the one where the argument is closest, since it is mounted inside this
	 * panel in classify mode. Left bare deliberately: its component is mounted outside the panel too,
	 * so giving it a panel-shaped action is a decision about a different surface.
	 * `panel-form-actions.svelte.spec.ts` asserts it stays exactly that, so this paragraph cannot
	 * quietly go stale.
	 */
	const panelFormAction = (actionName: string) =>
		data.selectedTransaction
			? `${buildSelectedHref(data.selectedTransaction.id)}&/${actionName}`
			: `?/${actionName}`;

	const splitFormAction = $derived(panelFormAction('saveSplits'));

	/**
	 * The submit handler the panel's manual-category, manual-nature and étiquettes forms share.
	 *
	 * The action URL above is what a submit WITHOUT javascript needs; this is what a submit with it
	 * needs, and the two are not substitutes. A native submit NAVIGATES: even carrying the selection
	 * it is a full page load, so the open sections close, the scroll resets, and the refusal lands on
	 * a freshly rendered page rather than in the form the user just pressed Enregistrer in. `enhance`
	 * fetches the action and re-runs the load in place. Every other POST form on this route already
	 * does this; these three were the only ones that did not.
	 *
	 * `reset: false` because all three are state-driven, not value-driven: the submitted value lives
	 * in a `$state` mirrored into a hidden input, so a native form reset would blank that input under
	 * a component that is not reading it. Same reason `enhanceSplitForm` passes it.
	 *
	 * A flag per form rather than one for the panel, and a flag at all rather than none: the six
	 * other enhanced POST forms on this route all carry one, and a request in flight with the button
	 * unchanged is both a screen that says nothing and a second POST one double-click away. One flag
	 * for the panel would light three sections for a save in one of them.
	 */
	// #1521: kept apart from `form`, which the offer's own submits and any other action replace.
	let ruleOffer = $state.raw<{ transactionId: string; matchText: string; category: string } | null>(
		null
	);
	$effect(() => {
		if (form?.ruleOffer) ruleOffer = form.ruleOffer;
	});
	let categorySaving = $state(false);
	let natureSaving = $state(false);
	let tagsSaving = $state(false);
	let noteSaving = $state(false);
	const categorySaved = createFlash();
	const natureSaved = createFlash();
	const tagsSaved = createFlash();
	const noteSaved = createFlash();

	const enhancePanelForm =
		(setSaving: (value: boolean) => void, saved: ReturnType<typeof createFlash>): SubmitFunction =>
		() => {
			setSaving(true);
			saved.clear();
			const savedRow = data.selectedTransaction?.id;
			return async ({ result, update }) => {
				await update({ reset: false });
				setSaving(false);
				// The member may have opened another row while this one was being saved.
				if (result.type === 'success' && data.selectedTransaction?.id === savedRow) saved.show();
			};
		};

	/**
	 * The ONE way the detail closes, whichever gesture asked for it: the header cross, Escape, a
	 * second click on the selected row, and the mobile sheet's own backdrop and close control.
	 *
	 * It was briefly two. Escape got a handler on the desktop `<aside>` while BottomSheet's
	 * `svelte:window` keydown was already closing the same selection — the sheet is mounted at every
	 * breakpoint and only hidden by CSS — so one keystroke fired two `goto`s at two slightly
	 * different URLs and pushed two history entries. Both halves looked correct in isolation, which
	 * is exactly why the duplicate was invisible: the panel did close.
	 *
	 * Escape therefore stays where it already was, on BottomSheet's window listener, and the layering
	 * still holds for the reason it always did: TagPicker calls `stopPropagation()` on Escape while
	 * its list is open, so the first keystroke never reaches window and closes only the picker.
	 *
	 * Focus goes back to the row the user came from. `goto` runs SvelteKit's `reset_focus()`, which
	 * lands on `<body>`, so without this the next Tab restarts at the top of the page. Both surfaces
	 * are tried because both are mounted: the desktop `<tr>`'s link, then the mobile ListCard's.
	 * The delete flow is the one exception — it closes the sheet with ConfirmDialog open and holding
	 * focus, and stealing it would break that modal's Tab trap. (Not detectable via
	 * `document.activeElement`: the sheet's 220ms exit transition keeps it, and the focus inside it,
	 * in the DOM past `goto`'s resolution.)
	 */
	async function closeDetail() {
		const id = data.selectedTransaction?.id;
		await goto(resolve(buildDeselectedHref()), { reset: false });
		if (!id || deleteConfirmOpen) return;
		// Both surfaces are MOUNTED at every breakpoint and only hidden by CSS, so "the desktop one
		// first" is wrong: on a phone it exists, is `display: none`, and swallows the focus silently.
		// `offsetParent === null` is the cheap test for "not rendered", and it is what decides which
		// of the two the user is actually looking at.
		const candidates = [
			document.querySelector<HTMLElement>(`[data-testid="tx-row-${id}"] a`),
			document.getElementById(`tx-row-${id}`)
		];
		candidates.find((el) => el !== null && el.offsetParent !== null)?.focus();
	}

	// ---- Rows ticked and changed together (#1879) ----
	type Filing = NonNullable<NonNullable<ActionData>['filing']>;
	/** What the last filing did: it stays until hidden, since it holds the way back. */
	let filed = $state.raw<{ filing: Filing; left?: number } | null>(null);
	const filedLine = $derived.by(() => {
		if (!filed) return { done: false, what: '', left: [] };
		const { filing, left } = filed;
		if (left !== undefined)
			return {
				done: left < filing.filed,
				what: left < filing.filed ? m.select_undone() : m.select_undone_none(),
				left:
					left === 0 ? [] : [left === 1 ? m.select_kept_one() : m.select_kept_many({ count: left })]
			};
		const count = filing.filed;
		const category = categoryDisplayName(filing.category);
		return {
			done: count > 0,
			what:
				count === 0
					? m.select_filed_none()
					: count === 1
						? m.select_filed_one({ category })
						: m.select_filed_many({ count, category }),
			left: [
				filing.already === 1 && m.select_already_one({ category }),
				filing.already > 1 && m.select_already_many({ count: filing.already, category }),
				filing.split === 1 && m.select_split_one(),
				filing.split > 1 && m.select_split_many({ count: filing.split }),
				filing.missed === 1 && m.select_missed_one(),
				filing.missed > 1 && m.select_missed_many({ count: filing.missed })
			].filter((text) => text !== false)
		};
	});
	let picker = $state<'' | 'menu' | 'sheet'>('');
	let pickerPanel = $state<HTMLElement | null>(null);
	let filingCategory = $state('');
	let filingForm = $state<HTMLFormElement>();
	let undoFilingForm = $state<HTMLFormElement>();
	let filingBusy = $state(false);
	let selectingAll = $state(false);
	let selectionFailed = $state(false);

	/** Hides the rows that pass under a bar that stays in view. */
	const barGround =
		'before:absolute before:inset-x-0 before:-inset-y-2 before:-z-10 before:bg-zinc-50';
	const canSelect = $derived(!classificationMode && data.transactions.length > 0);
	const pastLimit = $derived(data.pagination.totalTransactions > MAX_SELECTED);
	const allSelected = $derived(
		selection.size > 0 && selection.size >= data.pagination.totalTransactions
	);
	/** The list, whatever its page and its order: another one starts with nothing ticked. */
	const listShown = $derived(buildSelectionHref(data.filters));
	$effect.pre(() => {
		void listShown;
		const leaves = classificationMode;
		untrack(() => {
			if (leaves || enteredByRow) selection.stop();
			else selection.clear();
			picker = '';
			filed = null;
		});
	});
	// Back can open a detail again: the two never stand together.
	$effect.pre(() => {
		if (detailOpen) untrack(selection.stop);
	});

	const tickOf = (tx: ListedTransaction) => ({
		id: tx.id,
		amountCents: rowAmountCents(tx),
		currency: tx.currency,
		exponent: tx.exponent
	});
	function pickRows(rows: readonly ListedTransaction[], on: boolean) {
		if (on) {
			if (rows.length === 1) pickedLast = rows[0].id;
			return void selection.add(rows.map(tickOf));
		}
		selection.drop(rows.map(({ id }) => id));
		if (enteredByRow && selection.size === 0) void stopSelection();
	}

	async function pickByGesture(id: string, upTo: boolean) {
		if (!selection.on) {
			await startSelection();
			if (!selection.on) return;
			enteredByRow = true;
		}
		const rows = data.transactions;
		const at = rows.findIndex((tx) => tx.id === id);
		const from =
			upTo && selection.has(pickedLast) ? rows.findIndex((tx) => tx.id === pickedLast) : -1;
		if (from >= 0) pickRows(rows.slice(Math.min(from, at), Math.max(from, at) + 1), true);
		else if (at >= 0) pickRows([rows[at]], upTo || !selection.has(id));
	}

	const gestures = rowGestures({
		enabled: () => canSelect && !filingBusy,
		pick: (id, upTo) => void pickByGesture(id, upTo)
	});
	/** One step darker on a ticked row, whose grey takes some of the contrast (4.5:1). */
	const amountTone = (tx: ListedTransaction) =>
		tx.type === 'income'
			? 'text-emerald-700'
			: selection.has(tx.id)
				? 'text-rose-700'
				: 'text-rose-600';
	const quietTone = (tx: ListedTransaction) =>
		selection.has(tx.id) ? 'text-zinc-600' : 'text-zinc-500';
	const pickLabel = (tx: ListedTransaction) =>
		m.select_row({ name: tx.payee, date: formatDate(tx.date) });
	/** One sum per currency. Past two they say less than they take. */
	const pickedSums = $derived(
		selection.sums.length > 2
			? ''
			: selection.sums.map((sum) => formatCents(sum.amountCents, getLocale(), sum)).join(' · ')
	);

	/**
	 * Both widths are in the page, one of them hidden: the focus goes to the one on screen, or to the
	 * page itself where an emptied list has none. The first selector that shows wins.
	 */
	async function focusShown(...selectors: string[]) {
		await tick();
		const shown =
			selectors
				.flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)])
				.find((el) => el.offsetParent !== null) ?? document.getElementById('main-content');
		shown?.focus({ preventScroll: true });
		return shown;
	}

	async function startSelection() {
		if (data.selectedTransaction) {
			await goto(resolve(buildDeselectedHref()), { reset: false });
			// Unsaved changes: the page is asking about them.
			if (data.selectedTransaction) return;
		}
		filed = null;
		selectionFailed = false;
		pickedLast = '';
		enteredByRow = false;
		selection.start();
		await focusShown('[data-selection]');
	}

	async function hideFiling() {
		filed = null;
		await focusShown('[data-selection-start]');
	}

	async function stopSelection() {
		selection.stop();
		await focusShown('[data-selection-start]');
	}

	function selectNone() {
		if (enteredByRow) void stopSelection();
		else selection.clear();
	}

	async function selectAll() {
		if (selectingAll) return;
		const asked = listShown;
		selectingAll = true;
		selectionFailed = false;
		try {
			const answer = await fetch(resolve(asked as '/'), { signal: AbortSignal.timeout(15_000) });
			const { rows } = await answer.json();
			if (!selection.on || asked !== listShown) return;
			selection.clear();
			selectionFailed = !rows || !selection.add(rows);
		} catch {
			selectionFailed = selection.on && asked === listShown;
		} finally {
			selectingAll = false;
		}
	}

	async function fileInto(categoryId: string) {
		picker = '';
		if (filingBusy) return;
		filingCategory = categoryId;
		await tick();
		filingForm?.requestSubmit();
	}

	/** One Escape closes the list of categories alone (as `ColumnsMenu`). */
	function closePickerFirst(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		picker = '';
	}

	function handleSelectionKeydown(event: KeyboardEvent) {
		if (!selection.on || event.defaultPrevented) return;
		const every = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a';
		// In a field it selects the text.
		if (
			every &&
			(event.target as Element).closest?.('input:not(table *, [data-pick-row] *), textarea')
		)
			return;
		if (!every && event.key !== 'Escape') return;
		// This listener runs before those of the dialogs, which have not taken the key yet.
		const dialogs = document.querySelectorAll('[aria-modal="true"]:not([inert])');
		if (picker || filingBusy || [...dialogs].some((dialog) => dialog.checkVisibility())) return;
		if (!every) return void stopSelection();
		event.preventDefault();
		if (!pastLimit && !allSelected) void selectAll();
	}

	const buildExportHref = () => buildTransactionsExportHref(data.filters);

	let exportOpen = $state(false);
	let addOpen = $state(false);
	const exportSource = $derived({
		kind: 'list' as const,
		count: data.pagination.totalTransactions,
		filters: listFilterTexts(data.filters, {
			todayIso: data.todayIso,
			invalidPeriod: data.dateRangeError,
			category: data.filters.category && categoryDisplayName(data.filters.category),
			account: activeAccountName,
			tag: activeFilterTag?.name
		}),
		rows: buildExportHref().split('?')[1],
		severalAccounts: data.accounts.length > 1 && !data.filters.account,
		// Said too when the count could not be read: the note says « can ».
		cutsSplits:
			Boolean(data.filters.category) &&
			data.filters.split !== 'unsplit' &&
			data.splitCounts?.splitCount !== 0
	});

	function openRuleModal(
		id: string,
		label: string,
		suggestion: { category: string; nature: string | null } | null
	) {
		ruleTarget = {
			id,
			label,
			matchText: label.slice(0, 80),
			targetCategory: suggestion?.category ?? '',
			targetNature: suggestion?.nature ?? ''
		};
		createRuleOpen = true;
	}

	let quickAcceptDone: ((success: boolean) => void) | null = null;
	let quickCreateRuleDone: ((success: boolean, autoAppliedIds: string[]) => void) | null = null;

	function submitAndWait(
		formEl: HTMLFormElement | null,
		setResolver: (resolve: (success: boolean) => void) => void
	): Promise<boolean> {
		return new Promise((resolve) => {
			setResolver(resolve);
			formEl?.requestSubmit();
		});
	}

	function submitCreateRuleAndWait(): Promise<{ success: boolean; autoAppliedIds: string[] }> {
		return new Promise((resolve) => {
			quickCreateRuleDone = (success, autoAppliedIds) => resolve({ success, autoAppliedIds });
			quickCreateRuleFormEl?.requestSubmit();
		});
	}

	// Transient "N transactions auto-classified" banner (auto-hides): explains why the
	// counter/stack jumps after creating a rule in focus mode that matches other remaining
	// items — without it, the jump would look like a bug rather than intended behavior.
	let focusAutoAppliedCount = $state(0);
	let focusAutoAppliedTimer: ReturnType<typeof setTimeout> | null = null;

	function showFocusAutoAppliedToast(count: number) {
		focusAutoAppliedCount = count;
		if (focusAutoAppliedTimer) clearTimeout(focusAutoAppliedTimer);
		focusAutoAppliedTimer = setTimeout(() => {
			focusAutoAppliedCount = 0;
		}, 2500);
	}

	// Focus mode: "Create a rule" categorizes the current transaction (like "Accept" with the
	// same selection), THEN creates the rule for future transactions — with no intermediate
	// modal step, to keep the fast triage rhythm. Both hidden forms reuse ?/acceptSuggestion
	// and ?/createRule as-is (no duplicated server logic). The created rule is never applied
	// retroactively to the full history (only "Apply rules" does that) — only to the REMAINING
	// items of the current focus session's frozen stack (focusStackIds, see quickCreateRuleFormEl
	// below which sends focusRemainingIds to the server): matching ones are marked resolved
	// here, so they're automatically skipped by the getAdjacentFocusStackId call that follows,
	// with no dedicated skip logic to write.
	// await tick(): lets Svelte commit the values into the hidden inputs before requestSubmit(),
	// otherwise the form would still submit the previous values.
	async function createRuleInFocusMode(
		id: string,
		label: string,
		category: string,
		nature: string | null
	) {
		// The proposal the focus card showed for this same row (the overlay shows the selected row,
		// whose proposal is `selectedSuggestion`): an untouched one is then an accepted suggestion with
		// the stale guard, as on the card (#1014, code pass 1).
		const proposed = data.selectedSuggestion?.category ?? '';
		const remainingBeforeRuleCreation = getRemainingFocusStackIds(
			focusStackIds,
			new Set([...resolvedIds, ...ignoredIds, id])
		);

		// The row the overlay shows, as the page loaded it: the same stale guard as the card (#1233).
		const seen = data.selectedTransaction ? encodeSeenRow(seenRowOf(data.selectedTransaction)) : '';
		quickAcceptTarget = { id, proposed, seen, category, nature: nature ?? '' };
		quickCreateRuleTarget = {
			id,
			name: label.slice(0, 40),
			matchText: label.slice(0, 80),
			targetCategory: category,
			targetNature: nature ?? ''
		};
		quickCreateRuleRemainingIds = remainingBeforeRuleCreation;
		await tick();

		const accepted = await submitAndWait(quickAcceptFormEl, (resolve) => {
			quickAcceptDone = resolve;
		});
		if (!accepted) return;

		const { success: ruleCreated, autoAppliedIds } = await submitCreateRuleAndWait();
		if (!ruleCreated) return;

		if (autoAppliedIds.length > 0) {
			// Only keep ids actually in the remaining frozen stack (the server only returns ids
			// already scoped to the sent focusRemainingIds, but double-checking here costs nothing
			// and protects against the sent list's shape changing one day).
			const applied = autoAppliedIds.filter((appliedId) =>
				remainingBeforeRuleCreation.includes(appliedId)
			);
			if (applied.length > 0) {
				resolvedIds = new Set([...resolvedIds, ...applied]);
				showFocusAutoAppliedToast(applied.length);
			}
		}

		applyFocusOutcome('createRule', id);
	}

	// The mobile sheet's close gestures (backdrop, cross, Escape) are the same event as the desktop
	// panel's, so they run the same function. Kept as a named alias rather than passing closeDetail
	// directly, because BottomSheet's prop is what documents WHO is asking.
	const closeMobileSheet = closeDetail;

	/**
	 * Which of the design's three totals states applies (section 4C, "TROIS ÉTATS QUI NE SE
	 * RESSEMBLENT PAS").
	 *
	 * The error branch comes FIRST and is decided by the flags, never by the figures: when the query
	 * is rejected the server zeroes `filteredTotals` AND `pagination.totalTransactions` because it
	 * has no answer (+page.server.ts), so reading the numbers alone cannot tell "the filter matched
	 * nothing" from "the filter never ran". Those two used to render identically — both as no totals
	 * line at all — which is how a rejected regex came to be reported as "0 transaction".
	 */
	const filteredTotalsState = $derived(
		data.queryError || data.dateRangeError
			? 'error'
			: data.filteredTotals.incomeCents === 0 && data.filteredTotals.expenseCents === 0
				? 'zero'
				: 'normal'
	);

	/** The design's placeholder for "we do not know", and the reason it is a dash and not a zero:
	 *  "un tiret n'est pas un montant : il dit « on ne sait pas », ce qui est exactement la vérité".
	 *  A literal, not a translated message — it is a symbol standing in for a figure, identical in
	 *  every locale, and nothing about it is prose. */
	const TOTALS_UNKNOWN = '—';
</script>

<!-- 1r's first moment. The handler itself explains why it is guarded. -->
<svelte:document onvisibilitychange={handleTabReturn} />

<svelte:head>
	<title>{m.transactions_page_title()}</title>
</svelte:head>

<!--
	`?ids=` is the one active filter with NO field of its own to echo it: `q`, `category`, the dates
	and the tab all render their own value, so the user can see why the list is short and undo it.
	Without this the bar looks empty while the list shows 5 rows out of 5000. Rendered in the same
	slot as the query/date errors in both filter bars, and paired with the "Réinitialiser" control
	already sitting next to it, so it needs no new escape hatch of its own.
-->
<!-- #1521, one render site for the desktop panel and the mobile sheet. -->
{#snippet ruleOfferSlot()}
	{#if ruleOffer && data.selectedTransaction && ruleOffer.transactionId === data.selectedTransaction.id}
		{#key ruleOffer}
			<RuleOfferCard
				offer={ruleOffer}
				categoryLabel={categoryDisplayName(ruleOffer.category)}
				actionFor={panelFormAction}
			/>
		{/key}
	{/if}
{/snippet}

{#snippet bulkOverLimitBanner()}
	<!-- The refusal, BEFORE the user opens the dialog, beside the filter it asks them to narrow.
	     It shipped as a rose/danger inline error inside the dialog: honest prose in a `role="alert"`
	     region, so no claim was false — but the tone said "you broke something" for a cap the user
	     had no way of knowing about, and it was only reachable by opening a dialog that then refused.
	     Amber, and up front.
	     The fallback is COMPUTED, with its real count, so the user sees which narrowing passes before
	     clicking anything. When neither half of the nature split lands under the cap there is no
	     fallback and no action at all — a proposal that cannot help is the /upcoming-bills defect
	     closed in #99, and here it would be worse, because it would name a number. -->
	{#if bulkTagFilterActive && data.pagination.totalTransactions > MAX_BULK_TAG_TRANSACTIONS}
		<AlertBanner variant="warning" class="mt-3">
			{m.tags_bulk_over_limit_title({
				count: data.pagination.totalTransactions,
				limit: MAX_BULK_TAG_TRANSACTIONS
			})}
			{m.tags_bulk_over_limit_body()}
			{#if data.bulkFallback}
				{data.bulkFallback.kind === 'expense'
					? m.tags_bulk_over_limit_fallback_expense({ count: data.bulkFallback.count })
					: m.tags_bulk_over_limit_fallback_income({ count: data.bulkFallback.count })}
			{/if}
			{#snippet action()}
				{#if data.bulkFallback}
					<a
						href={resolve(buildBulkFallbackHref(data.bulkFallback.kind))}
						class="shrink-0 self-center font-semibold text-amber-900 underline underline-offset-2"
					>
						{m.tags_bulk_over_limit_action()}
					</a>
				{/if}
			{/snippet}
		</AlertBanner>
	{/if}
{/snippet}

{#snippet acceptedProposalsBanner()}
	<!-- #1230: an accept is reversible, so it is confirmed by an exact undo, kept until dismissed
	     like the bulk-tag and transfer-pair ones. The server counts the rows it left because they
	     changed since the page loaded, and says so rather than leaving the count to be guessed. -->
	{#if form?.proposalsAccepted}
		{@const result = form.proposalsAccepted}
		{#key form}
			{#if result.accepted > 0}
				<AlertBanner variant="success" autoDismissMs={Infinity}>
					{result.accepted === 1
						? m.transactions_accepted_one()
						: m.transactions_accepted_many({ count: result.accepted })}
					{#if result.changedSince > 0}
						{result.changedSince === 1
							? m.transactions_accepted_skipped_one()
							: m.transactions_accepted_skipped_many({ count: result.changedSince })}
					{/if}
					{#snippet action()}
						<form
							method="POST"
							action="?/undoAcceptedProposals"
							use:enhance={() => {
								undoAcceptSubmitting = true;
								return async ({ update }) => {
									await update({ reset: false });
									undoAcceptSubmitting = false;
								};
							}}
							class="-my-2.5 shrink-0"
						>
							<input type="hidden" name="undo" value={result.undo} />
							<button
								type="submit"
								disabled={undoAcceptSubmitting}
								class="inline-flex min-h-11 items-center rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
							>
								{m.transactions_accepted_undo()}
							</button>
						</form>
					{/snippet}
				</AlertBanner>
			{:else}
				<AlertBanner variant="warning">{m.transactions_accepted_none()}</AlertBanner>
			{/if}
		{/key}
	{:else if form?.proposalsUndone}
		{@const result = form.proposalsUndone}
		{#key form}
			<!-- An undo that found every row changed since restores nothing, so it says only that. -->
			<AlertBanner variant={result.undone > 0 ? 'success' : 'warning'}>
				{#if result.undone > 0}{m.transactions_accepted_undone()}{/if}
				{#if result.changedSince > 0}
					{result.changedSince === 1
						? m.transactions_accepted_undone_kept_one()
						: m.transactions_accepted_undone_kept_many({ count: result.changedSince })}
				{/if}
			</AlertBanner>
		{/key}
	{:else if form?.acceptAllError}
		{#key form}
			<AlertBanner variant="error">{form.acceptAllError}</AlertBanner>
		{/key}
	{/if}
{/snippet}

{#snippet receiptRefusalsBanner()}
	<BannerLines bind:lines={lateReceiptRefusals} />
{/snippet}

{#snippet receiptsBlock()}
	{#if data.selectedTransaction}
		{#key data.selectedTransaction.id}
			<TransactionReceipts
				transactionId={data.selectedTransaction.id}
				transactionText={`${data.selectedTransaction.label} · ${formatCents(data.selectedTransaction.amountCents, getLocale(), data.selectedTransaction)}`}
				receipts={data.selectedReceipts}
				waiting={data.waitingReceipts}
				maxBytes={data.receiptMaxBytes}
				attachAction={panelFormAction('attachReceipt')}
				linkAction={panelFormAction('linkReceipts')}
				unlinkAction={panelFormAction('unlinkReceipt')}
				deleteAction={panelFormAction('deleteReceipt')}
				onLateRefusal={(line) => lateReceiptRefusals.push(line)}
			/>
		{/key}
	{/if}
{/snippet}

{#snippet receiptMark(count: number)}
	{#if count > 0}
		<span class="shrink-0 text-zinc-500" data-testid="receipt-mark">
			<Icon name="paperclip" class="h-3.5 w-3.5" />
			<span class="sr-only">{m.receipts_attached_aria()}</span>
		</span>
	{/if}
{/snippet}

{#snippet dateCell(tx: ListedTransaction)}
	<!-- Every cell's first line is 24 px, the split badge's height, so no row grows by what it holds. -->
	<span class="flex min-h-6 items-center whitespace-nowrap {quietTone(tx)} tabular-nums">
		{formatShortDate(tx.date, getLocale())}
	</span>
{/snippet}

{#snippet labelCell(tx: ListedTransaction)}
	<!-- One line from xl, panel open or not: the row just pressed must not move. Below xl the panel
	     opens under the table, and the date takes a second line. -->
	<div class="flex min-h-6 flex-wrap items-center gap-x-1.5 xl:flex-nowrap">
		{#if selection.on}
			<span
				class="line-clamp-2 min-w-0 font-medium text-zinc-900 xl:block xl:truncate"
				title={tx.payee}
			>
				{tx.payee}
			</span>
		{:else}
			<a
				class="line-clamp-2 min-w-0 font-medium text-zinc-900 underline-offset-2 hover:underline xl:block xl:truncate"
				href={resolve(buildRowHref(tx.id))}
				title={tx.payee}
			>
				{tx.payee}
			</a>
		{/if}
		{@render receiptMark(tx.receiptCount)}
		<span
			data-testid="row-date"
			class="mt-0.5 w-full text-xs {quietTone(
				tx
			)} xl:mt-0 xl:ml-auto xl:w-auto xl:shrink-0 {narrow.day}"
		>
			{formatShortDate(tx.date, getLocale())}
		</span>
	</div>
{/snippet}

{#snippet categoryCell(tx: ListedTransaction)}
	<!-- min-h-6, not h-6: a fixed height would let a taller badge overflow in silence, and the
	     row-height guard would stay green. -->
	<div class="flex min-h-6 items-center gap-1.5">
		<span class="h-2 w-2 shrink-0 rounded-full {getCategoryColor(rowCategory(tx))}"></span>
		<!-- The name gives way, never the badge's count. -->
		<span class="min-w-0 truncate text-zinc-700">{categoryDisplayName(rowCategory(tx))}</span>
		{#if tx.splitIndicator}
			<SplitBadge
				parts={badgeParts(tx.splitIndicator)}
				otherCategoryCount={tx.splitIndicator.otherCategoryCount}
				dominantCategory={categoryDisplayName(rowCategory(tx))}
				denomination={tx}
				interactive
			/>
		{/if}
		{@render linkedBadge(tx.linkedAccount)}
	</div>
{/snippet}

{#snippet tagsCell(tx: ListedTransaction)}
	{#if tx.tags.length > 0}
		<TagChips tags={toTagChipItems(tx.tags)} size="sm" />
	{/if}
{/snippet}

{#snippet quietCell(text: string)}
	<span class="block truncate leading-6 text-zinc-600" title={text}>{text}</span>
{/snippet}

{#snippet accountCell(tx: ListedTransaction)}
	{@render quietCell(accountNames.get(tx.accountId) ?? '')}
{/snippet}

{#snippet natureCell(tx: ListedTransaction)}
	<!-- The nature of the category named beside it, which is a part of a split row (`rowCategory`). -->
	{@render quietCell(
		formatNatureLabel(
			tx.matchedCategoryAllocation?.nature ?? tx.splitIndicator?.dominantNature ?? tx.nature
		)
	)}
{/snippet}

{#snippet noteCell(tx: ListedTransaction)}
	{@render quietCell(tx.note ?? '')}
{/snippet}

{#snippet amountCell(tx: ListedTransaction)}
	<div class="truncate leading-6 font-semibold tabular-nums {amountTone(tx)}">
		{formatCents(rowAmountCents(tx), getLocale(), tx)}
	</div>
	<!-- Only when the figure above is a part of the row's own total (`rowPartialMatch`). -->
	{#if rowPartialMatch(tx)}
		<p class="mt-0.5 truncate text-xs {quietTone(tx)}">{rowMatchedOf(tx)}</p>
	{/if}
{/snippet}

{#snippet lockedNote()}
	{#if data.selectedTransaction?.lockedBy}
		<p class="mt-1 flex items-center gap-1.5 text-sm text-zinc-600">
			<Icon name="lock" class="h-4 w-4 shrink-0" />
			{m.statement_lock_row({ date: formatDate(data.selectedTransaction.lockedBy) })}
		</p>
	{/if}
{/snippet}

{#snippet linkedTransferBlock()}
	{#if data.transferPartner}
		{@const partner = data.transferPartner}
		<div class="flex flex-col gap-2 rounded-xl border border-zinc-200 px-4 py-3">
			<h3 class="m-0 text-sm font-semibold text-zinc-900">{m.transfer_pairs_panel_title()}</h3>
			<p class="text-sm text-zinc-700">
				<a
					href={resolve(buildSelectedHref(partner.id))}
					class="underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
				>
					{m.transfer_pairs_panel_partner({
						amount: formatCents(partner.amountCents, getLocale(), partner),
						account: partner.accountName,
						date: formatDate(partner.date)
					})}
				</a>
			</p>
			{#if data.selectedTransaction}
				{@const [sent, received] = sentAndReceived(data.selectedTransaction, partner)}
				<!-- #1455: the rate from what left to what arrived. -->
				<ImpliedRate {sent} {received} class="text-[13px] text-zinc-600" />
			{/if}
			<form method="POST" action="?/unlinkTransferPair" use:enhance>
				<input
					type="hidden"
					name="pairs"
					value={data.selectedTransaction ? `${data.selectedTransaction.id}:${partner.id}` : ''}
				/>
				<Button type="submit" variant="secondary" size="field">{m.transfer_pairs_unlink()}</Button>
			</form>
		</div>
	{/if}
{/snippet}

{#snippet linkedBadge(account: string | null)}
	{#if account}
		<Badge tone="neutral" bordered shape="rounded" class="shrink-0">
			{m.transfer_pairs_badge({ account })}
		</Badge>
	{/if}
{/snippet}

{#snippet selectionCount()}
	<p class="min-w-0 text-base text-zinc-600 tabular-nums lg:text-sm" aria-live="polite">
		<span class="font-semibold text-zinc-900">
			{selection.size === 0
				? m.select_none()
				: selection.size === 1
					? m.select_count_one()
					: m.select_count_many({ count: selection.size })}
		</span>
		{#if pickedSums && selection.size > 0}· {pickedSums}{/if}
	</p>
{/snippet}

{#snippet selectEvery()}
	{#if selectionFailed}
		<p class="text-sm text-rose-700" role="alert">{m.select_failed()}</p>
	{/if}
	{#if pastLimit && !allSelected}
		<p class="text-sm text-zinc-600">{m.select_limit({ limit: MAX_SELECTED })}</p>
	{:else if data.pagination.totalTransactions > 0}
		<button
			type="button"
			class={textAction}
			aria-disabled={selectingAll || undefined}
			onclick={allSelected ? selectNone : selectAll}
		>
			{allSelected
				? m.select_all_none()
				: m.select_all({ count: data.pagination.totalTransactions })}
		</button>
	{/if}
{/snippet}

{#snippet filingResult()}
	{#if filed}
		<div class="flex min-h-11 min-w-0 flex-1 items-center gap-3" data-testid="filing-result">
			<p class="flex min-w-0 items-center gap-3 text-sm text-zinc-700" role="status">
				{#if filedLine.done}<CheckMark checked draw />{/if}
				<span class="min-w-0 wrap-anywhere">
					<span class="font-semibold text-zinc-900">{filedLine.what}</span>
					{#each filedLine.left as text (text)}{` · ${text}`}{/each}
				</span>
			</p>
			{#if filed.left === undefined && filed.filing.undo}
				<button
					type="button"
					data-filing-undo
					class="{textAction} shrink-0"
					aria-disabled={filingBusy || undefined}
					onclick={() => !filingBusy && undoFilingForm?.requestSubmit()}
				>
					{m.transactions_accepted_undo()}
				</button>
			{/if}
			<span class="ml-auto shrink-0 lg:ml-0">
				<IconButton label={m.select_done_close()} onclick={hideFiling}>
					<Icon name="close" class="h-4 w-4" />
				</IconButton>
			</span>
		</div>
	{/if}
{/snippet}

{#snippet bulkTagBanner()}
	{#if form?.filingError}
		{#key form}
			<div data-filing-error>
				<AlertBanner variant="error">{form.filingError}</AlertBanner>
			</div>
		{/key}
	{/if}
	<!-- Placement is load-bearing, not cosmetic. The design declines to move focus after a bulk
	     apply, and justifies that with where this banner sits: "« Annuler » est le tout premier
	     arrêt de tabulation après le déclencheur… C'est ce placement dans le DOM qui rend le
	     non-déplacement acceptable — s'il était rendu ailleurs dans la page, la décision inverse
	     s'imposerait."
	     It first rendered above the filter bar, which put Annuler 16 focusable stops BEFORE the
	     trigger. It then rendered under both filter bars, which was correct while the trigger lived
	     in the bar — and became wrong again the moment the trigger descended into the summary row,
	     putting the undo one stop EARLIER than the control it undoes. The invariant is "immediately
	     after the trigger", not "under the filter bar", so the banner now follows the trigger into
	     the summary row on both surfaces. The hidden breakpoint contributes no tab stop, so the two
	     copies cannot drift apart. -->
	{#if bulkTagResult}
		{#key bulkTagResult}
			<!-- Approved deviation from the 4s auto-dismiss every other success banner on this page
				     uses: an undo the user cannot reach because it vanished is worse than a banner that
				     lingers. `Infinity`, not a large finite value — setTimeout clamps/fires near-
				     immediately past the 32-bit signed int delay limit (~24.8 days), so a large-but-
				     finite number would silently misbehave instead of meaning "never" (see
				     AlertBanner.svelte's own comment on autoDismissMs). -->
			<AlertBanner variant="success" autoDismissMs={Infinity}>
				{bulkTagResult.appliedCount === 1
					? m.tags_bulk_banner_applied_one({ tag: bulkTagResult.tagName })
					: m.tags_bulk_banner_applied({
							count: bulkTagResult.appliedCount,
							tag: bulkTagResult.tagName
						})}
				{#snippet action()}
					<button
						type="submit"
						form="bulk-tag-undo-banner"
						disabled={bulkTagUndoSubmitting}
						class="-my-2.5 inline-flex min-h-11 shrink-0 items-center rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
					>
						{m.tags_bulk_banner_undo()}
					</button>
				{/snippet}
			</AlertBanner>
		{/key}
	{:else if bulkTagEmpty}
		{#key form}
			<AlertBanner variant="success">{m.tags_bulk_banner_empty()}</AlertBanner>
		{/key}
	{:else if undoBulkTagSuccess}
		{#key form}
			<AlertBanner variant="success">{m.tags_bulk_banner_undone()}</AlertBanner>
		{/key}
	{/if}
{/snippet}

{#snippet classifyCard()}
	<div class="space-y-4 lg:hidden {cardBase} !bg-zinc-50 p-5">
		<div class="flex items-start gap-3.5">
			<span
				aria-label={data.uncategorizedCount > 1
					? m.transactions_classify_banner_count_aria_many({ count: data.uncategorizedCount })
					: m.transactions_classify_banner_count_aria_one({ count: data.uncategorizedCount })}
				class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-inverse text-[15px] font-bold text-on-inverse tabular-nums"
			>
				{data.uncategorizedCount}
			</span>
			<div class="min-w-0">
				<p class="text-[15px] font-bold tracking-tight text-zinc-900">
					{m.transactions_classify_banner_title()}
				</p>
				<p class="mt-0.5 text-[13px] leading-snug text-zinc-500">
					{m.transactions_classify_banner_subtitle()}
				</p>
			</div>
			{#if classificationMode && shownProposals.length === 0}
				<div class="-mr-3 ml-auto">{@render finishClassifying()}</div>
			{/if}
		</div>
		{#if !classificationMode || shownProposals.length > 0}
			<div class="flex items-center gap-2">
				{#if classificationMode}
					<form
						method="POST"
						action="?/acceptAllProposals"
						class="flex-1"
						use:enhance={() => {
							acceptAllSubmitting = true;
							return async ({ update }) => {
								await update({ reset: false });
								acceptAllSubmitting = false;
							};
						}}
					>
						<input type="hidden" name="proposals" value={JSON.stringify(shownProposals)} />
						<Button
							type="submit"
							variant="secondary"
							size="sm"
							loading={acceptAllSubmitting}
							class="!flex h-11 w-full items-center justify-center gap-1.5"
						>
							<Icon name="accept-all" class="h-3.5 w-3.5" />
							{m.transactions_accept_all({ count: shownProposals.length })}
						</Button>
					</form>
					{@render finishClassifying()}
				{:else}
					<Button
						variant="secondary"
						size="sm"
						class="!flex h-11 shrink-0 items-center justify-center px-3"
						onclick={openFocusMode}
					>
						{m.transactions_focus_mode()}
					</Button>
					<Button
						variant="secondary"
						href={buildFilterHref('classify')}
						size="field"
						class="flex-1"
					>
						{m.transactions_classify_cta()}
					</Button>
				{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet finishClassifying()}
	<a
		href={resolve(buildFilterHref('all'))}
		class="flex min-h-[44px] shrink-0 items-center justify-center rounded-md px-3 text-[13.5px] font-semibold text-zinc-600 underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none"
	>
		{m.transactions_classify_finish()}
	</a>
{/snippet}

{#snippet summaryCount()}
	<!-- "142 transactions" with no filter — the whole set, not a result — and "6 résultats" with
	     one. ONE WORD PER CONCEPT: the bar previously said "6 transactions filtrées" here while the
	     bulk trigger said "Étiqueter les 6 résultats", naming the same thing two ways. The locked
	     trigger label is the one that wins, so this follows it.
	     Suppressed entirely in the error state, not rendered as zero: the server sets the count to 0
	     because it has no answer, so printing it asserts an evaluated, empty result set that never
	     existed. The totals region beside it says what actually happened instead. -->
	{#if filteredTotalsState !== 'error'}
		<p
			data-testid="summary-count"
			class="text-base font-semibold text-zinc-900 tabular-nums lg:text-sm lg:font-normal lg:text-zinc-600"
		>
			{#if anyFilterActive}
				{data.pagination.totalTransactions === 1
					? m.transactions_results_one({ count: data.pagination.totalTransactions })
					: m.transactions_results_many({ count: data.pagination.totalTransactions })}
			{:else}
				{data.pagination.totalTransactions === 1
					? m.transactions_total_one({ count: data.pagination.totalTransactions })
					: m.transactions_total_many({ count: data.pagination.totalTransactions })}
			{/if}
		</p>
	{/if}
{/snippet}

{#snippet summaryActions(surface: string)}
	<!-- The two conditional controls. The ROW is always rendered because it carries the totals a
	     user has today with no filter at all; only these two depend on a filter being active. The
	     bulk trigger lives here rather than in the filter bar: posed between four filter controls it
	     read as a fifth filter, and here it is against the wall of the number defining its scope.
	     Both sit OUTSIDE the role="status" region — inside it, every filter change would re-announce
	     "Réinitialiser les filtres, bouton" along with the figures. -->
	{#if anyFilterActive}
		<!-- One line for both on a phone (#1979); a longer label wraps under, never past the edge. -->
		<div
			class="flex items-center gap-2 {surface === 'mobile'
				? 'w-full flex-wrap gap-x-4'
				: 'shrink-0'}"
		>
			<!-- The testid sits on a wrapper because TapLink takes a fixed prop list with no rest
			     spread, so an unknown attribute is silently dropped rather than forwarded. -->
			<span data-testid="reset-filters">
				<TapLink href="/transactions">{m.transactions_reset_filters_link()}</TapLink>
			</span>
			<!-- Not a filled button: it acts on many rows at once and must not draw the eye before
			     the number to its left has been read. -->
			<button
				type="button"
				data-testid="bulk-tag-trigger"
				class="inline-flex h-11 items-center justify-center rounded-xl border px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none {surface ===
				'mobile'
					? 'min-w-0 flex-1 basis-48'
					: 'shrink-0'} {bulkTagEnabled
					? 'border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50'
					: 'cursor-not-allowed border-zinc-200 bg-white text-zinc-500'}"
				aria-disabled={bulkTagEnabled ? undefined : 'true'}
				aria-describedby={bulkTagEnabled ? undefined : `bulk-tag-reason-${surface}`}
				onclick={bulkTagEnabled ? openBulkTag : undefined}
			>
				{bulkTagSubmitting ? m.tags_bulk_applying() : bulkTagCtaLabel}
			</button>
		</div>
	{/if}
{/snippet}

{#snippet summaryDisabledReason(surface: string)}
	<!-- Native `disabled` would drop the trigger from the tab order and announce nothing; the
	     explanation has to stay reachable at the keyboard, which is why aria-disabled is used and
	     why this sentence is a real element aria-describedby can point at rather than a title. -->
	{#if anyFilterActive && !bulkTagEnabled}
		<p id="bulk-tag-reason-{surface}" class="mt-2 text-sm text-zinc-500">
			{bulkTagDisabledReason}
		</p>
	{/if}
{/snippet}

{#snippet idsFilterNotice()}
	{#if idsFilterActive}
		<p class="mt-2 text-sm text-zinc-600">
			{m.transactions_filter_ids_active({ count: data.pagination.totalTransactions })}
		</p>
	{/if}
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-7xl space-y-4 lg:space-y-5">
		<!-- En-tête -->
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
			<div>
				<h1 class={pageTitle}>{m.nav_transactions()}</h1>
			</div>
			<!-- The export keeps its icon alone (owner 2026-12-04: the download arrow is the
			     convention); the one icon-only exception to the header rule, a 44 px square beside the
			     primary, its name in aria-label and title. -->
			<div data-header-actions class="flex items-center gap-2" hidden={data.hasNoTransactions}>
				<Button href="/import" class="h-11 flex-1 lg:order-last lg:h-auto lg:flex-none">
					{m.dashboard_import()}
				</Button>
				<Button
					variant="secondary"
					class="h-11 flex-1 !border-zinc-200 lg:h-auto lg:flex-none lg:!border-zinc-300"
					onclick={() => (addOpen = true)}
				>
					{m.dashboard_manual_entry()}
				</Button>
				<Button
					href={buildExportHref()}
					onclick={(event: MouseEvent) => {
						event.preventDefault();
						exportOpen = true;
					}}
					variant="secondary"
					aria-label={m.transactions_export_button()}
					title={m.transactions_export_button()}
					class="h-11 w-11 shrink-0 !border-zinc-200 !px-0 lg:h-auto lg:w-auto lg:!border-zinc-300 lg:!px-2.5"
				>
					<Icon name="download" />
				</Button>
			</div>
		</div>

		<!-- What came in and went out over the list on screen (#1877, owner 2026-12-30: the ink card
		     here too). ONE live region for the three states, never re-roled: the failure is announced
		     by its content, « Totaux indisponibles » first. A rejected filter has no answer, so it
		     gets dashes and no card, and no retry: the same input would be refused again (#99). -->
		<div class="space-y-3" hidden={data.hasNoTransactions}>
			<div
				data-testid="filtered-totals"
				role="status"
				aria-live="polite"
				class={filteredTotalsState === 'error'
					? 'flex flex-wrap gap-x-5 gap-y-1 text-sm text-amber-700'
					: ''}
			>
				{#if filteredTotalsState === 'error'}
					<span>{m.transactions_totals_unavailable_label()}</span>
					<span>{m.transactions_totals_income_label()} {TOTALS_UNKNOWN}</span>
					<span>{m.transactions_totals_expense_label()} {TOTALS_UNKNOWN}</span>
				{:else}
					<HeroFigures
						lead={{
							label: m.transactions_totals_difference(),
							cents: data.filteredTotals.incomeCents - data.filteredTotals.expenseCents,
							note: filteredTotalsState === 'zero' ? m.transactions_totals_zero_label() : undefined
						}}
						figures={[
							{
								label: m.transactions_totals_income_label(),
								cents: data.filteredTotals.incomeCents,
								tone: 'in'
							},
							{
								label: m.transactions_totals_expense_label(),
								cents: data.filteredTotals.expenseCents,
								tone: 'out'
							}
						]}
						busy={isNavigatingTransactions}
					/>
				{/if}
			</div>
			<!-- #313: the list keeps every row; the totals add the base currency only. -->
			<LeftOutNotice leftOut={data.leftOut} converted={data.converted} />
		</div>

		<!-- No transaction at all: one way in, and nothing to filter, total or export (`hidden` below). -->
		{#if data.hasNoTransactions}
			{#snippet importIcon()}
				<Icon name="imports" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<EmptyState
				icon={importIcon}
				title={m.dashboard_empty_heading()}
				ctaLabel={m.dashboard_empty_cta()}
				ctaHref="/import"
				secondaryLabel={m.dashboard_empty_manual_cta()}
				onSecondaryClick={() => goto(resolve(ADD_TRANSACTION_LINK as '/'))}
			/>
		{/if}

		<!-- ============ BANDEAU "À CLASSER" — DESKTOP ============ -->
		{#if data.uncategorizedCount > 0}
			<div
				class="hidden items-center gap-4 rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-3 lg:flex"
			>
				<span
					aria-label={data.uncategorizedCount > 1
						? m.transactions_classify_banner_count_aria_many({ count: data.uncategorizedCount })
						: m.transactions_classify_banner_count_aria_one({ count: data.uncategorizedCount })}
					class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-inverse text-xs font-semibold text-on-inverse tabular-nums"
				>
					{data.uncategorizedCount}
				</span>
				<div class="min-w-0 flex-1">
					<div class="text-sm font-medium text-zinc-900">
						{m.transactions_classify_banner_title()}
					</div>
					<div class="text-xs text-zinc-500">{m.transactions_classify_banner_subtitle()}</div>
				</div>
				<Button
					variant="secondary"
					size="sm"
					onclick={openFocusMode}
					title={m.transactions_focus_mode_title()}
				>
					{m.transactions_focus_mode()}
				</Button>
				<Button variant="secondary" href={buildFilterHref('classify')} size="sm" class="shrink-0">
					{m.transactions_classify_cta()}
				</Button>
			</div>
		{/if}

		{@render acceptedProposalsBanner()}
		<!-- #1189: proposed transfer pairs, one composition at both widths. -->
		<TransferPairBanner {form} />
		{@render receiptRefusalsBanner()}
		<!-- #1979: on a phone what waits is one line, so that the list starts on the first screen. The
		     pile being classified is the task itself, so its card stays out of the fold. -->
		{#if classificationMode && data.uncategorizedCount > 0}
			{@render classifyCard()}
		{/if}
		<!-- Hidden where it would hold nothing, so that it leaves no gap. -->
		<div
			class="space-y-3 {waitingLine === '' ? 'max-lg:hidden' : ''} {proposedTransfers === 0
				? 'lg:hidden'
				: ''}"
		>
			<Collapsible
				phoneOnly
				label={waitingLine}
				open={waitingOpen}
				ontoggle={() => (waitingOpen = !waitingOpen)}
				class="rounded-2xl border border-zinc-200 bg-white px-4"
			>
				<div class="space-y-3">
					{#if !classificationMode && data.uncategorizedCount > 0}
						{@render classifyCard()}
					{/if}
					<TransferProposals
						proposals={data.transferProposals}
						visit={data}
						bind:count={lateTransfers}
						formatAmount={(cents: number, denomination: Denomination) =>
							formatCents(cents, getLocale(), denomination)}
						{formatDate}
					/>
				</div>
			</Collapsible>
		</div>

		<!-- ============ BARRE DE FILTRES — DESKTOP ============ -->
		<div
			class="hidden space-y-3 rounded-lg border border-zinc-200 bg-white p-4 lg:block"
			hidden={data.hasNoTransactions}
		>
			<!-- Onglets type -->
			<div class="flex flex-wrap items-center gap-3">
				<div
					role="tablist"
					class="isolate flex items-center gap-0.5 rounded-lg border border-zinc-200 p-1 text-sm"
				>
					{#each visibleTabs as tab (tab.t)}
						<a
							href={resolve(buildFilterHref(tab.t))}
							role="tab"
							aria-selected={data.filters.type === tab.t}
							class="{tab.badge !== undefined
								? 'inline-flex items-center gap-1.5'
								: ''} relative rounded-md px-3 py-1 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1 focus-visible:outline-none {data
								.filters.type === tab.t
								? 'text-on-inverse duration-[250ms] ease-[cubic-bezier(0.77,0,0.175,1)]'
								: 'text-zinc-600 hover:bg-zinc-100'}"
						>
							{#if data.filters.type === tab.t}
								<span
									data-pill
									class="absolute inset-0 -z-10 rounded-md bg-inverse"
									{@attach slidePill}
								></span>
							{/if}
							{tab.label}
							{#if tab.badge !== undefined}
								<span
									class="rounded px-1.5 text-[11px] font-semibold tabular-nums {data.filters
										.type === tab.t
										? 'bg-white/20 text-white'
										: 'bg-zinc-200 text-zinc-600'}"
								>
									{tab.badge}
								</span>
							{/if}
						</a>
					{/each}
				</div>

				{#if shownProposals.length > 0}
					<form
						method="POST"
						action="?/acceptAllProposals"
						use:enhance={() => {
							acceptAllSubmitting = true;
							return async ({ update }) => {
								await update({ reset: false });
								acceptAllSubmitting = false;
							};
						}}
					>
						<input type="hidden" name="proposals" value={JSON.stringify(shownProposals)} />
						<Button type="submit" variant="secondary" size="sm" loading={acceptAllSubmitting}>
							{m.transactions_accept_all({ count: shownProposals.length })}
						</Button>
					</form>
				{/if}
			</div>

			<!-- Filtres secondaires -->
			<form method="GET" class="flex flex-wrap items-center gap-2">
				{#each filterHiddenInputs(data.filters) as field (field.name)}
					<input type="hidden" name={field.name} value={field.value} />
				{/each}
				<!-- At rest each trigger carries the NAME OF ITS DIMENSION and nothing else. "Toutes" is
				     the resting value of a filter, and two triggers each showing their resting value is
				     what put two adjacent "Toutes" in this bar. The word now lives only on the nature
				     group above — which shows all its options at once, so the set describes itself —
				     and as the return row inside an open list. Two dimensions can no longer render the
				     same text, by construction. -->
				<FilterDropdown
					dimensionLabel={m.transactions_filter_dimension_category()}
					activeLabel={activeCategoryLabel}
					options={categoryFilterOptions}
					value={data.filters.category}
					allLabel={m.transactions_category_filter_all()}
					searchPlaceholder={m.transactions_category_filter_placeholder()}
					clearAriaLabel={m.transactions_filter_clear_aria({
						dimension: m.transactions_filter_dimension_category()
					})}
					onSelect={(category) => applyFilterDimension({ category })}
					onClear={() => applyFilterDimension({ category: '' })}
				/>
				{#if data.allTags.length > 0}
					<!-- Absent entirely for a user with no tags: a filter with no possible value has
					     nothing to offer. Deliberately unlike the bulk trigger below, which IS rendered
					     and disabled in the equivalent case — an unavailable ACTION has to teach the
					     condition under which it becomes available; an empty dimension has nothing to
					     teach. -->
					<FilterDropdown
						dimensionLabel={m.tags_filter_dimension()}
						activeLabel={activeTagLabel}
						options={tagFilterOptions}
						value={data.filters.tag}
						allLabel={m.tags_filter_all()}
						allCount={tagFilterAllCount}
						scopeNote={data.tagCounts === null
							? m.tags_filter_counts_unavailable()
							: m.tags_filter_scope_note()}
						searchPlaceholder={m.tags_filter_search_placeholder()}
						clearAriaLabel={m.transactions_filter_clear_aria({
							dimension: m.tags_filter_dimension()
						})}
						tinted={true}
						tintBgClass={activeFilterTag && isTagColorToken(activeFilterTag.colorToken)
							? tagTintBgClass(activeFilterTag.colorToken)
							: ''}
						tintBorderClass="border-zinc-300"
						tintTextClass={activeFilterTag && isTagColorToken(activeFilterTag.colorToken)
							? tagColorTextClass(activeFilterTag.colorToken)
							: ''}
						onSelect={(tag) => applyFilterDimension({ tag })}
						onClear={clearTagFilter}
					>
						{#snippet footer()}
							<ManageTagsFooter />
						{/snippet}
					</FilterDropdown>
				{/if}
				{#if accountFilterAvailable}
					<FilterDropdown
						dimensionLabel={m.transactions_account_label()}
						activeLabel={activeAccountLabel}
						options={accountFilterOptions}
						value={data.filters.account}
						allLabel={m.export_account_all()}
						searchPlaceholder={m.export_account_all()}
						clearAriaLabel={m.transactions_filter_clear_aria({
							dimension: m.transactions_account_label()
						})}
						onSelect={(account) => applyFilterDimension({ account })}
						onClear={() => applyFilterDimension({ account: '' })}
					/>
				{/if}
				<!-- Replaces the two native type="date" inputs. type="date" renders jj/mm/aaaa or
				     mm/dd/yyyy depending on the BROWSER's own locale and ignores every lang attribute
				     this app sets, so the same build showed two different formats on two machines —
				     the defect this dimension exists to close. Presets and free-text dates alike
				     serialise into the existing from/to params via onApply; no third param is added. -->
				<PeriodFilter
					dimensionLabel={m.transactions_filter_dimension_period()}
					from={data.filters.from}
					to={data.filters.to}
					invalid={data.dateRangeError}
					locale={getLocale()}
					todayIso={data.todayIso}
					allowCustomRung={true}
					clearAriaLabel={m.transactions_filter_clear_aria({
						dimension: m.transactions_filter_dimension_period()
					})}
					onApply={(range) => applyFilterDimension(range)}
					onClear={() => applyFilterDimension({ from: '', to: '' })}
				/>
				{#if data.splitFilterAvailable}
					<!-- LAST among the dimensions, and that placement is the reason it can exist at all:
					     it is the only one that can be ABSENT, and an absence at the end of a row moves
					     nobody. Inserted between Catégorie and Période, its appearance would shift two
					     controls whose position the user had memorised.
					     Rendered only once at least one répartition exists — ni grisé, ni "aucune
					     répartition". A visible filter would teach the feature in a toolbar, to someone
					     who came looking for something else. The condition is evaluated server-side at
					     view load and nowhere else, so it cannot evaporate under a finger mid-use.
					     A Dropdown rather than a segmented group like Nature, even though two values plus
					     "Toutes" would fit one: Nature is ALWAYS rendered, while a segmented group
					     appearing at once would add ~210px mid-bar and push everything after it. It is
					     the conditional rendering that chooses the component, not the number of values. -->
					<FilterDropdown
						dimensionLabel={m.splits_filter_dimension()}
						activeLabel={activeSplitLabel}
						options={splitFilterOptions}
						value={data.filters.split === 'all' ? '' : data.filters.split}
						allLabel={m.transactions_filter_all()}
						allCount={splitFilterAllCount}
						searchPlaceholder={m.splits_filter_dimension()}
						clearAriaLabel={m.transactions_filter_clear_aria({
							dimension: m.splits_filter_dimension()
						})}
						onSelect={(split) => applyFilterDimension({ split })}
						onClear={() => applyFilterDimension({ split: 'all' })}
					/>
				{/if}
				<!-- The search field sits at the RIGHT END of the bar, at 300px, with the regex toggle
				     INSIDE it. Both halves are section 7's point, and only the first half shipped at
				     first: the toggle got its bordered box and stayed outside the field, to its left,
				     which is exactly the arrangement the design names as the defect — a character in a
				     bordered box is a button, a character beside a field is a typo.
				     `ml-auto` rather than a fixed position, so the dimensions keep packing from the left
				     and the field keeps the right edge however many of them there are.
				     28x32 rather than IconButton's 44x44 floor: inside the field a 44px control fills it
				     edge to edge and stops reading as something within the field. Desktop only — the
				     design's 44px floor is the MOBILE one, and this box clears both SC 2.5.8's 24x24 and
				     the design's own 26x24 for a desktop control.
				     `density="bar"` because this is a filter-bar control, not a form field: four
				     controls on one line at two different heights (three 34px triggers against a 44px
				     field and a 44px button) reads as a defect before it reads as hierarchy. The 44px
				     template belongs to fields a user fills in as the point of the screen. The mobile
				     search field below deliberately keeps the default 44px density — that floor is a
				     touch-target rule and is a different question from this one. -->
				<div class="ml-auto w-[300px]">
					<input type="hidden" name="qMode" value={searchIsRegex ? 'regex' : 'contains'} />
					<SearchBar
						name="q"
						value={data.filters.q}
						placeholder={m.transactions_search_placeholder()}
						ariaLabel={m.transactions_search_label()}
						error={Boolean(data.queryError)}
						clearLabel={m.common_search_clear_aria()}
						density="bar"
						wrapperClass="w-full"
					>
						{#snippet trailing()}
							<IconButton
								shape="box"
								class="h-7 !min-h-0 w-8 !min-w-0"
								pressed={searchIsRegex}
								label={m.transactions_regex_toggle_aria()}
								title={m.transactions_regex_toggle_aria()}
								onclick={() => (searchIsRegex = !searchIsRegex)}
							>
								<span class="font-mono text-[13px] leading-none">.*</span>
							</IconButton>
						{/snippet}
					</SearchBar>
				</div>
				<Button variant="secondary" type="submit" size="bar">
					{m.transactions_submit_filter()}
				</Button>
				{#if data.queryError}
					<p class="mt-2 text-sm font-medium text-rose-600">
						{m.transactions_error_invalid_regex_query()}
					</p>
					<!-- Says which results are on screen. The design asked for the totals to keep showing
				     the last valid expression's figures too; they deliberately do not, because the
				     server never evaluated this filter and figures printed beside the current input
				     would claim to describe it. The sentence is the honest half of that idea: the
				     ROWS are the last valid expression's, the TOTALS are unknown and say so. -->
					<p class="mt-1 text-sm text-zinc-500">{m.transactions_regex_error_unchanged()}</p>
				{/if}
				{@render idsFilterNotice()}
			</form>
		</div>

		<!-- ============ RECHERCHE + FILTRES — MOBILE ============ -->
		<div class="space-y-3 lg:hidden" hidden={data.hasNoTransactions}>
			<form
				method="GET"
				class="flex flex-col gap-3"
				onsubmit={() => (mobileSearchOpen = false)}
				onfocusout={closeIdleMobileSearch}
			>
				{#each filterHiddenInputs(data.filters) as field (field.name)}
					<input type="hidden" name={field.name} value={field.value} />
				{/each}
				<input type="hidden" name="qMode" value={searchIsRegex ? 'regex' : 'contains'} />

				<div class="flex items-center gap-2">
					<SearchBar
						name="q"
						value={data.filters.q}
						placeholder={m.transactions_search_placeholder()}
						ariaLabel={m.transactions_search_label()}
						error={Boolean(data.queryError)}
						clearLabel={m.common_search_clear_aria()}
						wrapperClass="min-w-0 flex-1"
						onfocus={() => (mobileSearchOpen = true)}
					/>
					<button
						type="button"
						class="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
						aria-label={mobileFiltersTriggerAriaLabel}
						onclick={() => (mobileFiltersOpen = true)}
					>
						<Icon name="filter" class="h-4 w-4 text-zinc-500" />
						{m.transactions_filters_sheet_label()}
						{#if activeMobileFilterDimensionCount > 0}
							<span
								aria-hidden="true"
								class="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-inverse px-1 text-[11px] font-bold text-on-inverse tabular-nums"
							>
								{activeMobileFilterDimensionCount}
							</span>
						{/if}
					</button>
				</div>
				<!-- Always in the form, so that the keyboard's own search key submits it. -->
				<div
					data-search-options
					class="{mobileSearchOpen || searchIsRegex || data.queryError
						? 'flex'
						: 'hidden'} items-center gap-2 {reveal}"
				>
					<IconButton
						shape="pill"
						pressed={searchIsRegex}
						label={m.transactions_regex_toggle_aria()}
						onclick={() => (searchIsRegex = !searchIsRegex)}
					>
						.*
					</IconButton>
					<Button
						variant="secondary"
						type="submit"
						class="!flex h-11 flex-1 !items-center !justify-center"
					>
						{m.transactions_submit_filter()}
					</Button>
				</div>
				{#if data.queryError}
					<p class="flex items-center gap-1.5 px-0.5 text-xs text-rose-600">
						<Icon name="warning-circle" class="h-3.5 w-3.5 shrink-0" />
						{m.transactions_error_invalid_regex_query()}
					</p>
					<!-- Same sentence as the desktop bar; see its comment there. -->
					<p class="px-0.5 text-xs text-zinc-500">{m.transactions_regex_error_unchanged()}</p>
				{/if}

				{#snippet mobileFilterCheckMark()}
					<Icon name="check" class="h-4 w-4 shrink-0 text-zinc-500" />
				{/snippet}
				<!-- The "Filtres" sheet: category and tag rows, each showing the vertical form of
				     "Dimension : Valeur" — the dimension name in 12px above the value slot, "Toutes" in
				     zinc-400 when the dimension rests. Selecting a value happens one level down, in a
				     sub-sheet: this sheet only says what is set today and lets the user drill in. -->
				<BottomSheet
					open={mobileFiltersOpen}
					ariaLabel={m.transactions_filters_sheet_label()}
					onClose={closeMobileFiltersSheet}
				>
					{#snippet header()}
						<h2 class="text-base font-bold text-zinc-950">
							{m.transactions_filters_sheet_label()}
						</h2>
					{/snippet}
					<div class="space-y-1 pb-1">
						<SegmentedControl
							ariaLabel={m.transactions_type_aria()}
							options={TABS.map(({ t, label }) => ({ value: t, label }))}
							value={data.filters.type}
							onValueChange={(type) => goto(resolve(buildFilterHref(type)), { reset: false })}
						/>
						<button
							type="button"
							class="flex min-h-[52px] w-full items-center justify-between gap-2 border-b border-zinc-100 py-2 text-left"
							onclick={() => (mobileFilterSubDimension = 'category')}
						>
							<span class="flex min-w-0 flex-col">
								<span class="text-[11px] font-medium text-zinc-500">
									{m.transactions_filter_dimension_category()}
								</span>
								<span
									class="truncate text-sm {data.filters.category
										? 'text-zinc-900'
										: 'text-zinc-500'}"
								>
									{data.filters.category
										? categoryDisplayName(data.filters.category)
										: m.transactions_category_filter_all()}
								</span>
							</span>
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
						</button>
						<button
							type="button"
							class="flex min-h-[52px] w-full items-center justify-between gap-2 border-b border-zinc-100 py-2 text-left"
							onclick={() => mobilePeriod?.show()}
						>
							<span class="flex min-w-0 flex-col">
								<span class="text-[11px] font-medium text-zinc-500">
									{m.transactions_filter_dimension_period()}
								</span>
								<span
									class="truncate text-sm {mobilePeriodLabel ? 'text-zinc-900' : 'text-zinc-500'}"
								>
									{mobilePeriodLabel || m.transactions_filter_all()}
								</span>
							</span>
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
						</button>
						{#if data.allTags.length > 0}
							<button
								type="button"
								class="flex min-h-[52px] w-full items-center justify-between gap-2 border-b border-zinc-100 py-2 text-left"
								onclick={() => (mobileFilterSubDimension = 'tag')}
							>
								<span class="flex min-w-0 flex-col">
									<span class="text-[11px] font-medium text-zinc-500">
										{m.tags_filter_dimension()}
									</span>
									<span
										class="flex items-center gap-1.5 truncate text-sm {activeFilterTag
											? 'text-zinc-900'
											: 'text-zinc-500'}"
									>
										{#if activeFilterTag && isTagColorToken(activeFilterTag.colorToken)}
											<span
												class="h-2 w-2 shrink-0 rounded-full {tagColorBgClass(
													activeFilterTag.colorToken
												)}"
											></span>
										{/if}
										{activeFilterTag ? activeFilterTag.name : m.tags_filter_all()}
									</span>
								</span>
								<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
							</button>
						{/if}
						{#if accountFilterAvailable}
							<button
								type="button"
								class="flex min-h-[52px] w-full items-center justify-between gap-2 border-b border-zinc-100 py-2 text-left"
								onclick={() => (mobileFilterSubDimension = 'account')}
							>
								<span class="flex min-w-0 flex-col">
									<span class="text-[11px] font-medium text-zinc-500">
										{m.transactions_account_label()}
									</span>
									<span
										class="truncate text-sm {activeAccountName ? 'text-zinc-900' : 'text-zinc-500'}"
									>
										{activeAccountName ?? m.export_account_all()}
									</span>
								</span>
								<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
							</button>
						{/if}
						{#if data.splitFilterAvailable}
							<!-- Same conditional rendering as the desktop trigger, and last for the same
							     reason. The value sits right, « Toutes » in zinc-400 while the dimension
							     rests and the value in zinc-900 once set, so the sheet reads down one
							     column. -->
							<button
								type="button"
								class="flex min-h-[52px] w-full items-center justify-between gap-2 border-b border-zinc-100 py-2 text-left"
								onclick={() => (mobileFilterSubDimension = 'split')}
							>
								<span class="flex min-w-0 flex-col">
									<span class="text-[11px] font-medium text-zinc-500">
										{m.splits_filter_dimension()}
									</span>
									<span
										class="truncate text-sm {data.filters.split !== 'all'
											? 'font-semibold text-zinc-900'
											: 'text-zinc-500'}"
									>
										{data.filters.split === 'split'
											? m.splits_filter_option_split()
											: data.filters.split === 'unsplit'
												? m.splits_filter_option_unsplit()
												: m.transactions_filter_all()}
									</span>
								</span>
								<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
							</button>
						{/if}
					</div>
					{#snippet footer()}
						<Button type="button" class="h-11 w-full" onclick={closeMobileFiltersSheet}>
							{mobileFiltersApplyLabel}
						</Button>
					{/snippet}
				</BottomSheet>

				<!-- Only what narrows the list: at rest there is no row. After the « Filtres » sheet, so that
				     the period's own sheet opens over it. -->
				<div
					class={activeMobileFilterDimensionCount > 0
						? 'flex flex-wrap items-center gap-2'
						: 'contents'}
				>
					{#if activeType}
						<span
							class="inline-flex min-h-11 items-stretch overflow-hidden rounded-xl border border-zinc-900 bg-white"
						>
							<button
								type="button"
								class="inline-flex min-h-11 items-center px-2.5 text-sm text-zinc-900"
								onclick={() => (mobileFiltersOpen = true)}
							>
								{activeType}
							</button>
							<span class="w-px self-stretch bg-zinc-200" aria-hidden="true"></span>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-500"
								aria-label={m.transactions_filter_clear_aria({
									dimension: m.transactions_type_aria()
								})}
								onclick={() => goto(resolve(buildFilterHref('all')), { reset: false })}
							>
								<Icon name="close" class="h-3.5 w-3.5" />
							</button>
						</span>
					{/if}
					{#if data.filters.category}
						<span
							class="inline-flex min-h-11 items-stretch overflow-hidden rounded-xl border border-zinc-900 bg-white"
						>
							<button
								type="button"
								class="inline-flex min-h-11 items-center px-2.5 text-sm text-zinc-900"
								onclick={() => (mobileFilterSubDimension = 'category')}
							>
								<!-- Same trigger grammar as desktop, same cap: the dimension name never truncates,
							     the VALUE is bounded at 190px. The rule is universal, not desktop-only, and
							     the pill had no bound at all — a long tag or category name rendered as one
							     unbreakable pill wider than the design allows. -->
								<span class="max-w-[190px] truncate">
									{activeCategoryLabel}
								</span>
							</button>
							<span class="w-px self-stretch bg-zinc-200" aria-hidden="true"></span>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-500"
								aria-label={m.transactions_filter_clear_aria({
									dimension: m.transactions_filter_dimension_category()
								})}
								onclick={() => applyFilterDimension({ category: '' })}
							>
								<Icon name="close" class="h-3.5 w-3.5" />
							</button>
						</span>
					{/if}
					{#if activeFilterTag}
						<span
							class="inline-flex min-h-11 items-stretch overflow-hidden rounded-xl border bg-white {activeFilterTag
								? `border-zinc-300 ${isTagColorToken(activeFilterTag.colorToken) ? tagTintBgClass(activeFilterTag.colorToken) : ''}`
								: 'border-zinc-200'}"
						>
							<!-- The value takes the TOKEN's hue on the token's tint, the same measured pairing
							     the desktop trigger carries (4.71:1 lagoon, 4.81:1 azure). Shipping the tint
							     alone leaves a surface with no measured foreground on it. -->
							<button
								type="button"
								class="inline-flex min-h-11 items-center px-2.5 text-sm {activeFilterTag &&
								isTagColorToken(activeFilterTag.colorToken)
									? tagColorTextClass(activeFilterTag.colorToken)
									: 'text-zinc-900'}"
								onclick={() => (mobileFilterSubDimension = 'tag')}
							>
								<span class="max-w-[190px] truncate">
									{activeFilterTag ? activeTagLabel : m.tags_filter_dimension()}
								</span>
							</button>
							{#if activeFilterTag}
								<span class="w-px self-stretch bg-zinc-300" aria-hidden="true"></span>
								<button
									type="button"
									class="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-600"
									aria-label={m.transactions_filter_clear_aria({
										dimension: m.tags_filter_dimension()
									})}
									onclick={clearTagFilter}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							{/if}
						</span>
					{/if}
					<!-- Only while it narrows the list: at rest it lives in the sheet, so the row does not
					     grow a line for a dimension nobody set. -->
					{#if activeAccountName}
						<span
							class="inline-flex min-h-11 items-stretch overflow-hidden rounded-xl border border-zinc-900 bg-white"
						>
							<button
								type="button"
								class="inline-flex min-h-11 items-center px-2.5 text-sm text-zinc-900"
								onclick={() => (mobileFilterSubDimension = 'account')}
							>
								<span class="max-w-[190px] truncate">{activeAccountLabel}</span>
							</button>
							<span class="w-px self-stretch bg-zinc-200" aria-hidden="true"></span>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-500"
								aria-label={m.transactions_filter_clear_aria({
									dimension: m.transactions_account_label()
								})}
								onclick={() => applyFilterDimension({ account: '' })}
							>
								<Icon name="close" class="h-3.5 w-3.5" />
							</button>
						</span>
					{/if}
					<!-- Same component as desktop, `surface="mobile"` and `allowCustomRung={false}`: the
					     "période personnalisée" rung relies on a Tooltip, and touch has no hover to open
					     one, so the mobile ladder stops at the numeric rung instead. -->
					<PeriodFilter
						bind:this={mobilePeriod}
						resting={false}
						dimensionLabel={m.transactions_filter_dimension_period()}
						from={data.filters.from}
						to={data.filters.to}
						invalid={data.dateRangeError}
						locale={getLocale()}
						todayIso={data.todayIso}
						allowCustomRung={false}
						surface="mobile"
						clearAriaLabel={m.transactions_filter_clear_aria({
							dimension: m.transactions_filter_dimension_period()
						})}
						onApply={(range) => applyFilterDimension(range)}
						onClear={() => applyFilterDimension({ from: '', to: '' })}
					/>
					{#if data.splitFilterAvailable && data.filters.split !== 'all'}
						<span
							class="inline-flex min-h-11 items-stretch overflow-hidden rounded-xl border border-zinc-900 bg-white"
						>
							<button
								type="button"
								class="inline-flex min-h-11 items-center px-2.5 text-sm text-zinc-900"
								onclick={() => (mobileFilterSubDimension = 'split')}
							>
								<span class="max-w-[190px] truncate">
									{activeSplitLabel}
								</span>
							</button>
							<span class="w-px self-stretch bg-zinc-200" aria-hidden="true"></span>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-500"
								aria-label={m.transactions_filter_clear_aria({
									dimension: m.splits_filter_dimension()
								})}
								onclick={() => applyFilterDimension({ split: 'all' })}
							>
								<Icon name="close" class="h-3.5 w-3.5" />
							</button>
						</span>
					{/if}
				</div>

				<!-- Category and account sub-sheets: the same option set FilterDropdown renders on desktop,
				     as full-width 52px rows instead of a small anchored panel. -->
				{#snippet mobileFilterSubSheet(
					dimension: 'category' | 'account',
					label: string,
					allLabel: string,
					options: { value: string; label: string }[]
				)}
					<BottomSheet
						open={mobileFilterSubDimension === dimension}
						ariaLabel={label}
						onClose={closeMobileFilterSubSheet}
					>
						{#snippet header()}
							<h2 class="text-base font-bold text-zinc-950">{label}</h2>
						{/snippet}
						<ul class="divide-y divide-zinc-100 pb-1">
							{#each [{ value: '', label: allLabel }, ...options] as option (option.value)}
								<li>
									<button
										type="button"
										class="flex min-h-[52px] w-full items-center justify-between gap-2 text-left text-sm text-zinc-700"
										onclick={() => {
											applyFilterDimension({ [dimension]: option.value });
											closeMobileFilterSubSheet();
										}}
									>
										<span class="truncate">{option.label}</span>
										{#if option.value === data.filters[dimension]}
											{@render mobileFilterCheckMark()}
										{/if}
									</button>
								</li>
							{/each}
						</ul>
					</BottomSheet>
				{/snippet}
				{@render mobileFilterSubSheet(
					'category',
					m.transactions_filter_dimension_category(),
					m.transactions_category_filter_all(),
					categoryFilterOptions
				)}
				{@render mobileFilterSubSheet(
					'account',
					m.transactions_account_label(),
					m.export_account_all(),
					accountFilterOptions
				)}

				<!-- Répartition sub-sheet: the same three rows the desktop panel renders, with the same
				     counts and the same zero-count rule — « 0 » and aria-disabled, reachable by the
				     arrows so the state is announced, never activable. -->
				{#if data.splitFilterAvailable}
					<BottomSheet
						open={mobileFilterSubDimension === 'split'}
						ariaLabel={m.splits_filter_dimension()}
						onClose={closeMobileFilterSubSheet}
					>
						{#snippet header()}
							<h2 class="text-base font-bold text-zinc-950">
								{m.splits_filter_dimension()}
							</h2>
						{/snippet}
						<div class="pb-1">
							<ul class="divide-y divide-zinc-100">
								<li>
									<button
										type="button"
										class="flex min-h-[52px] w-full items-center justify-between gap-2 text-left text-sm text-zinc-700"
										onclick={() => {
											applyFilterDimension({ split: 'all' });
											closeMobileFilterSubSheet();
										}}
									>
										<span>{m.transactions_filter_all()}</span>
										<span class="flex items-center gap-2">
											{#if splitFilterAllCount !== null}
												<span class="text-xs text-zinc-500">{splitFilterAllCount}</span>
											{/if}
											{#if data.filters.split === 'all'}
												{@render mobileFilterCheckMark()}
											{/if}
										</span>
									</button>
								</li>
								{#each splitFilterOptions as option (option.value)}
									<li>
										<button
											type="button"
											class="flex min-h-[52px] w-full items-center justify-between gap-2 text-left text-sm {option.disabled
												? 'text-zinc-400'
												: 'text-zinc-700'}"
											aria-disabled={option.disabled ? 'true' : undefined}
											onclick={() => {
												if (option.disabled) return;
												applyFilterDimension({ split: option.value });
												closeMobileFilterSubSheet();
											}}
										>
											<span class="truncate">{option.label}</span>
											<span class="flex items-center gap-2">
												{#if option.count !== null}
													<span class="text-xs text-zinc-500">{option.count}</span>
												{/if}
												{#if option.value === data.filters.split}
													{@render mobileFilterCheckMark()}
												{/if}
											</span>
										</button>
									</li>
								{/each}
							</ul>
						</div>
					</BottomSheet>
				{/if}

				<!-- Tag sub-sheet: same option set as the desktop tag panel — counts, the scope note, a
				     zero-count row dimmed but reachable, and the same "Gérer dans Paramètres" footer. -->
				{#if data.allTags.length > 0}
					<BottomSheet
						open={mobileFilterSubDimension === 'tag'}
						ariaLabel={m.tags_filter_dimension()}
						onClose={closeMobileFilterSubSheet}
					>
						{#snippet header()}
							<h2 class="text-base font-bold text-zinc-950">
								{m.tags_filter_dimension()}
							</h2>
						{/snippet}
						<div class="pb-1">
							<!-- The scope note stays in the body: it explains the counts, it is not the way
							     back, and only the way back is owed a fixed place. -->
							<p class="mb-2 text-xs text-zinc-500">
								{data.tagCounts === null
									? m.tags_filter_counts_unavailable()
									: m.tags_filter_scope_note()}
							</p>
							<ul class="divide-y divide-zinc-100">
								<li>
									<button
										type="button"
										class="flex min-h-[52px] w-full items-center justify-between gap-2 text-left text-sm text-zinc-700"
										onclick={() => {
											clearTagFilter();
											closeMobileFilterSubSheet();
										}}
									>
										<span>{m.tags_filter_all()}</span>
										<span class="flex items-center gap-2">
											<span class="text-xs text-zinc-500 tabular-nums">
												{tagFilterAllCount === null ? '—' : tagFilterAllCount}
											</span>
											{#if !data.filters.tag}
												{@render mobileFilterCheckMark()}
											{/if}
										</span>
									</button>
								</li>
								{#each tagFilterOptions as option (option.value)}
									<li>
										<button
											type="button"
											aria-disabled={option.disabled ? 'true' : undefined}
											class="flex min-h-[52px] w-full items-center justify-between gap-2 text-left text-sm {option.disabled
												? 'cursor-not-allowed text-zinc-400'
												: 'text-zinc-700'}"
											onclick={() => {
												if (option.disabled) return;
												applyFilterDimension({ tag: option.value });
												closeMobileFilterSubSheet();
											}}
										>
											<span class="flex min-w-0 items-center gap-2">
												{#if option.swatchClass}
													<span class="h-2 w-2 shrink-0 rounded-full {option.swatchClass}"></span>
												{/if}
												<span class="truncate">{option.label}</span>
											</span>
											<span class="flex items-center gap-2">
												<!-- Same rule as the desktop FilterDropdown: a disabled (zero-count) row
												     is dimmed by colour, never by opacity, and the count matches the
												     label's zinc-400 rather than staying at the active row's zinc-500. -->
												<span
													class="text-xs tabular-nums {option.disabled
														? 'text-zinc-400'
														: 'text-zinc-500'}"
												>
													{option.count === null || option.count === undefined ? '—' : option.count}
												</span>
												{#if option.value === data.filters.tag}
													{@render mobileFilterCheckMark()}
												{/if}
											</span>
										</button>
									</li>
								{/each}
							</ul>
							<ManageTagsFooter />
						</div>
					</BottomSheet>
				{/if}
				{@render idsFilterNotice()}
			</form>
		</div>

		<!-- The hidden undo form stays here, rendered ONCE: its id has to be unique, and the button
		     that submits it carries `form=` so it can live anywhere on the page. Only the visible
		     banner moved (see the bulkTagBanner snippet). -->
		{#if bulkTagResult}
			<form
				id="bulk-tag-undo-banner"
				method="POST"
				action="?/undoBulkTag"
				class="hidden"
				use:enhance={() => {
					bulkTagUndoSubmitting = true;
					return async ({ update }) => {
						await update({ reset: false });
						bulkTagUndoSubmitting = false;
					};
				}}
			>
				<input type="hidden" name="tagId" value={bulkTagResult.tagId} />
				<input type="hidden" name="transactionIds" value={bulkTagResult.transactionIds.join(',')} />
			</form>
		{/if}

		<form
			bind:this={filingForm}
			method="POST"
			action="?/fileSelected"
			class="hidden"
			use:enhance={() => {
				filingBusy = true;
				return async ({ result, update }) => {
					await update({ reset: false });
					filingBusy = false;
					if (result.type !== 'success' || !result.data?.filing) {
						await focusShown('[data-selection]');
						const refusal = [...document.querySelectorAll<HTMLElement>('[data-filing-error]')];
						refusal.find((el) => el.offsetParent !== null)?.scrollIntoView({ block: 'center' });
						return;
					}
					filed = { filing: result.data.filing as Filing };
					selection.stop();
					await focusShown('[data-filing-undo]', '[data-selection-start]');
				};
			}}
		>
			<input type="hidden" name="transactionIds" value={selection.ids.join()} />
			<input type="hidden" name="categoryId" value={filingCategory} />
		</form>
		{#if filed?.filing.undo}
			<form
				bind:this={undoFilingForm}
				method="POST"
				action="?/undoFiling"
				class="hidden"
				use:enhance={() => {
					filingBusy = true;
					return async ({ result, update }) => {
						await update({ reset: false });
						filingBusy = false;
						if (result.type !== 'success' || !result.data?.filingUndone || !filed) return;
						const { undone } = result.data.filingUndone as { undone: number };
						filed = { filing: filed.filing, left: filed.filing.filed - undone };
						await focusShown('[data-selection-start]');
					};
				}}
			>
				<input type="hidden" name="undo" value={filed.filing.undo} />
			</form>
		{/if}

		<!-- ============ TABLEAU + PANNEAU DÉTAIL — DESKTOP ============ -->
		<!-- Nothing occupies the place of nothing: with no selection there is no second column at all,
		     and the table takes the width. `items-start` rather than the grid default `stretch`,
		     because a panel taller than a six-row table must not stretch the table to match — a table
		     claiming 520px of height for six rows is a layout lie, and the white space belongs to the
		     left instead.
		     The two-column state stays at `xl` (1280px) deliberately: below ~1120px the narrowed
		     table's label column drops under 300px and stops being readable, and today's `lg`-stacks-
		     under behaviour already avoids that. The design flags a modal side sheet for that range and
		     does not draw it; it is in the backlog, not here.
		     `minmax(0,1fr)`, not `1fr`: a bare `1fr` floors at the table's min-content and pushed the
		     panel off-screen (#1514); the table card scrolls instead. -->

		<!-- The summary line (owner 2026-12-05): a separate summary card above a pager bar made too
		     big a forehead over the rows, so it is one bare line right above the table card. The count
		     on the left; the filter's actions and the pager at the right. Outside the grid on purpose:
		     inside the table card it narrowed with the detail panel and wrapped, moving the row the
		     member had just clicked. Always rendered; only « Réinitialiser les filtres » and the bulk
		     trigger are conditional. -->
		{#if selection.on}
			<div
				class="sticky top-2 z-20 hidden flex-wrap items-center gap-x-6 gap-y-2 px-4 outline-none {barGround} lg:flex"
				data-testid="selection-bar"
				data-selection
				role="group"
				aria-label={m.select_actions()}
				tabindex="-1"
			>
				{@render selectionCount()}
				{@render selectEvery()}
				<div class="ml-auto flex items-center gap-2">
					<Popover.Root
						bind:open={() => picker === 'menu', (open) => (picker = open ? 'menu' : '')}
					>
						<Popover.Trigger disabled={selection.size === 0}>
							{#snippet child({ props })}
								<Button
									{...props}
									variant="secondary"
									size="field"
									class="inline-flex items-center justify-center gap-2"
									loading={filingBusy}
								>
									<Icon name="categories" class="h-4 w-4" />
									{m.select_file()}
								</Button>
							{/snippet}
						</Popover.Trigger>
						<Popover.Portal>
							<Popover.Content
								align="end"
								sideOffset={4}
								collisionPadding={8}
								aria-label={m.select_file()}
								onkeydown={closePickerFirst}
								onOpenAutoFocus={(event) => {
									// Focused before it is placed, the field would scroll the page to its top.
									event.preventDefault();
									pickerPanel?.querySelector('input')?.focus({ preventScroll: true });
								}}
								bind:ref={pickerPanel}
								class="z-50 w-72 origin-(--bits-popover-content-transform-origin) rounded-xl border border-zinc-200 bg-white p-2 shadow-lg {popoverMotion}"
							>
								<CategoryPicker
									categories={data.categories}
									colorOf={getCategoryColor}
									onpick={fileInto}
								/>
							</Popover.Content>
						</Popover.Portal>
					</Popover.Root>
					<Button
						variant="secondary"
						size="field"
						class="inline-flex items-center justify-center gap-2"
						disabled={selection.size === 0}
						onclick={openBulkTag}
					>
						<Icon name="tag" class="h-4 w-4" />
						{m.select_tag()}
					</Button>
					<IconButton label={m.select_stop()} onclick={stopSelection}>
						<Icon name="close" class="h-5 w-5" />
					</IconButton>
				</div>
			</div>
		{/if}
		<div
			class="hidden flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 {selection.on
				? ''
				: 'lg:flex'} {filed ? `sticky top-2 z-20 ${barGround}` : ''}"
			data-testid="summary-band"
			hidden={data.hasNoTransactions}
		>
			<div class="flex flex-wrap items-baseline gap-x-6 gap-y-1">
				{#if filed}{@render filingResult()}{:else}{@render summaryCount()}{/if}
			</div>
			<div class="ml-auto flex flex-wrap items-center justify-end gap-2">
				{@render summaryActions('desktop')}
				{#if !classificationMode && manyRows}
					<div class="w-44 {narrow.order}">{@render sortChoice()}</div>
				{/if}
				{#if canSelect}
					<button
						type="button"
						data-selection-start
						class="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium text-zinc-700 hover:bg-surface-hover hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none {transitionHover}"
						onclick={startSelection}
					>
						<Icon name="select" class="h-4 w-4" />
						{m.select_start()}
					</button>
					<ColumnsMenu
						rules={TRANSACTION_COLUMNS}
						labels={COLUMN_LABELS}
						shown={shownColumns}
						fits={columnFits}
						onchange={keepColumns}
					/>
				{/if}
				{#if data.pagination.hasPrevious || data.pagination.hasNext}
					<div class="flex items-center gap-2">{@render pageControls()}</div>
				{/if}
			</div>
		</div>
		<div
			class="hidden grid-cols-1 items-start gap-6 lg:grid {data.selectedTransaction
				? 'xl:grid-cols-[minmax(0,1fr)_400px]'
				: ''}"
			hidden={data.hasNoTransactions}
		>
			<!-- Section tableau -->
			<section class="rounded-lg border border-zinc-200 bg-white">
				<!-- Gated with the band, not left at page level: these three are the DESKTOP copies, after the band that holds their trigger, and the
				     mobile block renders its own further down. Ungated they rendered on both breakpoints at
				     once, which put a second undo banner in the tab order ahead of the trigger it undoes —
				     the exact ordering the guard in bulk-tag.svelte.spec.ts exists to hold. -->
				<div class="space-y-2 px-4 [&>*:first-child]:mt-3 [&>*:last-child]:mb-3">
					{@render summaryDisabledReason('desktop')}
					{@render bulkOverLimitBanner()}
					{@render bulkTagBanner()}
				</div>

				<!-- Table -->
				<div class="overflow-x-auto" {@attach gestures}>
					{#if visibleTransactions.length > 0}
						{#if classificationMode}
							<table class="w-full text-left text-sm">
								<thead class={tableHead}>
									<tr>
										<th class="w-52 px-4 py-2.5">{m.transactions_table_classify_transaction()}</th>
										<th class="px-4 py-2.5">{m.transactions_table_classify_proposal()}</th>
									</tr>
								</thead>
								<tbody>
									{#each data.transactions as tx (tx.id)}
										{#if !focusHandledIds.has(tx.id)}
											<!-- Ligne mode classement -->
											<tr
												data-row
												out:rowLeave
												class="border-b border-zinc-100 last:border-0 {rowStateClass(tx.id)}"
												data-testid="tx-row-{tx.id}"
												aria-current={data.selectedTransaction?.id === tx.id ? 'true' : undefined}
											>
												<td class="px-4 py-3 align-top">
													<a href={resolve(buildRowHref(tx.id))} class="block">
														<span
															class="line-clamp-2 font-medium text-zinc-900 underline-offset-2 hover:underline"
														>
															{tx.payee}
														</span>
														<span class="mt-0.5 block text-xs text-zinc-400">
															{formatDate(tx.date)} ·
															<span class="font-semibold text-zinc-700 tabular-nums">
																{formatCents(tx.amountCents, getLocale(), tx)}
															</span>
														</span>
													</a>
												</td>
												<td class="px-4 py-3 align-middle">
													<div class="flex flex-wrap items-center justify-between gap-2">
														<div class="flex flex-col items-start gap-1">
															{#if tx.suggestion}
																<div class="flex items-center gap-2">
																	<span
																		class="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-[13px] font-medium text-zinc-800"
																	>
																		<span
																			class="h-2 w-2 shrink-0 rounded-full {getCategoryColor(
																				tx.suggestion.category
																			)}"
																		></span>
																		{categoryDisplayName(tx.suggestion.category)}
																	</span>
																	{#if tx.suggestion.nature}
																		<span
																			class="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
																		>
																			{formatNatureLabel(tx.suggestion.nature)}
																		</span>
																	{/if}
																</div>
																<span class="text-xs text-zinc-500">
																	{proposalSource(tx.suggestion)}
																</span>
															{:else}
																<span class="text-xs text-zinc-400">
																	{m.transactions_no_suggestion()}
																</span>
															{/if}
														</div>
														<div class="flex items-center gap-1.5">
															{#if tx.suggestion}
																<form
																	method="POST"
																	action="?/acceptSuggestion"
																	use:enhance={({ formElement }) => {
																		const txId = tx.id;
																		acceptSubmittingIds = new Set([...acceptSubmittingIds, txId]);
																		return async ({ result, update }) => {
																			const refocus =
																				result.type === 'success'
																					? await rowHandled(formElement, 'accept', txId)
																					: undefined;
																			const held = document.activeElement;
																			await update({ reset: false });
																			refocus?.(held);
																			if (result.type === 'failure') refreshAfterRefusedAccept();
																			acceptSubmittingIds = new Set(
																				[...acceptSubmittingIds].filter((id) => id !== txId)
																			);
																		};
																	}}
																>
																	<input type="hidden" name="transactionId" value={tx.id} />
																	<input
																		type="hidden"
																		name="proposed"
																		value={tx.suggestion.category}
																	/>
																	<input
																		type="hidden"
																		name="seen"
																		value={encodeSeenRow(seenRowOf(tx))}
																	/>
																	<input
																		type="hidden"
																		name="category"
																		value={tx.suggestion.category}
																	/>
																	<input
																		type="hidden"
																		name="nature"
																		value={tx.suggestion.nature ?? ''}
																	/>
																	<Button
																		type="submit"
																		variant="secondary"
																		size="sm"
																		loading={acceptSubmittingIds.has(tx.id)}
																	>
																		{m.transactions_accept()}
																	</Button>
																</form>
															{/if}
															<Button
																variant="secondary"
																size="sm"
																onclick={() => openRuleModal(tx.id, tx.label, tx.suggestion)}
															>
																{m.transactions_rule_button()}
															</Button>
															<Button
																variant="ghost"
																size="sm"
																onclick={(event) =>
																	rowHandled(event.target as Element, 'ignore', tx.id)}
															>
																{m.transactions_ignore()}
															</Button>
														</div>
													</div>
												</td>
											</tr>
										{/if}
									{/each}
								</tbody>
							</table>
						{:else}
							<DataTable
								{columns}
								rows={data.transactions}
								row={rowAttributes}
								{sort}
								sortable={['date', 'amount']}
								sortHref={(key) => buildSortHref(pressedSort(sort, key, TRANSACTION_SORT))}
								onplace={(key, index) =>
									keepColumns(placeColumn(shownColumns, key as TransactionColumn, index))}
								picking={selection.on
									? {
											picked: (tx) => selection.has(tx.id),
											label: pickLabel,
											allLabel: m.select_page(),
											onpick: pickRows
										}
									: undefined}
							/>
						{/if}
					{:else}
						<div class="p-6">
							{#if classificationMode}
								<p class="text-sm text-zinc-500">{m.transactions_all_classified()}</p>
							{:else if filteredTotalsState === 'error'}
								<!-- "Aucune transaction pour ces critères" is a claim about the criteria having
								     been applied. When the filter was rejected they never were, so the list is
								     empty for a different reason and must say so. -->
								<p class="text-sm text-zinc-500">{m.transactions_empty_query_error_title()}</p>
								<p class="mt-1 text-sm text-zinc-500">
									{m.transactions_empty_query_error_body()}
								</p>
							{:else}
								<p class="text-sm text-zinc-500">{m.transactions_no_transactions_criteria()}</p>
								<!-- The testid distinguishes this reset from the summary row's, which carries the
								     same words and is on screen at the same time whenever a filter returns nothing.
								     TapLink has no rest spread, so the attribute goes on a wrapper or it is
								     silently dropped. -->
								<div class="mt-2" data-testid="empty-reset-filters">
									<TapLink href="/transactions">{m.transactions_reset_filters_link()}</TapLink>
								</div>
							{/if}
						</div>
					{/if}
				</div>
				{#if visibleTransactions.length > 0 && hasFoot}
					<!-- The pager again under the rows (#1295): a full page is longer than a screen. -->
					<div class="flex items-center justify-between gap-2 border-t border-zinc-200 px-4 py-3">
						{@render tableFoot()}
					</div>
				{/if}
			</section>

			<!-- Panneau détail — on demand only. There is no "select a transaction" placeholder and no
			     empty column: a column announcing its own emptiness is still an occupied column.
			     `position: sticky` keeps the panel in view while a long list scrolls, and it stays at
			     the TOP of its column rather than following the selected row — a card moving vertically
			     during scroll is unreadable.
			     `max-height` + `overflow-y: auto` is amendment 3, and it is load-bearing rather than
			     defensive: the panel holds six sections and exceeds 800px with them open. `sticky`
			     alone pins the top edge, so everything past the fold would simply be unreachable —
			     clipped, with no scroll of its own and no page scroll that can bring it back. The
			     element that scrolls is the same element that sticks, which is legal: an overflow
			     ANCESTOR would break stickiness, an overflow self does not. -->
			{#if data.selectedTransaction}
				<div
					class="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto"
					data-testid="detail-sticky"
				>
					<aside
						class="rounded-lg border border-zinc-200 bg-white"
						aria-label={m.transactions_detail_region_aria()}
						data-testid="transaction-detail"
					>
						<div
							class="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-t-lg border-b border-zinc-200 bg-white px-4 py-3"
						>
							<h2 class="text-base font-bold">{m.transactions_detail_heading()}</h2>
							<!-- 28px of visible glyph inside a 44x44 target, per the design's own floor. It is a
							     link rather than a button because closing IS a navigation: it drops `?selected=`,
							     so Back returns to the open panel and the state survives a reload. -->
							<a
								href={resolve(buildDeselectedHref())}
								aria-label={m.transactions_detail_close_aria()}
								data-sveltekit-reset="false"
								onclick={(event) => {
									// The href is what survives with JS off and what a middle-click uses; the handler
									// exists only so focus can be put back on the row afterwards, which a plain link
									// navigation cannot do.
									if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
										return;
									event.preventDefault();
									void closeDetail();
								}}
								class="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 focus:ring-2 focus:ring-zinc-400 focus:outline-none"
							>
								<Icon name="close" class="h-5 w-5" />
							</a>
						</div>
						<div class="space-y-0">
							<!-- En-tête détail -->
							<div class="border-b border-zinc-100 px-4 py-3">
								<div class="flex items-start justify-between gap-2">
									<div>
										<p class="text-sm text-zinc-400">{formatDate(data.selectedTransaction.date)}</p>
										<p class="mt-0.5 text-sm font-semibold text-zinc-900">
											{selectedPayee}
										</p>
										{#if showRawLabel}
											<p class="mt-0.5 text-xs break-all text-zinc-500" data-testid="raw-label">
												<span class="sr-only">{m.transactions_table_label()}:</span>
												{data.selectedTransaction.label}
											</p>
										{/if}
										<p
											class="mt-1 text-xl font-semibold tabular-nums {data.selectedTransaction
												.type === 'income'
												? 'text-emerald-700'
												: 'text-rose-600'}"
										>
											{formatCents(
												data.selectedTransaction.amountCents,
												getLocale(),
												data.selectedTransaction
											)}
										</p>
									</div>
									<Button
										variant="ghost-danger"
										size="sm"
										onclick={() => openDeleteConfirm(data.selectedTransaction!)}
									>
										{m.common_delete()}
									</Button>
								</div>
								{@render lockedNote()}
							</div>

							<!-- Bloc proposition (mode classement uniquement) : toujours affiché, pré-rempli
						     avec la suggestion de règle ou "Non catégorisé" par défaut sinon (jamais masqué). -->
							{#if classificationMode}
								<TransactionProposalCard
									transactionId={data.selectedTransaction.id}
									suggestion={data.selectedSuggestion}
									seen={seenRowOf(data.selectedTransaction)}
									categoryOptions={data.categoryOptions}
									natureOptions={data.natureOptions}
									variant="panel"
									acceptVariant="secondary"
									{getCategoryColor}
									{formatNatureLabel}
									acceptError={form?.acceptError}
									onAccepted={handleAccepted}
									onRefused={refreshAfterRefusedAccept}
									onIgnore={handleIgnore}
									onCreateRule={(category, nature) =>
										openRuleModal(data.selectedTransaction!.id, data.selectedTransaction!.label, {
											category,
											nature
										})}
								/>
							{/if}

							<div class="space-y-4 px-4 py-4">
								<!-- Résumé rapide -->
								<dl class="grid gap-2 text-sm">
									<div class="flex justify-between gap-3">
										<dt class="text-zinc-500">{m.transactions_summary_source()}</dt>
										<dd class="text-right font-medium">
											{transactionSourceLabel(data.selectedTransaction.source)}
										</dd>
									</div>
									<div class="flex justify-between gap-3">
										<dt class="text-zinc-500">{m.transactions_summary_type()}</dt>
										<dd class="text-right">
											<span
												class="rounded px-1.5 py-0.5 text-xs font-semibold
											{data.selectedTransaction.type === 'income'
													? 'bg-emerald-50 text-emerald-700'
													: 'bg-rose-50 text-rose-700'}"
											>
												{data.selectedTransaction.type === 'income'
													? m.nature_income()
													: m.transactions_type_expense()}
											</span>
										</dd>
									</div>
									<div class="flex justify-between gap-3">
										<dt class="text-zinc-500">{m.transactions_summary_nature()}</dt>
										<dd class="text-right">
											<span class="text-xs text-zinc-600">
												{formatNatureLabel(data.selectedTransaction.nature)}
											</span>
											<span class="ml-1 text-[11px] text-zinc-400">
												({formatNatureSource(data.selectedTransaction.natureSource)})
											</span>
										</dd>
									</div>
								</dl>

								<!-- Catégorie manuelle -->
								<section class="rounded-xl border border-zinc-200 p-3">
									<h3 class="text-sm font-semibold">{m.transactions_manual_category_heading()}</h3>
									{#if splitsSavedCount !== null}
										<AlertBanner variant="success" size="sm" class="mt-2">
											{m.splits_success_saved({ count: splitsSavedCount })}
										</AlertBanner>
									{:else if splitsRemoved}
										<!-- Names the recovered category, which is what makes the removal obviously
										     lossless without a dialog having promised it in advance (1i). -->
										<AlertBanner variant="success" size="sm" class="mt-2">
											{m.splits_success_removed({
												category: categoryDisplayName(data.selectedTransaction.category)
											})}
										</AlertBanner>
									{/if}
									<form
										class="mt-3 grid gap-2"
										method="POST"
										action={panelFormAction('saveManualCategory')}
										use:enhance={enhancePanelForm(
											(value) => (categorySaving = value),
											categorySaved
										)}
									>
										<input type="hidden" name="transactionId" value={data.selectedTransaction.id} />
										<input type="hidden" name="manualCategory" value={manualCategoryValue} />
										<label class="grid gap-1 text-sm font-medium text-zinc-600">
											<span class="sr-only">{m.budgets_field_category()}</span>
											<!--
												D1 / 1j: neutralised IN SITU, never hidden and never silently ignored.
												`softDisabled` rather than `disabled` so it keeps its place in the tab
												order and can point at the sentence the editor renders below.
											-->
											<Combobox
												value={manualCategoryValue}
												options={[
													{ value: '', label: m.transactions_automatic() },
													...data.categoryOptions.map((c) => ({
														value: c,
														label: categoryDisplayName(c)
													}))
												]}
												placeholder={m.transactions_automatic()}
												ariaLabel={m.transactions_manual_category_heading()}
												softDisabled={splitEditorActive}
												aria-describedby={splitEditorActive ? desktopParentLockId : undefined}
												onValueChange={(v) => {
													manualCategoryValue = v;
												}}
											/>
										</label>
										<!--
											THE REFUSAL, and where it appears is a decision rather than wiring.

											It stays INSIDE this form, between the control it is about and the button that
											submitted it: this panel holds four forms, so a shared banner at its top could
											not say which one refused. That is the rule the répartition editor already
											states for itself, « l'échec appartient à ce formulaire », and this is the
											same class of event, so it gets the same treatment rather than a second one.

											`AlertBanner variant="error"` rather than the bare rose line that was here:
											it carries `role="alert"`, and the announcement is the whole point now that the
											panel survives. The refusal arrives with nothing else on screen changing, so a
											reader looking anywhere but this corner has no other signal. It also brings an
											icon, so "this is a refusal" is not carried by colour alone.

											NOT the treatment /settings uses for its two rose lines. Those validate as the
											user types; an assertive announcement per keystroke would be noise. This one
											answers a submit the user has already made.
										-->
										{#if form?.manualCategoryError}
											<AlertBanner variant="error" size="sm">
												{form.manualCategoryError}
											</AlertBanner>
										{/if}
										<div class="flex flex-wrap gap-2">
											<Button
												variant="secondary"
												type="submit"
												size="sm"
												loading={categorySaving}
												done={categorySaved.on && !categoryIsDirty}
												doneLabel={m.common_saved()}
												disabled={!categoryIsDirty}
											>
												{m.common_save()}
											</Button>
											<!--
												Withheld while the editor is open, and this is not cosmetic: this button
												submits `manualCategory=""`, which is a WRITE to the parent's category —
												the one thing D1 forbids while parts exist. The server refuses it anyway
												(`saveManualCategory` carries `splits: { none: {} }`), so offering it
												would be offering a button whose only outcome is a silent refusal.
											-->
											{#if data.selectedTransaction.manualCategory && !splitEditorActive}
												<Button
													type="submit"
													variant="secondary"
													size="sm"
													name="manualCategory"
													value=""
												>
													{m.transactions_reset()}
												</Button>
											{/if}
										</div>
									</form>
									{@render ruleOfferSlot()}

									<!--
										1b: ONE action, 44px, directly under the selector, in the card it modifies —
										« on la trouve au moment exact où l'on constate qu'une catégorie ne suffit
										pas ». Not an overflow menu and not a footer button: that would make it a
										feature to discover instead of an answer to a difficulty. The label says what
										will happen rather than naming the feature.
									-->
									{#if data.selectedTransaction.splitEntryAvailable}
										<button
											type="button"
											class="mt-2 flex min-h-[44px] w-full items-center gap-2 rounded-xl px-1 text-left text-sm font-medium text-zinc-700 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
											onclick={() => (splitDraftOpen = true)}
										>
											<Icon name="split" class="h-4 w-4 shrink-0" />
											{m.splits_entry_action()}
										</button>
									{/if}

									<p class="mt-2">
										<TapLink href="/categories">{m.transactions_manage_categories_link()}</TapLink>
									</p>
								</section>

								<!-- Répartition — spec §9.1's fourth sibling section -->
								{#if splitEditorActive}
									<section class="rounded-xl border border-zinc-200 p-3">
										<form method="POST" action={splitFormAction} use:enhance={enhanceSplitForm}>
											{#key splitPartsSignature}
												<SplitEditor
													transactionId={data.selectedTransaction.id}
													amountCents={data.selectedTransaction.amountCents}
													denomination={data.selectedTransaction}
													parentCategoryId={data.selectedTransaction.splitInheritCategoryId ?? ''}
													categoryOptions={data.splitCategoryOptions}
													existingParts={splitParts.length > 0 ? splitParts : null}
													conflictPositions={splitsConflictPositions}
													error={splitEditorError}
													parentLockId={desktopParentLockId}
													saving={splitSaving}
													bind:dirty={splitsDirtyDesktop}
												/>
											{/key}
										</form>
									</section>
								{/if}

								<!-- Nature manuelle -->
								<section class="rounded-xl border border-zinc-200 p-3">
									<h3 class="text-sm font-semibold">{m.transactions_manual_nature_heading()}</h3>
									<form
										class="mt-3 grid gap-2"
										method="POST"
										action={panelFormAction('saveManualNature')}
										use:enhance={enhancePanelForm((value) => (natureSaving = value), natureSaved)}
									>
										<input type="hidden" name="transactionId" value={data.selectedTransaction.id} />
										<input type="hidden" name="manualNature" value={manualNatureValue} />
										<label class="grid gap-1 text-sm font-medium text-zinc-600">
											{m.categories_table_nature()}
											<Select
												value={manualNatureValue}
												options={[
													{ value: '', label: m.categories_nature_none() },
													...data.natureOptions.map((n) => ({
														value: n,
														label: formatNatureLabel(n)
													}))
												]}
												ariaLabel={m.transactions_manual_nature_heading()}
												onValueChange={(v) => {
													manualNatureValue = v;
												}}
											/>
										</label>
										<!-- Same banner as the manual category form's, for the reasons written out there. -->
										{#if form?.manualNatureError}
											<AlertBanner variant="error" size="sm">
												{form.manualNatureError}
											</AlertBanner>
										{/if}
										<div class="flex flex-wrap gap-2">
											<Button
												variant="secondary"
												type="submit"
												size="sm"
												loading={natureSaving}
												done={natureSaved.on && !natureIsDirty}
												doneLabel={m.common_saved()}
												disabled={!natureIsDirty}
											>
												{m.common_save()}
											</Button>
											{#if data.selectedTransaction.manualNature}
												<Button
													type="submit"
													variant="secondary"
													size="sm"
													name="manualNature"
													value=""
												>
													{m.transactions_reset()}
												</Button>
											{/if}
										</div>
									</form>
								</section>

								<!-- Étiquettes -->
								<TransactionTagsEditor
									transactionId={data.selectedTransaction.id}
									tags={data.selectedTransaction.tags}
									allTags={allTagOptions}
									action={panelFormAction('saveTags')}
									enhanceSubmit={enhancePanelForm((value) => (tagsSaving = value), tagsSaved)}
									saving={tagsSaving}
									saved={tagsSaved.on}
									error={form?.tagsError}
									bind:dirty={tagsDirtyDesktop}
								/>

								<TransactionNoteEditor
									transactionId={data.selectedTransaction.id}
									note={data.selectedTransaction.notes}
									action={panelFormAction('saveNote')}
									enhanceSubmit={enhancePanelForm((value) => (noteSaving = value), noteSaved)}
									saving={noteSaving}
									saved={noteSaved.on}
									error={form?.noteError}
									bind:dirty={noteDirtyDesktop}
								/>

								{@render receiptsBlock()}

								{@render linkedTransferBlock()}

								<!-- Détails bancaires -->
								<div class="rounded-xl border border-zinc-200">
									<h3 class="m-0">
										<button
											type="button"
											class="flex w-full items-center justify-between rounded-t-md px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset"
											onclick={() => toggleSection('bankFields')}
											aria-expanded={openSections.has('bankFields')}
										>
											<span class="text-sm font-semibold">
												{m.transactions_bank_details_heading()}
											</span>
											<Icon
												name="chevron-down"
												class="h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 {openSections.has(
													'bankFields'
												)
													? 'rotate-180'
													: ''}"
											/>
										</button>
									</h3>
									{#if openSections.has('bankFields')}
										<div class="border-t border-zinc-100 px-4 py-4">
											{#if data.selectedTransaction.bankFields.length > 0 || data.selectedTransaction.account || data.selectedTransaction.bankOperationType}
												<dl class="grid gap-2 text-sm">
													{#if data.selectedTransaction.account}
														{@const bucket = data.selectedTransaction.account}
														<div>
															<dt class="font-medium text-zinc-700">
																{m.transactions_account_label()}
															</dt>
															<dd class="mt-0.5 text-zinc-600">
																{#if bucket.netWorthAccountName}
																	{bucket.netWorthAccountName}
																{:else if bucket.showSource}
																	{bucket.displayName} · {bucket.source}
																{:else}
																	{bucket.displayName}
																{/if}
															</dd>
														</div>
													{/if}
													{#if data.selectedTransaction.bankOperationType}
														<div>
															<dt class="font-medium text-zinc-700">
																{m.transactions_operation_type_label()}
															</dt>
															<dd class="mt-0.5 text-zinc-600">
																{data.selectedTransaction.bankOperationType}
															</dd>
														</div>
													{/if}
													{#each data.selectedTransaction.bankFields as field (field.label)}
														<div>
															<dt class="font-medium text-zinc-700">{field.label}</dt>
															<dd class="mt-0.5 text-zinc-600">{field.value}</dd>
														</div>
													{/each}
												</dl>
											{:else}
												<p class="text-sm text-zinc-500">{m.transactions_no_bank_details()}</p>
											{/if}
										</div>
									{/if}
								</div>

								<!-- Traçabilité -->
								<div class="rounded-xl border border-zinc-200">
									<h3 class="m-0">
										<button
											type="button"
											class="flex w-full items-center justify-between rounded-t-md px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset"
											onclick={() => toggleSection('traceability')}
											aria-expanded={openSections.has('traceability')}
										>
											<span class="text-sm font-semibold">
												{m.transactions_traceability_heading()}
											</span>
											<Icon
												name="chevron-down"
												class="h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 {openSections.has(
													'traceability'
												)
													? 'rotate-180'
													: ''}"
											/>
										</button>
									</h3>
									{#if openSections.has('traceability')}
										<div class="border-t border-zinc-100 px-4 py-4">
											<dl class="grid gap-3 text-sm">
												{#if data.selectedTransaction.importBatch}
													<div>
														<dt class="font-medium text-zinc-700">
															{m.transactions_import_label()}
														</dt>
														<dd class="mt-0.5 text-zinc-600">
															<a
																class="text-zinc-700 underline-offset-2 hover:underline"
																href={resolve(
																	`/transactions?importBatch=${data.selectedTransaction.importBatch.id}` as `/transactions?${string}`
																)}
															>
																{data.selectedTransaction.importBatch.fileName ??
																	m.imports_default_file_name()}
															</a>
														</dd>
													</div>
												{/if}
												{#if data.selectedTransaction.reference}
													<div>
														<dt class="font-medium text-zinc-700">
															{m.transactions_reference_label()}
														</dt>
														<dd class="mt-0.5 text-zinc-600">
															{data.selectedTransaction.reference}
														</dd>
													</div>
												{/if}
												{#if data.selectedTransaction.dedupeKey}
													<div>
														<dt class="font-medium text-zinc-700">
															{m.transactions_dedupe_label()}
														</dt>
														<dd class="mt-0.5 text-zinc-600">
															{data.selectedTransaction.dedupeKey}
														</dd>
													</div>
												{/if}
												{#if data.selectedTransaction.apiToken}
													<div>
														<dt class="font-medium text-zinc-700">
															{m.transactions_added_by_api_label()}
														</dt>
														<dd class="mt-0.5 break-words text-zinc-600">
															{data.selectedTransaction.apiToken}
														</dd>
													</div>
												{/if}
												<div>
													<dt class="font-medium text-zinc-700">
														{m.transactions_created_label()}
													</dt>
													<dd class="mt-0.5 text-zinc-600">
														{formatMoment(data.selectedTransaction.createdAt)}
													</dd>
												</div>
												<div>
													<dt class="font-medium text-zinc-700">
														{m.transactions_updated_label()}
													</dt>
													<dd class="mt-0.5 text-zinc-600">
														{formatMoment(data.selectedTransaction.updatedAt)}
													</dd>
												</div>
											</dl>
										</div>
									{/if}
								</div>
							</div>
						</div>
					</aside>
				</div>
			{/if}
		</div>

		<!-- The one pager, four mounts (#1295). -->
		{#snippet pageControls()}
			<Pager paging={data.pagination} hrefOf={buildPageHref} />
		{/snippet}

		{#snippet sortChoice()}
			{#key givenUp}
				<Select
					ariaLabel={m.transactions_sort_aria({
						order:
							SORT_CHOICES.find(({ value }) => value === `${sort.key}:${sort.dir}`)?.label ?? ''
					})}
					options={SORT_CHOICES}
					value="{sort.key}:{sort.dir}"
					onValueChange={(value) =>
						goto(resolve(buildSortHref(parseTableSort(value, TRANSACTION_SORT))), { reset: false })}
				/>
			{/key}
		{/snippet}

		{#snippet tableFoot()}
			{#if canResize}
				{#key givenUp}
					<RowsPerPage
						page={data.pagination.page}
						size={data.pagination.pageSize}
						hrefOf={buildPageHref}
					/>
				{/key}
			{/if}
			{#if data.pagination.hasPrevious || data.pagination.hasNext}
				<div class="ml-auto flex items-center gap-2">{@render pageControls()}</div>
			{/if}
		{/snippet}

		{#snippet mobilePager()}
			<!-- Full width, 44 px, above and under the list (#1295, owner 2026-12-05): a pager only
			     under 25 cards meant scrolling to the bottom to turn the page. Ghost, so two bordered
			     buttons do not outweigh the totals above them. -->
			{@const pages = data.pagination.hasPrevious || data.pagination.hasNext}
			{#if classificationMode ? pages : worthSorting || selection.on}
				<div class="flex min-h-11 items-center justify-between gap-2">
					{#if selection.on}
						{@render selectEvery()}
					{:else if !classificationMode}
						<div class="max-w-44 min-w-0 flex-1">{@render sortChoice()}</div>
					{/if}
					{#if pages}
						{#if classificationMode}
							{@render pageControls()}
						{:else}
							<div class="ml-auto flex items-center gap-2">{@render pageControls()}</div>
						{/if}
					{/if}
				</div>
			{/if}
		{/snippet}

		<!-- ============ LISTE — MOBILE ============ -->
		<div
			class="space-y-4 lg:hidden"
			data-testid="mobile-list"
			hidden={data.hasNoTransactions}
			{@attach gestures}
		>
			{#if selection.on}
				<div
					class="sticky top-2 z-20 -mx-4 mb-3! flex min-h-11 items-center justify-between gap-3 px-4 outline-none sm:-mx-6 sm:px-6 {barGround}"
					data-selection
					role="group"
					aria-label={m.select_actions()}
					tabindex="-1"
				>
					{@render selectionCount()}
					<IconButton label={m.select_stop()} onclick={stopSelection}>
						<Icon name="close" class="h-5 w-5" />
					</IconButton>
				</div>
			{:else if filed}
				<div class="sticky top-2 z-20 -mx-4 mb-3! px-4 sm:-mx-6 sm:px-6 {barGround}">
					{@render filingResult()}
				</div>
			{/if}
			<div class={anyFilterActive && !selection.on ? 'space-y-3' : 'space-y-1'}>
				<!-- The summary alone on its row (#1295, owner: be airy); the pager gets its own row. -->
				{#if !selection.on}
					<div class="flex min-h-11 items-center justify-between gap-3">
						{@render summaryCount()}
						{#if canSelect}
							<button
								type="button"
								data-selection-start
								class="{textAction} shrink-0"
								onclick={startSelection}
							>
								{m.select_start()}
							</button>
						{/if}
					</div>
					{@render summaryActions('mobile')}
					{@render summaryDisabledReason('mobile')}
				{/if}
				{@render bulkOverLimitBanner()}
				{@render bulkTagBanner()}
				<!-- Last, against the rows it orders and turns. -->
				{@render mobilePager()}
			</div>

			{#if isNavigatingTransactions}
				<div class="space-y-3" role="status" aria-live="polite">
					<span class="sr-only">{m.common_loading_page()}</span>
					{#each { length: 5 } as _, i (i)}
						<!-- `chips` is what this skeleton is standing in for: these placeholders replace the
						     mobile ListCards that carry tag chips, so without the slot the row grows the moment
						     real data lands. Always drawn, never gated on whether the user has tags: there is no
						     count to know while the rows are still loading, and a slot that only appears
						     afterwards shifts the layout exactly as much as no slot at all. -->
						<Skeleton chips />
					{/each}
				</div>
			{:else if visibleTransactions.length > 0}
				<div class="space-y-3">
					{#each data.transactions as tx, index (tx.id)}
						<!-- A day heads its rows (#1295): the 390 row carries no date of its own. -->
						{#if byDay && tx.date !== data.transactions[index - 1]?.date}
							<h3 class="px-1 pt-2 text-xs font-medium text-zinc-500">{formatDate(tx.date)}</h3>
						{/if}
						{#if classificationMode}
							{#if !focusHandledIds.has(tx.id)}
								<div data-row out:rowLeave>
									<ListCard active={data.selectedTransaction?.id === tx.id}>
										<a
											href={resolve(buildSelectedHref(tx.id))}
											class="flex items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:outline-none"
										>
											<Avatar initials={getInitials(tx.payee)} size={32} />
											<div class="min-w-0 flex-1">
												<p class="truncate text-[14.5px] font-semibold text-zinc-900">{tx.payee}</p>
												<p class="mt-0.5 text-xs text-zinc-400">{formatDate(tx.date)}</p>
											</div>
											<div
												class="shrink-0 text-[14.5px] font-bold tabular-nums {tx.type === 'income'
													? 'text-emerald-600'
													: 'text-rose-600'}"
											>
												{formatCents(tx.amountCents, getLocale(), tx)}
											</div>
										</a>

										{#if tx.suggestion}
											<div
												class="mt-3 flex items-center gap-2 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2.5"
											>
												<Icon name="suggestion" class="h-3.5 w-3.5 shrink-0 text-zinc-500" />
												<span class="flex flex-col gap-0.5 text-xs text-zinc-600">
													<span>
														{m.transactions_suggested_label()}
														<strong class="font-bold text-zinc-900">
															{categoryDisplayName(tx.suggestion.category)}
														</strong>
														{#if tx.suggestion.nature}
															· {formatNatureLabel(tx.suggestion.nature)}{/if}
													</span>
													<span class="text-zinc-500">{proposalSource(tx.suggestion)}</span>
												</span>
											</div>
											<div class="mt-3 flex items-center gap-2">
												<Button
													variant="ghost"
													size="sm"
													class="!flex min-h-[44px] items-center justify-center px-2"
													onclick={(event) => rowHandled(event.target as Element, 'ignore', tx.id)}
												>
													{m.transactions_ignore()}
												</Button>
												<Button
													variant="secondary"
													size="sm"
													class="!flex min-h-[44px] flex-1 items-center justify-center"
													onclick={() => openRuleModal(tx.id, tx.label, tx.suggestion)}
												>
													{m.transactions_rule_button()}
												</Button>
												<form
													method="POST"
													action="?/acceptSuggestion"
													class="flex-1"
													use:enhance={({ formElement }) => {
														const txId = tx.id;
														acceptSubmittingIds = new Set([...acceptSubmittingIds, txId]);
														return async ({ result, update }) => {
															const refocus =
																result.type === 'success'
																	? await rowHandled(formElement, 'accept', txId)
																	: undefined;
															const held = document.activeElement;
															await update({ reset: false });
															refocus?.(held);
															if (result.type === 'failure') refreshAfterRefusedAccept();
															acceptSubmittingIds = new Set(
																[...acceptSubmittingIds].filter((id) => id !== txId)
															);
														};
													}}
												>
													<input type="hidden" name="transactionId" value={tx.id} />
													<input type="hidden" name="proposed" value={tx.suggestion.category} />
													<input type="hidden" name="seen" value={encodeSeenRow(seenRowOf(tx))} />
													<input type="hidden" name="category" value={tx.suggestion.category} />
													<input type="hidden" name="nature" value={tx.suggestion.nature ?? ''} />
													<Button
														type="submit"
														variant="secondary"
														size="sm"
														loading={acceptSubmittingIds.has(tx.id)}
														class="!flex min-h-[44px] w-full items-center justify-center"
													>
														{m.transactions_accept()}
													</Button>
												</form>
											</div>
										{:else}
											<p class="mt-3 text-xs text-zinc-400">{m.transactions_no_suggestion()}</p>
											<div class="mt-3 flex items-center gap-2">
												<Button
													variant="ghost"
													size="sm"
													class="!flex min-h-[44px] items-center justify-center px-2"
													onclick={(event) => rowHandled(event.target as Element, 'ignore', tx.id)}
												>
													{m.transactions_ignore()}
												</Button>
												<Button
													variant="secondary"
													size="sm"
													class="!flex min-h-[44px] flex-1 items-center justify-center"
													onclick={() => openRuleModal(tx.id, tx.label, tx.suggestion)}
												>
													{m.transactions_rule_button()}
												</Button>
											</div>
										{/if}
									</ListCard>
								</div>
							{/if}
						{:else}
							<ListCard
								href={buildSelectedHref(tx.id)}
								linkId={`tx-row-${tx.id}`}
								pickId={tx.id}
								active={data.selectedTransaction?.id === tx.id}
								pick={selection.on
									? {
											checked: selection.has(tx.id),
											label: pickLabel(tx),
											onchange: (on) => pickRows([tx], on)
										}
									: undefined}
							>
								<div class="flex items-center gap-3">
									{#if selection.on}
										<span class="grid size-8 shrink-0 place-items-center">
											<CheckMark checked={selection.has(tx.id)} draw />
										</span>
									{:else}
										<!-- It ticks, up to the edges of the card: 32 px are too few for a thumb. -->
										<span
											data-pick-spot
											class="relative before:absolute before:-inset-y-6 before:-right-1.5 before:-left-4"
										>
											<Avatar initials={getInitials(tx.payee)} size={32} />
										</span>
									{/if}
									<div class="min-w-0 flex-1">
										<p class="truncate text-[14.5px] font-semibold text-zinc-900">{tx.payee}</p>
										<!-- PINNED TO 22px ON EVERY ROW, badge or no badge (design 1n/1o). An ordinary
											     meta line is 15px and the badge is 22 including its borders, so a répartie row
											     grew by 7 — the tags chantier's regression exactly: a component taller than the
											     line hosting it. The height is RESERVED here rather than paid by the rows that
											     carry one, which costs every 390 row 7px and about one row per screen at 844.
											     That is the price of a table whose height does not depend on its content, and
											     the alternative (a 15px badge) falls under the 24px target floor the moment it
											     becomes interactive again. Reserve the height on the line; never let the
											     content push it. -->
										<div class="mt-0.5 flex h-[22px] items-center gap-1.5 text-xs text-zinc-500">
											<span
												class="h-1.5 w-1.5 shrink-0 rounded-full {getCategoryColor(
													rowCategory(tx)
												)}"
											></span>
											<!-- TWO SPANS, NOT ONE, AND THAT IS 1n'S OWN STRUCTURE: the category is the
												     single element carrying `text-overflow: ellipsis` and everything beside it
												     is `flex-shrink:0`. Shipped as one span the ellipse landed on whatever came
												     last, which here is the NATURE — « Produits ménagers · Dépense… », a word
												     cut out of a closed set of seven, where a cut CATEGORY still reads as a
												     recognisable prefix of a name the user wrote. Same one line, same 22px, same
												     content; only which of the two gives way changes. -->
											<span class="min-w-0 truncate">{categoryDisplayName(rowCategory(tx))}</span>
											{#if !byDay}
												<span class="shrink-0">{formatShortDate(tx.date, getLocale())}</span>
											{/if}
											<!-- Inert at 390: a 22px target glued to a full-row target is two destinations
												     under one thumb. The sentence that replaces « fois deux » travels inside the
												     component, so nothing here can render a badge without its explanation. -->
											{#if tx.splitIndicator}
												<SplitBadge
													parts={badgeParts(tx.splitIndicator)}
													otherCategoryCount={tx.splitIndicator.otherCategoryCount}
													dominantCategory={categoryDisplayName(rowCategory(tx))}
													denomination={tx}
												/>
											{/if}
											{@render linkedBadge(tx.linkedAccount)}
											{@render receiptMark(tx.receiptCount)}
										</div>
									</div>
									<div class="shrink-0 text-right">
										<div class="text-[14.5px] font-bold tabular-nums {amountTone(tx)}">
											{formatCents(rowAmountCents(tx), getLocale(), tx)}
										</div>
										<!-- PR5: same rule as the desktop amount cell — see the comment there. -->
										{#if rowPartialMatch(tx)}
											<p class="mt-0.5 text-xs text-zinc-500">
												{m.transactions_row_matched_of({
													amount: formatCents(tx.amountCents, getLocale(), tx)
												})}
											</p>
										{/if}
									</div>
								</div>
								{#if tx.tags.length > 0}
									<div class="mt-1.5 pl-11">
										<TagChips tags={toTagChipItems(tx.tags)} size="sm" />
									</div>
								{/if}
							</ListCard>
						{/if}
					{/each}
					{#if hasFoot}
						<div class="flex items-center justify-between gap-2 pt-1">{@render tableFoot()}</div>
					{/if}
				</div>
			{:else if classificationMode}
				{#snippet allClassifiedIcon()}
					<Icon name="check" class="h-6 w-6 text-emerald-600" />
				{/snippet}
				<EmptyState
					icon={allClassifiedIcon}
					iconBgClass="bg-emerald-50"
					title={m.transactions_empty_all_classified_title()}
				/>
			{:else}
				{#snippet noResultsIcon()}
					<Icon name="search" class="h-5 w-5 text-zinc-400" />
				{/snippet}
				{#snippet noResultsAction()}
					<span data-testid="empty-reset-filters">
						<TapLink href="/transactions">{m.transactions_reset_filters_link()}</TapLink>
					</span>
				{/snippet}
				<!-- Mobile counterpart of the desktop empty state: "Aucun résultat / Aucune transaction
				     ne correspond à ces filtres" describes an applied filter, which is exactly what did
				     NOT happen when the query was rejected. No reset action in that branch either — the
				     filter is still there to be corrected, and clearing it is not the fix. -->
				<EmptyState
					icon={noResultsIcon}
					title={filteredTotalsState === 'error'
						? m.transactions_empty_query_error_title()
						: m.transactions_empty_no_results_title()}
					description={filteredTotalsState === 'error'
						? m.transactions_empty_query_error_body()
						: m.transactions_empty_no_results_body()}
					action={filteredTotalsState === 'error' ? undefined : noResultsAction}
				/>
			{/if}
		</div>
	</section>

	<!-- Tone NEUTRAL, not danger. Abandoning an entry that was never saved is not destructive in the
	     referential's sense: nothing recorded is lost, only something typed. Rose here would spend
	     the alarm colour on the most ordinary interruption there is and leave nothing louder for
	     deleting a transaction, two dialogs away. -->
	{#if pendingNavigation}
		<form
			onsubmit={(event) => {
				// No server action: the confirm button is ConfirmDialog's own `type="submit"`, which
				// exists so the delete and bulk-tag dialogs can post. Here the "submission" is a
				// client-side navigation, so the default is prevented and the replay runs instead.
				event.preventDefault();
				void discardAndNavigate();
			}}
		>
			<ConfirmDialog
				open={pendingNavigation !== null}
				title={m.transactions_unsaved_title()}
				confirmLabel={m.transactions_unsaved_discard()}
				tone="danger"
				cancelLabel={m.transactions_unsaved_stay()}
				onClose={keepEditing}
			>
				<p class="text-sm text-zinc-600">{m.transactions_unsaved_body()}</p>
			</ConfirmDialog>
		</form>
	{/if}

	{#if pendingDelete}
		<form
			method="POST"
			action="?/deleteTransaction"
			use:enhance={() => {
				deleteSubmitting = true;
				return async ({ result, update }) => {
					if (result.type === 'success') closeDeleteConfirm();
					// A statement recorded since the page loaded: the same dialog then asks to unlock.
					if (result.type === 'failure' && result.data?.deleteLocked && pendingDelete)
						pendingDelete.lockedBy = String(result.data.deleteLocked);
					await update();
					deleteSubmitting = false;
				};
			}}
		>
			<input type="hidden" name="transactionId" value={pendingDelete.id} />
			{#if pendingDelete.lockedBy}
				<input type="hidden" name="unlock" value="1" />
			{/if}
			<ConfirmDialog
				open={deleteConfirmOpen}
				title={m.transactions_delete_confirm_title({ label: pendingDelete.label })}
				description={m.imports_delete_confirm_irreversible()}
				confirmLabel={pendingDelete.lockedBy ? m.statement_lock_confirm() : m.common_delete()}
				tone="danger"
				confirmLoading={deleteSubmitting}
				onClose={closeDeleteConfirm}
			>
				<!-- A status: the statement can join the list after a refusal. -->
				<div role="status">
					<OutcomeList
						rows={[
							{
								what: m.transactions_table_amount(),
								becomes: formatCents(pendingDelete.amountCents, getLocale(), pendingDelete)
							},
							...(pendingDelete.lockedBy
								? [
										{
											what: m.statement_lock_statement({
												date: formatDate(pendingDelete.lockedBy)
											}),
											becomes: m.statement_lock_outcome()
										}
									]
								: []),
							...receiptsOutcome(pendingDelete.receiptCount)
						]}
					/>
				</div>
				{#if form?.deleteError}
					<AlertBanner variant="error" class="mt-2">{form.deleteError}</AlertBanner>
				{/if}
			</ConfirmDialog>
		</form>
	{/if}

	{#if bulkTagOpen}
		<!-- The action URL, not the ambient "?/bulkTag" shorthand: see bulkTagActionHref's own
		     comment. It carries the filters for a different reason from the panel's forms, which now
		     build theirs too, and the difference is the point. Those carry the selection so the PANEL
		     survives the response; this one carries the filters because `?/bulkTag` is the only action
		     that reads `url.searchParams`, so dropping them changes the set that gets TAGGED. The GET
		     filter form and this dialog's form are otherwise identical in shape to the delete
		     confirmation just above. -->
		<form
			method="POST"
			action={selection.on ? '?/tagSelected' : bulkTagActionHref}
			use:enhance={() => {
				bulkTagSubmitting = true;
				const ticked = selection.on;
				return async ({ result, update }) => {
					await update({ reset: false });
					bulkTagSubmitting = false;
					if (!ticked || result.type !== 'success') return;
					filed = null;
					selection.stop();
					const undo = await focusShown('[form="bulk-tag-undo-banner"]', '[data-selection-start]');
					// The banner is above the list, which may be scrolled far below it.
					undo?.scrollIntoView({ block: 'center' });
				};
			}}
		>
			{#if selection.on}
				<input type="hidden" name="transactionIds" value={selection.ids.join()} />
			{/if}
			<ConfirmDialog
				open={bulkTagOpen}
				title={bulkTagCount === 1
					? m.tags_bulk_confirm_title_one()
					: m.tags_bulk_confirm_title({ count: bulkTagCount })}
				description={selection.on ? undefined : describeBulkTagFilter().join(' · ')}
				confirmLabel={m.tags_bulk_confirm_cta()}
				confirmLoading={bulkTagSubmitting}
				onClose={closeBulkTag}
			>
				<div class="space-y-3">
					<label for="bulk-tag-name" class="block text-left text-xs font-medium text-zinc-500">
						{m.tags_bulk_name_label()}
					</label>
					<input
						id="bulk-tag-name"
						class="{inputBase} w-full"
						type="text"
						name="tagName"
						autocomplete="off"
						bind:value={bulkTagName}
						maxlength={MAX_TAG_NAME_LENGTH}
						placeholder={m.tags_bulk_name_placeholder()}
						required
					/>
					{#if bulkTagMatch}
						<!-- The second and last allowed tinted surface. It answers what a free-text field
						     alone cannot: that this name already exists, and which tag it is, in that tag's
						     own colour so it reads as the same object the user sees on their rows. -->
						<p class="flex flex-wrap items-center gap-2 text-left text-xs text-zinc-500">
							{m.tags_bulk_existing_tag()}
							<TagChips variant="tinted" max={Infinity} tags={toTagChipItems([bulkTagMatch])} />
						</p>
					{/if}
					{#if form?.bulkTagError}
						<AlertBanner variant="error">{form.bulkTagError}</AlertBanner>
					{/if}
				</div>
			</ConfirmDialog>
		</form>
	{/if}
</main>

<!-- It gives way to the question about unsaved changes, which would open behind it. -->
<ExportDialog
	open={exportOpen && !pendingNavigation}
	onClose={() => (exportOpen = false)}
	onReopen={() => (exportOpen = true)}
	source={exportSource}
/>

<AddTransactionDialog
	bind:open={addOpen}
	categories={data.categoryOptions}
	currency={data.manualEntryCurrency}
	result={form}
/>

<svelte:window onkeydown={handleSelectionKeydown} />

{#if selection.on}
	<!-- In the place of the phone's navigation, which steps aside for it (layout.css). -->
	<div
		data-bottom-bar
		class="fixed inset-x-0 bottom-0 z-30 flex gap-3 border-t border-zinc-200 bg-white px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] lg:hidden"
	>
		<Button
			variant="secondary"
			size="field"
			class="inline-flex min-w-0 flex-1 items-center justify-center gap-2"
			disabled={selection.size === 0}
			loading={filingBusy}
			onclick={() => (picker = 'sheet')}
		>
			<Icon name="categories" class="h-4 w-4" />
			{m.select_file()}
		</Button>
		<Button
			variant="secondary"
			size="field"
			class="inline-flex min-w-0 flex-1 items-center justify-center gap-2"
			disabled={selection.size === 0}
			onclick={openBulkTag}
		>
			<Icon name="tag" class="h-4 w-4" />
			{m.select_tag()}
		</Button>
	</div>
{/if}
<BottomSheet
	open={picker === 'sheet'}
	ariaLabel={m.select_file()}
	onClose={() => (picker = '')}
	initialFocus="panel"
>
	{#snippet header()}
		<h2 class="text-base font-bold text-zinc-950">
			{m.select_file()}
			<span class="font-normal text-zinc-600">
				· {selection.size === 1
					? m.select_count_one()
					: m.select_count_many({ count: selection.size })}
			</span>
		</h2>
	{/snippet}
	<CategoryPicker categories={data.categories} colorOf={getCategoryColor} onpick={fileInto} />
</BottomSheet>

<!-- ============ BOTTOM SHEET DÉTAIL — MOBILE ============ -->
<BottomSheet
	open={Boolean(data.selectedTransaction)}
	ariaLabel={data.selectedTransaction ? selectedPayee : m.transactions_detail_heading()}
	onClose={closeMobileSheet}
	initialFocus="panel"
>
	<!-- The date row and the label are the sheet's identity, so they sit in the fixed header rather
	     than at the top of the scrolling body: the body is 689px of panel against 936px of content,
	     measured at 390x844, and the label used to travel 247px out of view on the way down. Only
	     the identity is lifted — the amount and everything below it keep scrolling. -->
	{#snippet header()}
		{#if data.selectedTransaction}
			<div class="flex flex-col gap-1.5">
				<div class="flex min-h-6 items-center justify-between">
					<span class="text-[12.5px] font-medium text-zinc-400">
						{formatDate(data.selectedTransaction.date)}
					</span>
					<IconButton
						tone="danger"
						class="-my-2.5"
						label={m.common_delete()}
						onclick={() => {
							openDeleteConfirm(data.selectedTransaction!);
							closeMobileSheet();
						}}
					>
						<Icon name="delete" class="h-5 w-5" />
					</IconButton>
				</div>
				<p class="text-[17px] font-bold tracking-tight text-zinc-900">
					{selectedPayee}
				</p>
				{#if showRawLabel}
					<p class="text-xs break-all text-zinc-500" data-testid="raw-label">
						<span class="sr-only">{m.transactions_table_label()}:</span>
						{data.selectedTransaction.label}
					</p>
				{/if}
			</div>
		{/if}
	{/snippet}
	{#if data.selectedTransaction}
		<div class="flex flex-col gap-4">
			<div class="flex flex-col gap-1.5">
				<p
					class="text-[30px] font-extrabold tracking-tight tabular-nums {data.selectedTransaction
						.type === 'income'
						? 'text-emerald-600'
						: 'text-rose-600'}"
				>
					{formatCents(data.selectedTransaction.amountCents, getLocale(), data.selectedTransaction)}
				</p>
				{@render lockedNote()}
			</div>

			<!-- Proposition (mode classement uniquement) : toujours affichée, cf. panneau desktop. -->
			{#if classificationMode}
				<TransactionProposalCard
					transactionId={data.selectedTransaction.id}
					suggestion={data.selectedSuggestion}
					seen={seenRowOf(data.selectedTransaction)}
					categoryOptions={data.categoryOptions}
					natureOptions={data.natureOptions}
					variant="compact"
					{getCategoryColor}
					{formatNatureLabel}
					acceptError={form?.acceptError}
					onAccepted={handleAccepted}
					onRefused={refreshAfterRefusedAccept}
					onIgnore={handleIgnore}
					onCreateRule={(category, nature) =>
						openRuleModal(data.selectedTransaction!.id, data.selectedTransaction!.label, {
							category,
							nature
						})}
				/>
			{/if}

			<!-- Résumé -->
			<dl class="flex flex-col gap-2.5 rounded-xl border border-zinc-100 bg-zinc-50 p-4 text-sm">
				<div class="flex items-center justify-between">
					<dt class="text-zinc-500">{m.transactions_summary_source()}</dt>
					<dd class="font-semibold text-zinc-900">
						{transactionSourceLabel(data.selectedTransaction.source)}
					</dd>
				</div>
				<div class="flex items-center justify-between">
					<dt class="text-zinc-500">{m.transactions_summary_type()}</dt>
					<dd>
						<Badge tone={data.selectedTransaction.type === 'income' ? 'success' : 'danger'}>
							{data.selectedTransaction.type === 'income'
								? m.nature_income()
								: m.transactions_type_expense()}
						</Badge>
					</dd>
				</div>
				<div class="flex items-center justify-between">
					<dt class="text-zinc-500">{m.transactions_summary_nature()}</dt>
					<dd class="text-zinc-900">
						{formatNatureLabel(data.selectedTransaction.nature)}
						<span class="font-normal text-zinc-400">
							({formatNatureSource(data.selectedTransaction.natureSource)})
						</span>
					</dd>
				</div>
			</dl>

			<!-- Catégorie -->
			<section class="flex flex-col gap-2">
				<div class="flex items-center justify-between">
					<h3 class="text-[13px] font-bold text-zinc-900">
						{m.transactions_manual_category_heading()}
					</h3>
					<!-- Withheld while the editor is open for the same reason as its desktop twin: it
					     writes the parent's category, which is what D1 forbids while parts exist. -->
					{#if data.selectedTransaction.manualCategory && !splitEditorActive}
						<button
							type="button"
							class="flex min-h-[44px] items-center border-0 bg-transparent p-0 text-xs font-semibold text-zinc-500 underline"
							onclick={() => {
								manualCategoryValue = '';
								mobileCategoryFormEl?.requestSubmit();
							}}
						>
							{m.transactions_reset()}
						</button>
					{/if}
				</div>
				{#if splitsSavedCount !== null}
					<AlertBanner variant="success" size="sm">
						{m.splits_success_saved({ count: splitsSavedCount })}
					</AlertBanner>
				{:else if splitsRemoved}
					<AlertBanner variant="success" size="sm">
						{m.splits_success_removed({
							category: categoryDisplayName(data.selectedTransaction.category)
						})}
					</AlertBanner>
				{/if}
				<form
					bind:this={mobileCategoryFormEl}
					class="flex flex-col gap-2"
					method="POST"
					action={panelFormAction('saveManualCategory')}
					use:enhance={enhancePanelForm((value) => (categorySaving = value), categorySaved)}
				>
					<input type="hidden" name="transactionId" value={data.selectedTransaction.id} />
					<input type="hidden" name="manualCategory" value={manualCategoryValue} />
					<Combobox
						value={manualCategoryValue}
						options={[
							{ value: '', label: m.transactions_automatic() },
							...data.categoryOptions.map((c) => ({ value: c, label: categoryDisplayName(c) }))
						]}
						placeholder={m.transactions_automatic()}
						ariaLabel={m.transactions_manual_category_heading()}
						softDisabled={splitEditorActive}
						aria-describedby={splitEditorActive ? mobileParentLockId : undefined}
						onValueChange={(v) => {
							manualCategoryValue = v;
						}}
						class="w-full"
						triggerClass="!bg-zinc-50"
					/>
					<!-- Same banner as the desktop panel's, for the reasons written out there. -->
					{#if form?.manualCategoryError}
						<AlertBanner variant="error" size="sm">{form.manualCategoryError}</AlertBanner>
					{/if}
					<Button
						variant="secondary"
						type="submit"
						size="sm"
						loading={categorySaving}
						done={categorySaved.on && !categoryIsDirty}
						doneLabel={m.common_saved()}
						disabled={!categoryIsDirty}
						class="!flex min-h-[38px] items-center justify-center self-end px-4"
					>
						{m.common_save()}
					</Button>
				</form>
				{@render ruleOfferSlot()}

				<!-- 1b, the mobile twin: 48px here, since every control inside the sheet goes to 48 and
				     « le plancher de 44 l'emporte sans exception d'écran ». -->
				{#if data.selectedTransaction.splitEntryAvailable}
					<button
						type="button"
						class="flex min-h-12 w-full items-center gap-2 rounded-xl bg-zinc-50 px-3 text-left text-sm font-medium text-zinc-700 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
						onclick={() => (splitDraftOpen = true)}
					>
						<Icon name="split" class="h-4 w-4 shrink-0" />
						{m.splits_entry_action()}
					</button>
				{/if}

				<p>
					<TapLink href="/categories">{m.transactions_manage_categories_link()}</TapLink>
				</p>
			</section>

			<!-- Répartition -->
			{#if splitEditorActive}
				<section class="flex flex-col gap-2">
					<form method="POST" action={splitFormAction} use:enhance={enhanceSplitForm}>
						{#key splitPartsSignature}
							<SplitEditor
								transactionId={data.selectedTransaction.id}
								amountCents={data.selectedTransaction.amountCents}
								denomination={data.selectedTransaction}
								parentCategoryId={data.selectedTransaction.splitInheritCategoryId ?? ''}
								categoryOptions={data.splitCategoryOptions}
								existingParts={splitParts.length > 0 ? splitParts : null}
								conflictPositions={splitsConflictPositions}
								error={splitEditorError}
								parentLockId={mobileParentLockId}
								saving={splitSaving}
								size="lg"
								bind:dirty={splitsDirtyMobile}
							/>
						{/key}
					</form>
				</section>
			{/if}

			<!-- Nature -->
			<section class="flex flex-col gap-2">
				<div class="flex items-center justify-between">
					<h3 class="text-[13px] font-bold text-zinc-900">
						{m.transactions_manual_nature_heading()}
					</h3>
					{#if data.selectedTransaction.manualNature}
						<button
							type="button"
							class="flex min-h-[44px] items-center border-0 bg-transparent p-0 text-xs font-semibold text-zinc-500 underline"
							onclick={() => {
								manualNatureValue = '';
								mobileNatureFormEl?.requestSubmit();
							}}
						>
							{m.transactions_reset()}
						</button>
					{/if}
				</div>
				<form
					bind:this={mobileNatureFormEl}
					class="flex flex-col gap-2"
					method="POST"
					action={panelFormAction('saveManualNature')}
					use:enhance={enhancePanelForm((value) => (natureSaving = value), natureSaved)}
				>
					<input type="hidden" name="transactionId" value={data.selectedTransaction.id} />
					<input type="hidden" name="manualNature" value={manualNatureValue} />
					<Select
						value={manualNatureValue}
						options={[
							{ value: '', label: m.categories_nature_none() },
							...data.natureOptions.map((n) => ({ value: n, label: formatNatureLabel(n) }))
						]}
						ariaLabel={m.transactions_manual_nature_heading()}
						onValueChange={(v) => {
							manualNatureValue = v;
						}}
						class="h-11 w-full !rounded-xl !border-zinc-200 !bg-zinc-50 px-3.5"
					/>
					<!-- Same banner as the manual category form's, for the reasons written out there. -->
					{#if form?.manualNatureError}
						<AlertBanner variant="error" size="sm">{form.manualNatureError}</AlertBanner>
					{/if}
					<Button
						variant="secondary"
						type="submit"
						size="sm"
						loading={natureSaving}
						done={natureSaved.on && !natureIsDirty}
						doneLabel={m.common_saved()}
						disabled={!natureIsDirty}
						class="!flex min-h-[38px] items-center justify-center self-end px-4"
					>
						{m.common_save()}
					</Button>
				</form>
			</section>

			<!-- Étiquettes -->
			<TransactionTagsEditor
				transactionId={data.selectedTransaction.id}
				tags={data.selectedTransaction.tags}
				allTags={allTagOptions}
				action={panelFormAction('saveTags')}
				enhanceSubmit={enhancePanelForm((value) => (tagsSaving = value), tagsSaved)}
				saving={tagsSaving}
				saved={tagsSaved.on}
				error={form?.tagsError}
				bind:dirty={tagsDirtyMobile}
			/>

			<TransactionNoteEditor
				transactionId={data.selectedTransaction.id}
				note={data.selectedTransaction.notes}
				action={panelFormAction('saveNote')}
				enhanceSubmit={enhancePanelForm((value) => (noteSaving = value), noteSaved)}
				saving={noteSaving}
				saved={noteSaved.on}
				error={form?.noteError}
				bind:dirty={noteDirtyMobile}
			/>

			{@render receiptsBlock()}

			{@render linkedTransferBlock()}

			<!-- Accordéons -->
			<div class="flex flex-col divide-y divide-zinc-100 border-t border-zinc-100">
				<button
					type="button"
					class="flex min-h-[48px] items-center justify-between py-3 text-left"
					onclick={() => toggleSection('bankFields')}
					aria-expanded={openSections.has('bankFields')}
				>
					<span class="text-sm font-semibold text-zinc-900">
						{m.transactions_bank_details_heading()}
					</span>
					<Icon
						name="chevron-down"
						class="h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 {openSections.has(
							'bankFields'
						)
							? 'rotate-180'
							: ''}"
					/>
				</button>
				{#if openSections.has('bankFields')}
					<div class="pb-4">
						{#if data.selectedTransaction.bankFields.length > 0 || data.selectedTransaction.account || data.selectedTransaction.bankOperationType}
							<dl class="grid gap-2 text-sm">
								{#if data.selectedTransaction.account}
									{@const bucket = data.selectedTransaction.account}
									<div>
										<dt class="font-medium text-zinc-700">{m.transactions_account_label()}</dt>
										<dd class="mt-0.5 text-zinc-600">
											{#if bucket.netWorthAccountName}
												{bucket.netWorthAccountName}
											{:else if bucket.showSource}
												{bucket.displayName} · {bucket.source}
											{:else}
												{bucket.displayName}
											{/if}
										</dd>
									</div>
								{/if}
								{#if data.selectedTransaction.bankOperationType}
									<div>
										<dt class="font-medium text-zinc-700">
											{m.transactions_operation_type_label()}
										</dt>
										<dd class="mt-0.5 text-zinc-600">
											{data.selectedTransaction.bankOperationType}
										</dd>
									</div>
								{/if}
								{#each data.selectedTransaction.bankFields as field (field.label)}
									<div>
										<dt class="font-medium text-zinc-700">{field.label}</dt>
										<dd class="mt-0.5 text-zinc-600">{field.value}</dd>
									</div>
								{/each}
							</dl>
						{:else}
							<p class="text-sm text-zinc-500">{m.transactions_no_bank_details()}</p>
						{/if}
					</div>
				{/if}

				<button
					type="button"
					class="flex min-h-[48px] items-center justify-between py-3 text-left"
					onclick={() => toggleSection('traceability')}
					aria-expanded={openSections.has('traceability')}
				>
					<span class="text-sm font-semibold text-zinc-900">
						{m.transactions_traceability_heading()}
					</span>
					<Icon
						name="chevron-down"
						class="h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 {openSections.has(
							'traceability'
						)
							? 'rotate-180'
							: ''}"
					/>
				</button>
				{#if openSections.has('traceability')}
					<div class="pt-1 pb-4">
						<dl class="grid gap-3 text-sm">
							{#if data.selectedTransaction.importBatch}
								<div>
									<dt class="font-medium text-zinc-700">{m.transactions_import_label()}</dt>
									<dd class="mt-0.5 text-zinc-600">
										<a
											class="text-zinc-700 underline-offset-2 hover:underline"
											href={resolve(
												`/transactions?importBatch=${data.selectedTransaction.importBatch.id}` as `/transactions?${string}`
											)}
										>
											{data.selectedTransaction.importBatch.fileName ??
												m.imports_default_file_name()}
										</a>
									</dd>
								</div>
							{/if}
							{#if data.selectedTransaction.reference}
								<div>
									<dt class="font-medium text-zinc-700">{m.transactions_reference_label()}</dt>
									<dd class="mt-0.5 text-zinc-600">{data.selectedTransaction.reference}</dd>
								</div>
							{/if}
							{#if data.selectedTransaction.dedupeKey}
								<div>
									<dt class="font-medium text-zinc-700">{m.transactions_dedupe_label()}</dt>
									<dd class="mt-0.5 text-zinc-600">{data.selectedTransaction.dedupeKey}</dd>
								</div>
							{/if}
							{#if data.selectedTransaction.apiToken}
								<div>
									<dt class="font-medium text-zinc-700">
										{m.transactions_added_by_api_label()}
									</dt>
									<dd class="mt-0.5 break-words text-zinc-600">
										{data.selectedTransaction.apiToken}
									</dd>
								</div>
							{/if}
							<div>
								<dt class="font-medium text-zinc-700">{m.transactions_created_label()}</dt>
								<dd class="mt-0.5 text-zinc-600">
									{formatMoment(data.selectedTransaction.createdAt)}
								</dd>
							</div>
							<div>
								<dt class="font-medium text-zinc-700">{m.transactions_updated_label()}</dt>
								<dd class="mt-0.5 text-zinc-600">
									{formatMoment(data.selectedTransaction.updatedAt)}
								</dd>
							</div>
						</dl>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</BottomSheet>

<!-- Overlay mode focus : classement d'une transaction à la fois. -->
<TransactionFocusOverlay
	open={focusOpen}
	transaction={data.selectedTransaction}
	suggestion={data.selectedSuggestion}
	categoryOptions={data.categoryOptions}
	natureOptions={data.natureOptions}
	position={focusPosition}
	total={focusStackIds.length}
	canGoPrevious={focusPreviousId !== null}
	canGoNext={focusNextId !== null}
	autoAppliedCount={focusAutoAppliedCount}
	{getCategoryColor}
	{formatNatureLabel}
	{formatDate}
	formatCents={(cents: number, denomination: Denomination) =>
		formatCents(cents, getLocale(), denomination)}
	acceptError={form?.acceptError}
	onClose={closeFocusMode}
	onPrevious={() => {
		if (focusPreviousId) goto(resolve(buildSelectedHref(focusPreviousId)), { reset: false });
	}}
	onNext={() => {
		if (focusNextId) goto(resolve(buildSelectedHref(focusNextId)), { reset: false });
	}}
	onAccepted={handleAccepted}
	onRefused={refreshAfterRefusedAccept}
	onIgnore={handleIgnore}
	onCreateRule={(category, nature) => {
		if (data.selectedTransaction)
			createRuleInFocusMode(
				data.selectedTransaction.id,
				data.selectedTransaction.label,
				category,
				nature
			);
	}}
/>

<!-- Création de règle directe en mode focus (pas de modal) : soumis par createRuleInFocusMode(),
     qui catégorise d'abord la transaction courante (formulaire ci-dessous) puis crée la règle. -->
<form
	bind:this={quickAcceptFormEl}
	method="POST"
	action="?/acceptSuggestion"
	class="hidden"
	use:enhance={() =>
		async ({ result, update }) => {
			await update({ reset: false });
			// A refusal reloads the row, as the card does: its `seen` is built from the selected row,
			// so without it every later « Create a rule » posts the same stale row (pass 1A, 1B F1).
			if (result.type === 'failure') refreshAfterRefusedAccept();
			quickAcceptDone?.(result.type === 'success');
			quickAcceptDone = null;
		}}
>
	<input type="hidden" name="transactionId" value={quickAcceptTarget?.id ?? ''} />
	<input type="hidden" name="proposed" value={quickAcceptTarget?.proposed ?? ''} />
	<input type="hidden" name="seen" value={quickAcceptTarget?.seen ?? ''} />
	<input type="hidden" name="category" value={quickAcceptTarget?.category ?? ''} />
	<input type="hidden" name="nature" value={quickAcceptTarget?.nature ?? ''} />
</form>
<form
	bind:this={quickCreateRuleFormEl}
	method="POST"
	action="?/createRule"
	class="hidden"
	use:enhance={() =>
		async ({ result, update }) => {
			await update({ reset: false });
			const autoAppliedIds =
				result.type === 'success' && result.data && Array.isArray(result.data.autoAppliedIds)
					? (result.data.autoAppliedIds as string[])
					: [];
			quickCreateRuleDone?.(result.type === 'success', autoAppliedIds);
			quickCreateRuleDone = null;
		}}
>
	<input type="hidden" name="name" value={quickCreateRuleTarget?.name ?? ''} />
	<input type="hidden" name="matchText" value={quickCreateRuleTarget?.matchText ?? ''} />
	<input type="hidden" name="targetCategory" value={quickCreateRuleTarget?.targetCategory ?? ''} />
	<input type="hidden" name="targetNature" value={quickCreateRuleTarget?.targetNature ?? ''} />
	{#each quickCreateRuleRemainingIds as remainingId (remainingId)}
		<input type="hidden" name="focusRemainingIds" value={remainingId} />
	{/each}
</form>

<!-- Modal : créer une règle -->
<Modal
	open={createRuleOpen}
	title={m.transactions_create_rule()}
	variant="compact"
	onClose={() => {
		createRuleOpen = false;
	}}
>
	<!-- Titre mobile visible : le header par défaut de Modal passe sr-only sous lg
	     (cf. variant="compact"). Marqué aria-hidden pour éviter un double-discours
	     avec ce header sr-only, qui porte déjà le nom accessible du dialogue. -->
	<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
		{m.transactions_create_rule()}
	</p>
	<form
		method="POST"
		action="?/createRule"
		class="grid gap-3"
		use:enhance={() => {
			createRuleSubmitting = true;
			return async ({ result, update }) => {
				if (result.type === 'success') {
					createRuleOpen = false;
					if (focusOpen && ruleTarget) {
						applyFocusOutcome('createRule', ruleTarget.id);
					}
				}
				await update({ reset: false });
				createRuleSubmitting = false;
			};
		}}
	>
		<label class="grid gap-1 text-sm font-medium text-zinc-600">
			{m.transactions_rule_name_label()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="name"
				type="text"
				required
				maxlength="80"
				value={ruleTarget?.label.slice(0, 40) ?? ''}
				placeholder={m.transactions_rule_name_placeholder()}
			/>
		</label>
		<label class="grid gap-1 text-sm font-medium text-zinc-600">
			{m.transactions_rule_match_label()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="matchText"
				type="text"
				required
				maxlength="80"
				value={ruleTarget?.matchText ?? ''}
				placeholder={m.transactions_rule_match_placeholder()}
			/>
		</label>
		<label class="grid gap-1 text-sm font-medium text-zinc-600">
			{m.rules_field_target_category()}
			<Combobox
				name="targetCategory"
				value={ruleTarget?.targetCategory ?? ''}
				options={data.categoryOptions.map((c) => ({ value: c, label: categoryDisplayName(c) }))}
				placeholder={m.transactions_rule_target_category_placeholder()}
				ariaLabel={m.rules_field_target_category()}
				triggerClass="!bg-zinc-50 lg:!bg-white"
				required
			/>
		</label>
		<label class="grid gap-1 text-sm font-medium text-zinc-600">
			{m.transactions_rule_nature_label()}
			<Select
				name="targetNature"
				value={ruleTarget?.targetNature ?? ''}
				ariaLabel={m.rules_field_target_nature()}
				options={[
					{ value: '', label: '—' },
					...data.natureOptions.map((n) => ({ value: n, label: formatNatureLabel(n) }))
				]}
				class="!bg-zinc-50 lg:!bg-white"
			/>
		</label>
		{#if form?.createRuleError}
			<AlertBanner variant="error">{form.createRuleError}</AlertBanner>
		{/if}
		<div class="flex gap-2 pt-1">
			<TapLink
				class="flex-1 justify-center lg:flex-none"
				onclick={() => {
					createRuleOpen = false;
				}}
			>
				{m.common_cancel()}
			</TapLink>
			<Button
				type="submit"
				variant="primary"
				class="flex-1 lg:flex-none"
				loading={createRuleSubmitting}
			>
				{m.transactions_create_rule_submit()}
			</Button>
		</div>
	</form>
</Modal>

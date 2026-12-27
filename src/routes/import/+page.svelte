<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatCents } from '$lib/domain/budget';
	import type { ActionData, PageData } from './$types';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import AccountRow from '$lib/components/import/AccountRow.svelte';
	import AccountPicker, {
		ruledOutBy,
		type AccountPickerOption
	} from '$lib/components/import/AccountPicker.svelte';
	import CreateAccountSheet from '$lib/components/import/CreateAccountSheet.svelte';
	import AccountStep from '$lib/components/import/AccountStep.svelte';
	import { requestAccountCreation } from '$lib/import/createAccountRequest';
	import ColumnPicker from '$lib/components/import/ColumnPicker.svelte';
	import { formatReadingDate } from '$lib/domain/dateFormat';
	import type { DateOrder } from '$lib/domain/dateReading';
	import type { KeptAnswers } from '$lib/domain/keptAnswers';
	import {
		writeAccountColumnAnswer,
		type AccountColumnAnswerFor
	} from '$lib/domain/accountColumnAnswer';
	import type { ResolvedDesignationFile } from '$lib/domain/columnDesignation';
	import FileDropZone from '$lib/components/ui/FileDropZone.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import { cardBase, tableHead } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';
	import { importProfileLabel } from '$lib/domain/importProfileLabel';
	import { getLocale } from '$lib/paraglide/runtime';
	import { fieldLabel, refusalLabel, scopeLabel } from '$lib/i18n/refusalLabel';
	import { goto } from '$app/navigation';
	import { applyAction, deserialize } from '$app/forms';
	import { enhance } from '$lib/forms/enhance';
	import type { SubmitFunction } from '$app/forms';
	import DuplicateStatementDialog from '$lib/components/import/DuplicateStatementDialog.svelte';
	import AccountColumnDialog from '$lib/components/import/AccountColumnDialog.svelte';
	import type {
		CollidingBatchView,
		CollisionFigures,
		CorrectionContext
	} from '$lib/domain/importCollision';
	import {
		clearPendingCollision,
		takePendingCollision,
		type PendingCollision
	} from '$lib/import/pendingCollision.svelte';
	import { setDesignationFields } from '$lib/import/designationFields';
	import type { ImportSummaryResult } from '$lib/domain/importSummary';
	import { groupInvalidRows } from '$lib/domain/groupInvalidRows';
	import {
		EMPTY_ASSIGNMENT,
		designationView,
		type DesignationFile,
		type RoleAssignment
	} from '$lib/domain/columnDesignation';
	import type { DesignationLayer } from '$lib/domain/designationLayer';
	import type { AmountSign } from '$lib/domain/amountSign';
	import type { MappingRole } from '$lib/domain/mappingRoles';
	import {
		clearPendingDesignation,
		setPendingDesignation,
		type PendingDesignation
	} from '$lib/import/pendingDesignation.svelte';
	import {
		takeCompletedImport,
		type CompletedImport,
		type ReplaceOutcome
	} from '$lib/import/completedImport.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { importWriteFailureLabel } from '$lib/i18n/importWriteLabel';
	import {
		accountAnswerFor,
		accountMemoryLabel,
		prefilledAccountId
	} from '$lib/import/accountHint';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	/**
	 * The refusal the banner shows, for BOTH mounts. A failed write arrives as a structured
	 * `writeFailure` rather than a sentence (D3): its partial case names the import to delete by the
	 * timestamp `/imports` shows, which is formatted here, in the reader's time zone, by the
	 * history's own function inside `importWriteFailureLabel`.
	 */
	const formError = $derived(
		form?.error ??
			(form && 'writeFailure' in form && form.writeFailure
				? importWriteFailureLabel(form.writeFailure)
				: undefined)
	);

	/**
	 * An import performed on `/import/columns`, whose action result cannot arrive here as `form`.
	 *
	 * Read in `onMount` rather than at initialisation for two reasons, both of which were live
	 * defects in the first draft. This module renders on the server, where module state is shared
	 * between requests, so reading it during SSR is a cross-request leak waiting for a writer. And
	 * a value present on the client but absent on the server is a hydration mismatch: the summary
	 * would be painted, then thrown away when hydration reconciled the two trees.
	 */
	let carriedImport = $state<CompletedImport | null>(null);
	onMount(() => {
		carriedImport = takeCompletedImport();
	});

	const importResult = $derived(form?.importResult ?? carriedImport?.importResult);

	/**
	 * The chosen statement, held ONCE for the two mounts of this form.
	 *
	 * This page renders its upload form twice, `hidden lg:block` and `lg:hidden`, and each mount
	 * carried its own `<input type="file">`. Both are named `csvFile` but they sit in two separate
	 * `<form>` elements, so only the submitted one is ever posted. Measured: choose a file at 1280,
	 * resize to 390 without reloading, and the now-visible input reads `files.length` 0 while the
	 * hidden one still holds the file. The label reverted to « Aucun fichier sélectionné », pressing
	 * Import issued NO request, and the user was shown Chromium's own `valueMissing` bubble, in
	 * English, on a French page.
	 *
	 * `FileDropZone` already exposes `files` as `$bindable`, and its own docstring records that this
	 * page renders a parallel pair. Binding both mounts to one value is the whole fix: the two inputs
	 * hold the same `FileList`, so whichever one is visible when the user submits carries the file.
	 *
	 * This is NOT the single-mount rewrite, which stays out of scope: `/import` is server rendered, so
	 * gating the chromes on a media query would give every desktop visitor a mobile flash on first
	 * paint. That is an architecture decision and it is filed rather than taken here.
	 */
	let csvFiles = $state<FileList | undefined>(undefined);

	/** The file picker's filter, an affordance only: the server checks extension AND content (#300). */
	const IMPORT_ACCEPT =
		'.csv,.xlsx,.ofx,.qfx,.qif,.xml,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

	/**
	 * And `required` came off both inputs, which is a separate decision from the binding above.
	 *
	 * A native `required` file input refuses in the BROWSER's language, not the page's, so a French
	 * screen answered « Please select a file. » Worse, it refuses before any request is sent, so the
	 * app never got to say anything of its own.
	 *
	 * ASVS 5.0 **V2.2.2** is the row, and it reads the right way round: input validation is enforced
	 * at a trusted service layer, while client-side validation "improves usability and should be
	 * encouraged" but is not the control. The control already exists and is unchanged: the action
	 * refuses an absent or empty upload with `import_error_no_file`, in the page's own locale, and
	 * `isSupportedImportFile` plus `IMPORT_MAX_BYTES` still answer **V5.2.2** and **V5.2.1** on the
	 * server. Nothing that decides anything moved; a monolingual affordance was replaced by the
	 * refusal the server was already able to give.
	 */
	/**
	 * The table's rows, folded onto the reason each was refused for.
	 *
	 * Derived for the TABLE only. `errorReport` below still walks `invalidRowDetails`, so the
	 * report a user copies into a support request keeps one line per rejected row: the grouping
	 * is a reading aid on the screen, never a reduction of what the run actually reported.
	 */
	const invalidRowGroups = $derived(groupInvalidRows(importResult?.invalidRowDetails ?? []));

	/**
	 * The refusals split by what they are ABOUT, because the screen says the two in different places.
	 *
	 * A complaint scoped to the header or to the file is not a row, so it has no line to print and
	 * nothing to preview: it used to sit in the rows table under a « Ligne » column reading
	 * « en-tête », three times over for one header. It is stated in words above the counters now,
	 * and the table is left to the rows it can actually describe.
	 */
	const fileLevelDetails = $derived(
		importResult?.invalidRowDetails?.filter((row) => row.scope.kind !== 'row') ?? []
	);
	const rowLevelGroups = $derived(
		groupInvalidRows(
			importResult?.invalidRowDetails?.filter((row) => row.scope.kind === 'row') ?? []
		)
	);

	/**
	 * How many rows the file has, as a sentence rather than as a tile.
	 *
	 * It left the grid deliberately. Beside four outcome figures it read as their total, and the
	 * four are not a partition of it: a file refused for its header has rows and classifies none of
	 * them, so no arrangement of tiles could be subtracted honestly. Out of the grid there is no sum
	 * to read off, which is cheaper than a screen that keeps inviting one and a test defending it.
	 */
	/**
	 * A file refused as a WHOLE, which is a different thing from a file with bad rows in it.
	 *
	 * `summaryCounts.spec.ts` proves what makes this one predicate enough: a file level refusal
	 * implies the parser classified no row, because it never examined one. So `fileLevelRefusals`
	 * alone separates « we read your rows and some were bad » from « we never got as far as your
	 * rows », and the four outcome counters are meaningful in the first case and vacuous in the
	 * second.
	 */
	const refusedWhole = $derived((importResult?.fileLevelRefusals ?? 0) > 0);

	const rowsReadLine = $derived.by(() => {
		const count = importResult?.totalRows ?? 0;
		// « lues » is the wrong verb for a refused file and it was the load-bearing half of the
		// contradiction: a panel saying « 8 lignes lues » above « Lignes invalides : 0 » tells the
		// reader their eight rows were read and found sound, next to a banner saying none was
		// usable. The rows are still COUNTED, because the file does have them and a user looking
		// for their eight rows must find them accounted for somewhere.
		if (refusedWhole) {
			return count === 1
				? m.import_summary_rows_not_examined_one({ count })
				: m.import_summary_rows_not_examined_many({ count });
		}
		return count === 1
			? m.import_summary_rows_read_line_one({ count })
			: m.import_summary_rows_read_line_many({ count });
	});

	/**
	 * « 2 transactions ont reçu une catégorie automatiquement », or nothing.
	 *
	 * Nothing is the ordinary case and it has to be: a line that always renders is furniture, and a
	 * reader stops seeing it on the import where it changes their budget. The count comes from the
	 * write rather than from a guess about the rules, so it says what happened rather than what
	 * could have.
	 */
	const autoCategorizedLine = $derived.by(() => {
		const count = importResult?.autoCategorizedRows ?? 0;
		if (count === 0) return null;
		return count === 1
			? m.import_summary_auto_categorized_one({ count })
			: m.import_summary_auto_categorized_many({ count });
	});

	/**
	 * « 3 rows were already saved as money in, so they were not imported again », or nothing (#1207
	 * C2c-S1). Rows the member answered whose mirror was already stored, from an import made before
	 * the sign question existed. Never inserted twice, and said, because a silent skip reads as a
	 * file that lost rows.
	 */
	/** #1509: lines kept for an account in another currency, one sentence per currency. */
	const otherCurrencyLines = $derived(
		(importResult?.otherCurrencyRows ?? []).map(({ currency, rows }) =>
			rows === 1
				? m.import_other_currency_one({ currency })
				: m.import_other_currency_many({ count: rows, currency })
		)
	);
	const mirrorLine = $derived.by(() => {
		const count = importResult?.mirrorRows ?? 0;
		// Only the success summary carries it; the refusal summary this page also draws has no rows.
		const storedAs =
			importResult && 'mirrorStoredAs' in importResult ? importResult.mirrorStoredAs : undefined;
		if (count === 0 || !storedAs) return null;
		if (storedAs === 'in')
			return count === 1
				? m.import_summary_mirror_in_one({ count })
				: m.import_summary_mirror_in_many({ count });
		return count === 1
			? m.import_summary_mirror_out_one({ count })
			: m.import_summary_mirror_out_many({ count });
	});

	/**
	 * Plate 7l's disclosure. Null unless `importResult.dateOrderDisclosure` is set, which
	 * `CsvImportSummary.dateOrderDisclosure`'s docstring restricts to a CHOSEN reading — never a
	 * proven or defaulted one, so this line is never shown for the ordinary import.
	 *
	 * DRAWN TWICE, exactly where `rememberedMapping` already is: this page renders the summary once
	 * per chrome, and a notice added to one and not the other is invisible to any test that does not
	 * choose between them (`cap-reached.svelte.spec.ts`'s own docstring names this).
	 */
	/**
	 * #1294: the kept sign answer decided every row of THIS import, said beside the line that names
	 * where the rows went, its peer, in that line's own size in each chrome. Drawn only from
	 * `keptAmountSign`, which the server sets only when the parse applied the kept answer. The link
	 * reopens the correspondance through the correction route the recap uses, where the member can
	 * answer again and replace this import.
	 */
	const keptSignLine = $derived.by(() => {
		const kept = importResult?.keptAmountSign;
		if (!kept) return null;
		return {
			text:
				kept.sign === 'out' ? m.import_summary_kept_sign_out() : m.import_summary_kept_sign_in(),
			// #1305: `step=sign` lands the member on the question itself (GOV.UK Check answers).
			href: `/import?correct=${encodeURIComponent(kept.mappingId)}&batch=${encodeURIComponent(importResult!.batchId)}&step=sign`
		};
	});

	const dateOrderDisclosureLine = $derived.by(() => {
		const disclosure = importResult?.dateOrderDisclosure;
		if (!disclosure) return null;
		// #619. The answer the file overruled takes THIS slot and REPLACES the answered line: one
		// fact on the wire, one line on the screen, so the two can never both be drawn. It names
		// the reading applied (the in-sentence form, as the Date row's name does, #728) and the
		// cell that proves it, so the user can check the claim in their own file.
		if (disclosure.kind === 'overruled')
			return m.import_summary_date_reading_overruled({
				order:
					disclosure.order === 'month-first'
						? m.import_datesheet_reading_in_sentence_month_first()
						: m.import_datesheet_reading_in_sentence_day_first(),
				sample: disclosure.proof
			});
		return disclosure.order === 'day-first'
			? m.import_summary_date_reading_day_first({ header: disclosure.header })
			: m.import_summary_date_reading_month_first({ header: disclosure.header });
	});

	/**
	 * What became of the batch a correction was replacing, and the reasons the rows went.
	 *
	 * `WITHHELD_REASON_LIMIT` caps the list because groups are already folded per reason and the
	 * remainder is one line away in the table below. Uncapped, a file refused for twenty distinct
	 * reasons would draw a twenty line notice on a 390 px screen, which is the defect
	 * `groupInvalidRows` was built to remove, reintroduced one panel up.
	 */
	const replaced: ReplaceOutcome = $derived(carriedImport?.replaced ?? { kind: 'none' });
	const WITHHELD_REASON_LIMIT = 3;
	const withheldReasons = $derived(invalidRowGroups.slice(0, WITHHELD_REASON_LIMIT));
	const withheldReasonsHidden = $derived(
		Math.max(0, invalidRowGroups.length - WITHHELD_REASON_LIMIT)
	);
	/**
	 * One formatter for every surface that names an import, so the control, the retraction and the
	 * confirmation cannot describe the same import three ways.
	 *
	 * The user has to match the name on the control they ticked against the name in whatever the run
	 * reports afterwards. Two formats would make that a puzzle on the one screen whose job is to say
	 * which import was destroyed.
	 */
	function namedImport(iso: string): string {
		return new Intl.DateTimeFormat(getLocale(), {
			dateStyle: 'long',
			timeStyle: 'short'
		}).format(new Date(iso));
	}

	const replacedOn = $derived(replaced.kind === 'none' ? '' : namedImport(replaced.replacedAt));

	/**
	 * The period the withheld import covers, for the retraction that names a wrong file.
	 *
	 * Read from the REPLACED batch rather than from the run: the summary below already prints the
	 * period of the file just imported, so repeating it here would restate what is on screen while
	 * leaving out the one period the user cannot see.
	 *
	 * The two bounds are interpolated SEPARATELY rather than through `import_collision_period`, which
	 * renders « Du 1 juillet au 24 juillet » with a capital: that message is written to stand alone on
	 * its own line in the collision dialog's cards, and dropped mid-sentence it produced « il couvre
	 * Du 1 juillet ». Seen on the journey. One phrase cannot be both a line and a clause.
	 */
	const replacedPeriodBounds = $derived(
		replaced.kind === 'withheldOtherPeriod' && replaced.replacedPeriod.from
			? {
					from: shortDate(replaced.replacedPeriod.from),
					to: shortDate(replaced.replacedPeriod.to ?? replaced.replacedPeriod.from)
				}
			: { from: '', to: '' }
	);

	function shortDate(iso: string): string {
		return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'long' }).format(new Date(iso));
	}

	const errorReport = $derived(
		importResult?.invalidRowDetails
			?.map((row) =>
				[
					`${m.import_invalid_table_line()} ${scopeLabel(row.scope)}`,
					`${m.import_invalid_table_reason()}=${refusalLabel(row.fact)}`,
					// Omitted rather than interpolated when absent: `${undefined}` would write the
					// literal string into text the user copies into a support request.
					...(row.field ? [`${m.import_invalid_table_field()}=${row.field}`] : []),
					`${m.import_invalid_table_preview()}=${row.preview}`
				].join('; ')
			)
			.join('\n') ?? ''
	);

	// Read through an `in` check rather than directly: `fail()` returns a UNION of payload shapes
	// and only one branch carries this key. Widening every branch to carry it as `undefined` was
	// tried first and cost 28 unrelated type errors, because it also widened `importResult` and
	// destroyed the narrowing the rest of this file depends on.
	const designation = $derived(
		form && 'designation' in form
			? // The payload is a `DesignationFile` PLUS what the server worked out about the account.
				// Named here rather than cast at the use site, so the one place that knows the shape of
				// this transport is the one place that describes it.
				(form.designation as
					(DesignationFile & { account?: PendingDesignation['account'] }) | undefined)
			: undefined
	);

	/**
	 * The exact `File` the last submit carried, so the offer can tell whether it still describes the
	 * file in hand.
	 *
	 * ## The defect this closes, walked in a browser on 2026-08-17
	 *
	 * A refusal offers the designation screen and describes the refused file: its name, its headers,
	 * its sample values. The file picker stays live underneath. Choose a DIFFERENT statement and press
	 * on, and the screen opened on the OLD file's columns while carrying the NEW file's bytes —
	 * measured: it said « opaque-02.csv · 3 colonnes » and listed `zone_2a/b/c` with their values,
	 * and the server then refused naming « beta » et « gamma », which are the other file's headers.
	 *
	 * The user designates against one statement and the indices are resolved against another. Where
	 * the two files order their columns differently, that imports amounts as labels with nothing
	 * saying so. It was only survivable in the measured case because the split-amount guard happened
	 * to catch the shape.
	 *
	 * ## Identity, not the name
	 *
	 * Compared by object identity rather than by `File.name`, which two different statements can
	 * share — a bank that exports `releve.csv` every month is the ordinary case, not the exotic one.
	 * Picking a file always produces a fresh `File`, so identity answers exactly the question being
	 * asked: is this the same choice the server described?
	 */
	let submittedFile = $state<File | undefined>(undefined);

	/**
	 * #395: the upload is OUT, from the submission to the answer. One flag for the two mounts.
	 *
	 * Measured before this existed: the form was a bare `use:enhance` and the submit received
	 * neither `loading` nor `busyLabel`, so a press showed nothing at either width, and pressing
	 * again while the statement parsed posted it again (three presses, three requests). Planche 5f's
	 * answer is `Button`'s occupancy contract, which this flag drives on both mounts.
	 *
	 * TWO GUARDS, AND EACH INSPECTS SOMETHING THE OTHER CANNOT. The busy `Button` swallows presses
	 * on ITSELF. `submitUpload` refuses a submission of EITHER `<form>` while one is out, which the
	 * button cannot see: the other mount is a second form element with its own submit, and a form
	 * can be submitted without its button. Both are client side and neither is the control: see the
	 * PR for what the server makes of a second POST that gets through (ASVS v5.0.0-2.3.1).
	 *
	 * THE PAGE'S OWN QUESTIONS ARE ASKED HERE, BEFORE THE FLAG, and no longer in `onsubmit`.
	 * `enhance` never reads `defaultPrevented` (read in its source, `handle_submit`), so a guard that
	 * only prevented the default was answered locally AND posted, and with the flag wired that post
	 * would have painted « Import en cours… » over a press the page had just answered with
	 * « choose an account ». `cancel()` is the only refusal `enhance` honours.
	 *
	 * Released in a `finally`, so an answer that throws while being applied cannot leave the page
	 * unable to import again.
	 */
	let uploading = $state(false);
	const submitUpload: SubmitFunction = ({ cancel }) => {
		if (
			uploading ||
			accountAnswerMissing() ||
			accountColumnAnswerMissing() ||
			readingAnswerMissing()
		) {
			cancel();
			return;
		}
		submittedFile = csvFiles?.[0];
		uploading = true;
		return async ({ update, result }) => {
			try {
				// `update()` resets the submitted form on success, which empties its file input and fires
				// no `change`: without this the bound list kept naming a file no input held (#1294 walk).
				if (result.type === 'success') csvFiles = new DataTransfer().files;
				await update();
			} finally {
				uploading = false;
			}
		};
	};
	const offersDesignation = $derived(
		designation !== undefined && csvFiles?.[0] !== undefined && csvFiles[0] === submittedFile
	);

	/**
	 * THE ACCOUNT QUESTION, asked here because this is where the refusal is.
	 *
	 * A recognised file whose bank the user holds two accounts for cannot say which one it belongs
	 * to. The server refuses and hands back the same offer the designation screen's account row is
	 * given; this renders it, and the answer rides the ordinary submit as `accountId`.
	 *
	 * Read through an `in` check for the reason `designation` above is: `fail()` returns a union of
	 * payload shapes and only one branch carries this key.
	 */
	const accountOffer = $derived(
		form && 'account' in form
			? (form.account as PendingDesignation['account'] | undefined)
			: undefined
	);

	/**
	 * Guarded on file identity exactly as the designation offer is, and for the same defect.
	 *
	 * The file picker stays live under the refusal. Choose a DIFFERENT statement and the options
	 * still on screen were computed for the old one: answering with one of them would post an
	 * account chosen for a file that is no longer in hand. Identity rather than `File.name`, since a
	 * bank that exports `releve.csv` every month is the ordinary case.
	 */
	const offersAccountChoice = $derived(
		accountOffer !== undefined && csvFiles?.[0] !== undefined && csvFiles[0] === submittedFile
	);

	let chosenAccountId = $state<string | null>(null);
	/**
	 * THE ANSWER DIES WITH THE FILE IT WAS GIVEN FOR.
	 *
	 * `offersAccountChoice` guards the OFFER on file identity and says nothing about the answer, and
	 * the two are not the same thing. Without this, choosing an account for one statement and then
	 * picking a second ambiguous statement re-renders the question already answered, in the `ok`
	 * state, with no error: the user presses Import and the second statement is filed into the first
	 * one's account. That is « Ambiguity pre-fills NOTHING » (`sourceSignature.ts`) enforced on the
	 * server and lost on the way to the screen.
	 *
	 * Keyed on the `File` object rather than its name, for the reason `submittedFile` is: a bank
	 * exporting `releve.csv` every month is the ordinary case, and two files sharing a name is
	 * exactly when carrying an answer across them matters most.
	 */
	let answeredFor = $state<File | undefined>(undefined);
	$effect(() => {
		const inHand = csvFiles?.[0];
		if (answeredFor !== undefined && inHand !== answeredFor) {
			chosenAccountId = null;
			accountPanelOpen = false;
			accountStepOpen = false;
			createdAccounts = [];
			answeredFor = undefined;
		}
	});
	/**
	 * ONE state for two mounts, which is the defect this host manufactures rather than the
	 * component's.
	 *
	 * This page renders its form TWICE, `hidden lg:block` and `lg:hidden`, and a stateful control
	 * declared inside the markup would exist twice with neither copy able to see the other: a user
	 * choosing at 390 and rotating to 1280 would find the question unanswered. It is the same fix
	 * `csvFiles` already carries one binding for. What may NOT be shared is the panel's id, because
	 * two elements answering to one `aria-controls` is a duplicate id in the document, so each mount
	 * is given its own.
	 */
	let accountPanelOpen = $state(false);
	/**
	 * Where the focus lands when the panel opens: the list, except on the return from a cancelled
	 * creation, which puts the user back on the footer action they left. The designation screen's
	 * rule, for the same reason (`AccountPicker`'s `initialFocus`).
	 */
	let accountPanelFocus = $state<'list' | 'footer'>('list');

	/**
	 * #741: THE REFUSAL'S WAY FORWARD. The currency refusal asks for « un compte en EUR », and a user
	 * holding none had no control on this screen that could follow it. The panel's « Nouveau compte »
	 * is offered in THAT state only: the plain account question already lists every destination the
	 * user holds, and the canvas (a private Claude Design canvas) draws the footer on the refusal
	 * alone. `declaredCurrency` is set by the server's `currency` rung and by nothing else, so it is
	 * the state rather than a second spelling of it.
	 */
	const declaredCurrency = $derived(accountOffer?.declaredCurrency ?? null);
	/**
	 * « Nouveau compte » in two states: the currency refusal (#741), and #599's question, where the
	 * file names an account the user may not hold yet (M2, contradiction pass; the server says so
	 * with `allowCreate`). The created account holds the file's fragment, so the next statement of
	 * it is recognised by the file itself.
	 */
	const offersCreate = $derived(declaredCurrency !== null || accountOffer?.allowCreate === true);
	/** The new account's currency: the refusal's, else the file's own on #599's question (#1560). */
	const createCurrency = $derived(declaredCurrency ?? accountOffer?.fileCurrency ?? null);

	/**
	 * Accounts created here, appended after the server's options, exactly as the designation screen
	 * holds its own: the server's list is what it answered, and this page cannot re-derive it without
	 * another request. Deduplicated by id, so a later reply that already lists the account does not
	 * show it twice.
	 */
	let createdAccounts = $state<AccountPickerOption[]>([]);
	const shownAccountOptions = $derived<readonly AccountPickerOption[]>([
		...(accountOffer?.options ?? []),
		...createdAccounts.filter(
			(created) => !accountOffer?.options.some((option) => option.id === created.id)
		)
	]);
	const chosenAccount = $derived(
		shownAccountOptions.find((option) => option.id === chosenAccountId)
	);
	/**
	 * #1376 (contradiction pass F1, F2): an account the currency refusal rules out does not answer
	 * the question. The press asks the step again rather than posting it back into the same refusal,
	 * and the row keeps the refusal's sentence while it holds one.
	 */
	const accountAnswered = $derived(
		chosenAccount !== undefined && !ruledOutBy(declaredCurrency, chosenAccount)
	);

	let createOpen = $state(false);
	/** 5f's contract, owned by the page because the page owns the request. See `CreateAccountSheet`. */
	let createPhase = $state<'idle' | 'busy' | 'error'>('idle');
	let createError = $state<string | null>(null);
	let createErrorField = $state<string | null>(null);

	function openCreateSheet() {
		createFromStep = showAccountStep;
		accountStepOpen = false;
		accountPanelOpen = false;
		accountPanelFocus = 'list';
		createPhase = 'idle';
		createError = null;
		createErrorField = null;
		createOpen = true;
	}

	/** Cancelling reopens the panel on the action it was opened from, as on the designation screen. */
	function cancelCreate() {
		createOpen = false;
		accountPanelFocus = 'footer';
		if (createFromStep) accountStepOpen = true;
		else accountPanelOpen = true;
	}

	/**
	 * « Créer et sélectionner »: the account is created IN THE DECLARED CURRENCY, chosen, and the
	 * focus returns to the row, which now names it.
	 *
	 * The same endpoint the designation screen posts to, with the same file, so the server reads the
	 * identifier fragment itself. `currency` is the refusal's own, handed back: the endpoint resolves
	 * it against its closed allow list and refuses anything else.
	 */
	async function submitCreate(name: string) {
		const file = submittedFile;
		if (!file) return;
		createPhase = 'busy';
		createError = null;
		createErrorField = null;
		// On #599's question, the file's one declared currency (#1560); none declared, the account is
		// created in the application default, exactly as the designation screen creates one.
		const answer = await requestAccountCreation({
			name,
			file,
			currency: createCurrency ?? undefined,
			// This door always parses with a header row (#1211).
			hasHeaderRow: true
		});
		if (!answer.ok) {
			createPhase = 'error';
			createError = answer.error;
			createErrorField = answer.field ?? null;
			return;
		}
		const created = answer.account;
		createdAccounts = [...createdAccounts, created];
		createPhase = 'idle';
		createOpen = false;
		chooseAccount(created.id);
		// From the step, the creation answers the question and the press carries on (#1369).
		if (createFromStep) return submitVisibleForm();
		// After the sheet has gone: brique 15 restores the focus it found on opening, which was the
		// footer action, now removed with the panel. The row is where the user continues.
		await tick();
		focusVisibleAccountRow();
	}

	/**
	 * #599: WHAT THE MEMORY ANSWERED, when it is the memory that answered.
	 *
	 * The server returns the question with `resolution.kind === 'remembered'` when the user answered
	 * this statement's account number before; the row then arrives CHOSEN, with the hint saying so,
	 * and the user still presses « Importer » (the memory pre-fills, it never decides). Through
	 * `accountAnswerFor`, the one mapping from a resolution to a row sentence, which also refuses to
	 * pre-fill an account the options do not hold.
	 */
	const rememberedAnswer = $derived.by(() => {
		// #1370, #1208: every prefill is drawn exactly as a remembered one.
		if (!accountOffer || prefilledAccountId(accountOffer.resolution) === null) return null;
		// THE PLAIN ASK ONLY (M1, contradiction pass). The currency refusal hands back the same
		// remembered resolution, because the server rebuilds the offer; pre-filling it there would
		// post the refused account again on the next press, under a banner hidden by the rule below.
		if (declaredCurrency !== null) return null;
		const answer = accountAnswerFor(
			accountOffer.resolution,
			accountOffer.options,
			accountMemoryLabel(accountOffer.memory, getLocale())
		);
		return answer.accountId === null ? null : { accountId: answer.accountId, hint: answer.hint };
	});

	/**
	 * Whether the row holds, right now, the account the memory answered. One condition for the two
	 * things it decides: the « Mémorisé » hint shows, and the « Choisissez le compte » banner above
	 * it does not (controller ruling, the currency refusal's precedent): the hint explains the
	 * pre-fill, and a red sentence asking to choose above an answered row is false. Changed to
	 * another account or cleared, the banner is back.
	 */
	const memoryAnswersRow = $derived(
		rememberedAnswer !== null && chosenAccountId === rememberedAnswer.accountId
	);

	/**
	 * #1369: THE ACCOUNT ASK IS A STEP OF ITS OWN, as on the designation screen (#1290, ADR #1206):
	 * the full-screen `AccountStep` rather than a row under a red banner. A remembered answer
	 * arrives chosen on the row instead: it is answered, so nothing blocks (#1376 ruling).
	 *
	 * #1376: the currency refusal asks the same way (it never carries a remembered answer, see
	 * `rememberedAnswer`), with its sentence as the step's reason and the list muting the accounts
	 * the declared currency rules out.
	 *
	 * Opened once per submitted file by the reply, and again by an unanswered press; one tap on an
	 * account carries the press on. The plain ask's reason is `accountAnswerFor`'s, read from the
	 * resolution, so a generic file is never told about « this bank ».
	 */
	const accountAsk = $derived(offersAccountChoice && rememberedAnswer === null);
	const accountStepReason = $derived(
		declaredCurrency !== null
			? formError
			: accountOffer
				? accountAnswerFor(accountOffer.resolution, shownAccountOptions, null).hint
				: undefined
	);
	let accountStepOpen = $state(false);
	// The press reopens it even over a remembered answer the reply withdrew (`accountAnswerMissing`).
	const showAccountStep = $derived(accountStepOpen && offersAccountChoice);
	let createFromStep = false;
	// Per reply AND per file: a second reply asking again for the same file (a declined duplicate)
	// opens the step again, as does the same reply describing a newly submitted file.
	let stepAskedFor: { reply: unknown; file: File | undefined } | undefined;
	$effect(() => {
		if (accountAsk && (stepAskedFor?.reply !== form || stepAskedFor?.file !== submittedFile)) {
			stepAskedFor = { reply: form, file: submittedFile };
			untrack(() => {
				// Not `chosenAccount`: on a currency refusal the account in hand is the refused one, which
				// the reply effect below clears only after this one runs.
				if (!accountAnswered) accountStepOpen = true;
			});
		}
	});

	/** The form on screen (this page renders two), posted as if its primary were pressed. */
	async function submitVisibleForm() {
		await tick();
		const visible = [
			...document.querySelectorAll<HTMLElement>('[data-testid="import-account-question"]')
		].find((element) => element.offsetParent !== null);
		visible?.closest('form')?.requestSubmit();
	}

	async function chooseFromStep(accountId: string) {
		// The step mutes what the refusal rules out; a tap on it posts nothing (F1).
		const option = shownAccountOptions.find((candidate) => candidate.id === accountId);
		if (option && ruledOutBy(declaredCurrency, option)) return;
		chooseAccount(accountId);
		accountStepOpen = false;
		await submitVisibleForm();
	}

	const accountRowState = $derived<'ok' | 'todo'>(chosenAccount ? 'ok' : 'todo');
	/**
	 * The row's hint. No `error` state since #1376: an unanswered press opens the step instead
	 * (`accountAnswerMissing`), so the row never has to say what is missing.
	 */
	const accountRowHint = $derived(
		// #599: « Mémorisé, 3 imports depuis le 15 août », ONLY while the row holds the account the
		// memory answered. A choice the user changed is theirs, and a provenance line describing an
		// answer that no longer stands would be false.
		memoryAnswersRow
			? rememberedAnswer!.hint
			: // #1369: with no banner above it, the row carries why it is asked.
				accountAsk && !accountAnswered
				? accountStepReason
				: undefined
	);

	/**
	 * Opening the panel brings the ROW to the top of the viewport first.
	 *
	 * MEASURED at 390 before this existed, on a user holding four accounts of one source: the panel
	 * is `absolute top-full`, so it does not extend the page's scroll height, and it opened straight
	 * under the fixed bottom navigation with its last two options behind it and unreachable by
	 * touch. The component is correct and its host is the thing that is different: the designation
	 * screen is a focused full-screen task with no bottom bar, and this page has one.
	 *
	 * Scrolling the row up rather than teaching the panel to flip: the flip needs brique 10's own
	 * measurements and a second placement to keep in step, and this host's problem is that the row
	 * sits low on the page rather than that the panel opens downwards.
	 */
	function toggleAccountPanel() {
		// The list, always, when the ROW opened the panel: `footer` belongs to the return from a
		// cancelled creation only.
		accountPanelFocus = 'list';
		accountPanelOpen = !accountPanelOpen;
		if (!accountPanelOpen) return;
		// The VISIBLE mount, found by `offsetParent`: this page renders both, and the hidden one is
		// `display: none`, whose `scrollIntoView` is a silent no-op that would leave the panel exactly
		// where the measurement above found it.
		const visible = [
			...document.querySelectorAll<HTMLElement>('[data-testid="import-account-question"]')
		].find((element) => element.offsetParent !== null);
		visible?.scrollIntoView({ block: 'start', behavior: 'auto' });
	}

	function chooseAccount(accountId: string) {
		chosenAccountId = accountId;
		answeredFor = csvFiles?.[0];
		closeAccountPanel();
	}

	/**
	 * Closing the panel RETURNS THE FOCUS to the row that opened it.
	 *
	 * The sibling host records this as measured: focus enters the panel on the listbox, Escape
	 * removes the listbox, and without this the focus lands on `<body>`, which puts a keyboard user
	 * back at the top of the document. `ColumnDesignationScreen.svelte` calls it `closeAccountPanel`
	 * and does the same thing. Since #741 this page also carries the create sheet's choreography
	 * (`openCreateSheet`, `cancelCreate`, `submitCreate`), the second copy `AccountPicker`'s
	 * `allowCreate` docstring warned about: the request is shared (`requestAccountCreation`), the
	 * focus choreography is not yet a brique of its own.
	 */
	function closeAccountPanel() {
		accountPanelOpen = false;
		focusVisibleAccountRow();
	}

	function focusVisibleAccountRow() {
		const visible = [
			...document.querySelectorAll<HTMLElement>('[data-testid="import-account-question"]')
		].find((element) => element.offsetParent !== null);
		visible?.querySelector('button')?.focus();
	}

	/**
	 * The primary pressed with the question unanswered ASKS it as the step rather than posting.
	 *
	 * The same ruling the designation screen records: a disabled control explains nothing and cannot
	 * be asked why, so the primary stays live. Posting instead would spend a round trip to be told
	 * again what this page already knows.
	 */
	function accountAnswerMissing() {
		// `chosenAccount` and not `chosenAccountId`: the ROW derives its state from the resolved
		// option, so guarding on the raw id would let the two disagree when the id no longer names
		// an offered account, and the primary would post an answer the screen shows as unanswered.
		if (!offersAccountChoice || accountAnswered) return false;
		accountStepOpen = true;
		return true;
	}

	/**
	 * THE READING QUESTION, plate 7l. A recognised bank whose date column leaves the reading
	 * genuinely open: the server refused rather than guess, and this row answers it where the
	 * refusal is, exactly as the account question does. `reading` and not `designation`: the
	 * columns are known, recognition covers mapping, and this offer is only ever about the one
	 * column the profile already declared.
	 *
	 * Read through the same `in` check as `designation`/`account` above, for the same reason.
	 */
	const readingOffer = $derived(
		form && 'reading' in form
			? (form.reading as
					| {
							name: string;
							headers: string[];
							samples: string[][];
							firstRow?: string[];
							dateReadings: { dayFirst: (string | null)[]; monthFirst: (string | null)[] }[];
							detectedHeaderRow: boolean;
							rowCount: number;
							dateColumn: number;
					  }
					| undefined)
			: undefined
	);

	/** Guarded on file identity, exactly as the designation and account offers are, and for the same defect. */
	const offersReading = $derived(
		readingOffer !== undefined && csvFiles?.[0] !== undefined && csvFiles[0] === submittedFile
	);

	/**
	 * The column ColumnPicker treats as "designated". Only `date` is ever read at `step: 'reading'`
	 * (see the component's own `effectiveStep`), so the other three roles are null rather than a
	 * second, unused assignment shape.
	 */
	const readingAssignment = $derived({
		date: readingOffer?.dateColumn ?? null,
		label: null,
		amount: null,
		category: null,
		currency: null
	});

	/** `ColumnPicker`'s `file` prop, resolved from the wire payload exactly as the designation screen resolves its own. */
	const readingFile = $derived<ResolvedDesignationFile | undefined>(
		readingOffer && {
			name: readingOffer.name,
			headers: readingOffer.headers,
			samples: readingOffer.samples,
			firstRow: readingOffer.firstRow,
			dateReadings: readingOffer.dateReadings,
			rowCount: readingOffer.rowCount,
			hasHeaderRow: true
		}
	);

	/**
	 * THE ANSWER DIES WITH THE FILE IT WAS GIVEN FOR, same rule and same defect as the account
	 * question's `answeredFor`.
	 */
	let chosenDateOrder = $state<DateOrder | null>(null);
	let dateOrderAnsweredFor = $state<File | undefined>(undefined);
	$effect(() => {
		const inHand = csvFiles?.[0];
		if (dateOrderAnsweredFor !== undefined && inHand !== dateOrderAnsweredFor) {
			chosenDateOrder = null;
			readingPanelOpen = false;
			dateOrderAnsweredFor = undefined;
		}
	});

	/** One state for two mounts, exactly as `accountPanelOpen` is one state for two `AccountPicker`s. */
	let readingPanelOpen = $state(false);

	/**
	 * #1206 / #1205: NO default leaves this page. The server cannot tell a posted default from a
	 * member's choice, so posting day-first stored a month-first file day-first on one press of
	 * Import. The press asks instead, as #485's account column does.
	 */
	function readingAnswerMissing(): boolean {
		if (!offersReading || chosenDateOrder) return false;
		readingPanelOpen = true;
		return true;
	}

	function readingKey(order: DateOrder): 'dayFirst' | 'monthFirst' {
		return order === 'month-first' ? 'monthFirst' : 'dayFirst';
	}

	/**
	 * The row's own line 2: the file's first data row as written while unanswered, the title above
	 * it being the question; once answered, that row read under the answer (#1206: no conversion is
	 * shown under an order nobody chose).
	 */
	const readingRowLine = $derived.by(() => {
		const column = readingOffer?.dateColumn;
		if (column === undefined) return '';
		const raw = readingOffer?.firstRow?.[column] ?? '';
		if (!chosenDateOrder) return raw;
		const iso = readingOffer?.dateReadings[column]?.[readingKey(chosenDateOrder)]?.[0] ?? null;
		return iso ? formatReadingDate(iso, getLocale()) : raw;
	});

	/** The two cards' evidence, `ColumnPicker`'s own `dateReading` prop shape. */
	const readingCardPairs = $derived.by(() => {
		const column = readingOffer?.dateColumn;
		if (column === undefined) return undefined;
		const readings = readingOffer?.dateReadings[column];
		if (!readings) return undefined;
		const prettyFor = (order: DateOrder) =>
			readings[readingKey(order)]
				.slice(1)
				.map((iso) => (iso ? formatReadingDate(iso, getLocale()) : ''));
		return {
			dayFirstPretty: prettyFor('day-first'),
			monthFirstPretty: prettyFor('month-first'),
			retained: chosenDateOrder
		};
	});

	/**
	 * #485's one offer: does this file cover more than one account? Same guard-on-file-identity
	 * shape as `readingOffer`/`accountOffer`, for the same reason: the options on screen were
	 * computed for the file that raised them, and a second file in the picker must not inherit them.
	 */
	const accountColumnOffer = $derived(
		form && 'accountColumn' in form
			? (form.accountColumn as { column: number; header: string; samples: string[] } | undefined)
			: undefined
	);

	const offersAccountColumn = $derived(
		accountColumnOffer !== undefined && csvFiles?.[0] !== undefined && csvFiles[0] === submittedFile
	);

	/**
	 * #1273: where the refusal sits. A refusal of the file alone goes above the picker, read before
	 * the next choice; one that asks something (account, reading, columns, account column) stays
	 * directly above its question, below the picker, so nothing stands between the sentence and its
	 * answer. Read off the server's REPLY, not off the offers' « still the same file » gate: choosing
	 * another file retires the question but must not move the sentence under the pointer.
	 */
	const showRefusal = $derived(Boolean(formError) && !memoryAnswersRow && !accountAsk);
	const refusalAsks = $derived(
		accountOffer !== undefined ||
			readingOffer !== undefined ||
			designation !== undefined ||
			accountColumnOffer !== undefined
	);

	/**
	 * EVERY ANSWER THE SERVER KEPT FOR THE FILE IN HAND, posted back with the next request (which
	 * ones, and on what test, is `answerBinding.ts`'s `keptAnswers`).
	 *
	 * The loop this ends, measured on 1.1.1: a file whose dates read both ways, from a user holding
	 * two accounts of its bank, alternated between the date question and the account question for
	 * as long as the user kept pressing, because each hidden answer existed only while its own
	 * question was on screen. Answer the date, the account question came back without the date
	 * answer, and so on.
	 *
	 * The server echoes what it kept (`answers`) with every question it asks, keyed by the file's
	 * digest, and a question it has an answer for is not raised again (`offerPrecedence.ts` says
	 * where that is decided). So an answer reaches the request from exactly ONE place: from this
	 * echo once kept, from its own
	 * question's control while that question is on screen. Never both, which is what keeps each
	 * field single in the form.
	 *
	 * Guarded on file identity like every offer on this page: a different file in the picker posts
	 * nothing kept, and the server drops any answer whose key is not the file's own, so a stale
	 * answer is refused twice over rather than once.
	 */
	const keptAnswers = $derived(
		form && 'answers' in form && csvFiles?.[0] !== undefined && csvFiles[0] === submittedFile
			? (form.answers as KeptAnswers | undefined)
			: undefined
	);
	/**
	 * The echo whose ACCOUNT the user declined at the duplicate-statement dialog (`cancelCollision`).
	 * Compared by identity: the next reply is a new object, so the withdrawal lasts exactly until the
	 * server answers again. `$state.raw` so the stored reference IS the reply's, not a proxy of it.
	 */
	let declinedAnswers = $state.raw<KeptAnswers | undefined>(undefined);
	const keptAccountId = $derived(
		keptAnswers && keptAnswers !== declinedAnswers ? keptAnswers.accountId : null
	);

	/**
	 * AN ACCOUNT THE SERVER DID NOT KEEP IS NOT SHOWN AS CHOSEN.
	 *
	 * The server keeps an answered account in `answers` only when it accepted it. When a reply puts
	 * the account question back on screen WITHOUT the account the user just chose, that account was
	 * refused for this file (#600: the file declares a currency the account does not hold), and the
	 * row must reopen unanswered. MEASURED by a browser walk before this: the row came back reading
	 * « Compte, Checking USD », so pressing Import again posted the refused account and met the same
	 * refusal.
	 *
	 * Read on each new REPLY only (`untrack` for the rest), so a choice the user makes after the reply
	 * is never undone by it.
	 */
	$effect(() => {
		const reply = keptAnswers;
		untrack(() => {
			if (
				reply &&
				accountOffer &&
				chosenAccountId !== null &&
				reply.accountId !== chosenAccountId
			) {
				chosenAccountId = null;
			}
		});
	});

	/**
	 * The pre-fill, applied ONCE per offer, and only onto an unanswered row: an answer the user gave
	 * is never replaced by the application's, which is the rule `chosenId` records on the
	 * designation screen. Bound to the file in hand like any answer, so choosing another statement
	 * clears it (`answeredFor` above).
	 *
	 * DECLARED AFTER THE REPLY EFFECT ABOVE, and the order is the fix. Effects run in declaration
	 * order within one flush, and a reply carrying the remembered question also carries `answers`
	 * with no account: declared first, this set the row and the reply effect then cleared it, so the
	 * row arrived unanswered. FOUND BY THE BROWSER WALK; the component spec now sends `answers` as
	 * the route does, and reddens with the two effects swapped.
	 */
	let prefilledFrom: object | undefined;
	$effect(() => {
		const offer = accountOffer;
		const remembered = rememberedAnswer;
		if (!offer || offer === prefilledFrom || !offersAccountChoice) return;
		prefilledFrom = offer;
		if (remembered && untrack(() => chosenAccountId) === null) {
			chosenAccountId = remembered.accountId;
			answeredFor = csvFiles?.[0];
		}
	});

	/**
	 * THE STATE DIES WITH THE FILE IT WAS GIVEN FOR, same rule as `answeredFor` and
	 * `dateOrderAnsweredFor` above, and the same defect if it did not: a second, unrelated
	 * ambiguous file would silently inherit "not an account" from the first one's answer.
	 *
	 * FOUND BY THIS PR'S OWN CONTRADICTION PASS: a DISMISSAL is state too, and the first version
	 * here only stamped `accountColumnStateFor` inside `chooseAccountColumn`, never inside
	 * `closeAccountColumnDialog`. A user who dismissed file A's dialog without answering, then
	 * picked an unrelated file B that raised its OWN ambiguous offer, found `accountColumnDismissed`
	 * still `true` from file A: the reset effect's guard (`accountColumnStateFor !== undefined`)
	 * never became true, because nothing had ever set it away from `undefined`. File B's dialog
	 * silently failed to auto-open; only pressing submit a second time recovered it, via
	 * `accountColumnAnswerMissing`'s own reset. Not a money-correctness bug — `csv.ts`'s gate still
	 * refuses regardless of whether the dialog opens — but a dismissal must reset exactly like an
	 * answer does, so `accountColumnStateFor` is now stamped by BOTH.
	 */
	let accountColumnAnswer = $state<AccountColumnAnswerFor | null>(null);
	/**
	 * The answer to the question ON SCREEN, in its posted form, or null. An answer is about one column
	 * (#1255): once the server keeps it and asks about the next unproven column of the same file, the
	 * earlier answer is no answer to that question, so the dialog opens again.
	 */
	const liveAccountColumnAnswer = $derived(
		accountColumnAnswer !== null && accountColumnAnswer.column === accountColumnOffer?.column
			? writeAccountColumnAnswer(accountColumnAnswer)
			: null
	);
	let accountColumnStateFor = $state<File | undefined>(undefined);
	/**
	 * Whether the user has closed the dialog without answering. A MODAL rather than the reading
	 * question's anchored row (the maintainer's own ruling: two substantive answers, no plain
	 * dismissal), so it needs an explicit "the user looked and closed it" bit: without one, `open` below would recompute true the instant
	 * `onClose` ran, and Escape or the backdrop could never actually close it.
	 */
	let accountColumnDismissed = $state(false);
	$effect(() => {
		const inHand = csvFiles?.[0];
		if (accountColumnStateFor !== undefined && inHand !== accountColumnStateFor) {
			accountColumnAnswer = null;
			accountColumnDismissed = false;
			accountColumnStateFor = undefined;
		}
	});

	/** Auto-opens the instant the offer is current and unanswered; closes on either answer. */
	const accountColumnDialogOpen = $derived(
		offersAccountColumn && liveAccountColumnAnswer === null && !accountColumnDismissed
	);

	function chooseAccountColumn(answer: 'is-account' | 'not-account') {
		accountColumnAnswer = accountColumnOffer ? { answer, column: accountColumnOffer.column } : null;
		accountColumnStateFor = csvFiles?.[0];
	}

	function closeAccountColumnDialog() {
		accountColumnDismissed = true;
		accountColumnStateFor = csvFiles?.[0];
	}

	/**
	 * The primary pressed with the question unanswered REOPENS it rather than posting, same rule
	 * as `accountAnswerMissing` and `readingAnswerMissing`: there is no safe default here, because
	 * guessing IS the defect #485 exists to remove.
	 */
	function accountColumnAnswerMissing(): boolean {
		if (!offersAccountColumn || liveAccountColumnAnswer) return false;
		accountColumnDismissed = false;
		return true;
	}

	function toggleReadingPanel() {
		readingPanelOpen = !readingPanelOpen;
	}

	function closeReadingPanel() {
		readingPanelOpen = false;
	}

	function chooseReading(order: DateOrder) {
		chosenDateOrder = order;
		dateOrderAnsweredFor = csvFiles?.[0];
		readingPanelOpen = false;
	}

	/**
	 * The designations to reopen the screen WITH, when this upload is a correction.
	 *
	 * Read through the same `in` check and for the same reason. Absent on the ordinary offer, where
	 * nothing has been designated yet and an empty assignment is the truth.
	 */
	const correctingAssignment = $derived(
		form && 'correctingAssignment' in form
			? (form.correctingAssignment as RoleAssignment | undefined)
			: undefined
	);
	/** #1207: the correspondance being corrected, as the server resolved it. */
	const correctingMappingId = $derived(
		form && 'correctingMappingId' in form
			? (form.correctingMappingId as string | undefined)
			: undefined
	);
	/** #1294: the kept sign answer of the correspondance being corrected, through its one reader. */
	const correctingAmountSign = $derived(
		form && 'correctingAmountSign' in form
			? (form.correctingAmountSign as { sign: AmountSign; accountId: string } | null | undefined)
			: undefined
	);

	/** #1207: the layers stored with the correspondance being corrected, beside its assignment. */
	const correctingLayers = $derived(
		form && 'correctingLayers' in form
			? (form.correctingLayers as Partial<Record<MappingRole, DesignationLayer | null>> | undefined)
			: undefined
	);

	/**
	 * The batch this correction replaces, read through the same `in` check.
	 *
	 * Taken from the ACTION's payload rather than from `data.correction`, and the difference matters:
	 * the load's value says an address bar asked for a correction, the action's says the server
	 * resolved the batch, checked it belongs to this user and checked it was read through the very
	 * correspondance being corrected. Only the second one may travel to a request that deletes.
	 */
	const correctionState = $derived(
		form && 'correction' in form
			? (form.correction as { batchId: string; deleteOldImport: boolean } | null)
			: null
	);

	/**
	 * Hands the file to the designation screen and navigates.
	 *
	 * The FILE goes with it, in memory, because owner ruling 2 keeps it in the browser: storing the
	 * upload server side between two requests would create an asset with a lifetime, an expiry and a
	 * key to protect, which is three problems created to avoid one re-post.
	 *
	 * The headers and samples travel too, but only so the screen can DRAW the file. The server never
	 * reads them back: the submit re-posts the file and re-derives its own header list.
	 */
	async function designateColumns() {
		// **The form is `use:enhance`d and that is what makes this reachable at all.** Without it the
		// refusal arrives through a full page POST, the document is replaced, and the `<input
		// type="file">` the user chose comes back EMPTY. The offer button would then read no file and
		// do nothing at all: a button that looks correct, is correct in every unit and component
		// test, and cannot work in a browser.
		//
		// Found by the e2e in `import-column-designation.spec.ts`, which is the only level that can
		// see it: the defect is entirely about what survives a navigation.
		//
		// NO LONGER THE FORM'S `onsubmit`, and that is the whole of item 4. While it was, every submit
		// button in the form ran this once a designation existed, so « Importer le relevé » navigated
		// to the designation screen instead of importing. Now the offer's own button is the only
		// control that opens that screen, and the form's primary does what it says.
		//
		// Read from the SHARED binding rather than by querying the submitted form for its own input.
		// The DOM query worked only because the submitted form happened to be the one the user chose
		// in, which is the same per-mount coupling that lost the file across a resize. One value, read
		// the same way whichever chrome is on screen.
		const file = csvFiles?.[0];
		if (!file || !designation || !offersDesignation) return;

		setPendingDesignation({
			file,
			// The key-by-key copy, MOVED OUT of this file and into a function with its own spec.
			// The comment that used to stand here warned that a field added to the payload and not
			// added to the copy reaches the screen as `undefined`. It was accurate and it did not
			// work: two fields were added to the payload and not to the copy, and nothing red.
			// A comment is not a control, so the control now lives in `designationView`.
			view: designationView(designation),
			// The member's remembered answer first, then what the file proves (#352, B3), then nothing.
			initialAssignment:
				correctingAssignment ?? designation.proposals?.designated ?? EMPTY_ASSIGNMENT,
			// #1207: the remembered correspondance and its stored layers (« Your choice », #1278).
			remembered:
				correctingAssignment && correctingMappingId
					? {
							mappingId: correctingMappingId,
							assignment: correctingAssignment,
							layers: correctingLayers ?? {},
							amountSign: correctingAmountSign ?? null
						}
					: null,
			// NOBODY HAS BEEN ASKED YET, and null says exactly that rather than `day-first`. The two
			// are different facts: the screen's row carries « Confirmer » for the first and states a
			// confirmed reading for the second, and the server records a decision for the second and
			// a default for the first.
			dateOrder: null,
			currencyDeclined: false,
			// #1305: only a correction reply opened from « Change how amounts are read ».
			openOn: correctingAssignment && data.correction?.step === 'sign' ? 'sign' : null,
			// What the SERVER worked out about which account this statement belongs to. Null when the
			// payload carried none, which the screen reads as « ask ».
			account: designation.account ?? null,
			// The ID from the SERVER, the CONSENT from the control, and the split is the whole point.
			//
			// `correctionState` is the action's reply to the FIRST press, so its `deleteOldImport` is
			// the consent as it stood at that press. The control is still on screen after it and still
			// interactive, so reading the echo made it a dead affordance: measured in a browser, a user
			// who arrived with the box ticked, pressed « Importer le relevé », then unticked it, lost
			// the old import anyway and was shown « L'ancien import du ... a été supprimé. » as a
			// confirmation. The batch it destroyed was the one they had just chosen to keep.
			//
			// The id must NOT come from the same place. `data.correction.batchId` is what the address
			// bar asked for; this one is what the server resolved against this user AND against the
			// pairing with the correspondance, which is the only version that may reach a delete
			// (`v5.0.0-2.2.1`, `v5.0.0-8.2.2`). So the object is rebuilt from two sources on purpose,
			// and `correction-consent.svelte.spec.ts` asserts each half against a fixture where the
			// two ids differ.
			correction:
				correctionState && data.correction
					? {
							// From the LOAD, and only for the way back. See the field's own docstring: this one
							// names a page to return to, `batchId` names an import to destroy, and they are
							// allowed to come from different places for exactly that reason.
							mappingId: data.correction.mappingId,
							batchId: correctionState.batchId,
							// Formatted HERE, where the negotiated locale is known, and by the one
							// formatter every surface naming an import already uses. The designation
							// screen renders it verbatim, so the control the user ticks and whatever the
							// run reports afterwards cannot describe the same import two ways.
							namedAt: data.correction.replacedAt ? namedImport(data.correction.replacedAt) : '',
							replacedRows: data.correction.replacedRows,
							hasUserWork: data.correction.hasUserWork,
							lockedRows: data.correction.lockedRows
						}
					: null
		});
		await goto(resolve('/import/columns'));
	}

	/**
	 * #1207 C2c-S1, from the blind test: when the sign is the file's one open question, go straight to
	 * the screen that asks it. Stopping here showed the refusal sentence, an offer to designate
	 * columns (not the question) and a « could not be read » summary (it was read): one thing three
	 * times. Once per answer from the server, so a member who comes back is not sent away again.
	 * #1591: the same for an unread currency column, the one question the screen asks there.
	 */
	let askedFor: unknown = null;
	$effect(() => {
		if (!form || form === askedFor) return;
		const asks =
			('askSign' in form && form.askSign === true) ||
			('askCurrency' in form && form.askCurrency === true);
		if (!asks) return;
		askedFor = form;
		void designateColumns();
	});

	/**
	 * #1305: « Change how amounts are read » goes straight to the question, never via « Designate the
	 * columns » (GOV.UK Check answers: the member « should not need to go through the rest of the
	 * transaction again »). Only on a correction reply, which a wrong file never is; once per reply.
	 */
	let correctedSignFor: unknown = null;
	$effect(() => {
		if (data.correction?.step !== 'sign' || !correctingAssignment || form === correctedSignFor)
			return;
		correctedSignFor = form;
		void designateColumns();
	});

	/**
	 * The memorisation the designation screen promised, and the server then refused.
	 *
	 * `/import/columns` displays « Cette correspondance sera réutilisée pour les prochains fichiers
	 * ayant les mêmes colonnes » before the import, and `saveColumnMapping` refuses with
	 * `cap-reached` once the user holds `COLUMN_MAPPINGS_PER_USER` of them. The refusal was computed,
	 * returned by the action, carried across the navigation and typed on `CompletedImport` -- and
	 * rendered by nothing. The user was left with a promise the mechanism had already declined to
	 * keep, and the only symptom was that this bank kept reopening the designation screen forever.
	 *
	 * The design source states the rule this restores: before displaying a promise about future
	 * behaviour, the mechanism behind it must be able to keep it in every state it will meet. Where
	 * it cannot, the state where it fails is exactly the state where the user has no way to find out
	 * why.
	 *
	 * The cap FIGURE is deliberately not in the sentence. It is read from the environment
	 * (`COLUMN_MAPPINGS_PER_USER`), so a literal here would be wrong on any instance that moved it,
	 * and the number is not what the user acts on: the banner's link to the Settings list, where a
	 * correspondance is removed (#326), is.
	 */
	const capReached = $derived(carriedImport?.capReached === true);

	/**
	 * The statement the server says this run appears to repeat, from either of its two sources.
	 *
	 * `/import`'s own action returns it as a `fail(409)` payload, read through the same `in` check as
	 * `designation` above and for the same reason: `fail()` returns a union of payload shapes, and
	 * widening every branch to carry every key destroys the narrowing the rest of this file depends on.
	 *
	 * `/import/columns` cannot ask the question itself (§5.5 of the handoff, and §5.2's general rule
	 * that the designation screen does not own a server refusal), so it hands it here through
	 * `pendingCollision` along with everything needed to answer it. Both sources draw one dialog.
	 */
	const formCollision = $derived(
		form && 'collision' in form ? (form.collision as CollidingBatchView | undefined) : undefined
	);
	const formIncoming = $derived(
		form && 'incoming' in form ? (form.incoming as CollisionFigures | undefined) : undefined
	);

	// Read in `onMount` for the reason `carriedImport` is: module state is shared between requests on
	// the server, and a value present on the client but absent on the server is a hydration mismatch.
	let carriedCollision = $state<PendingCollision | null>(null);
	onMount(() => {
		carriedCollision = takePendingCollision();
	});

	const collisionExisting = $derived(formCollision ?? carriedCollision?.existing);
	const collisionIncoming = $derived(formIncoming ?? carriedCollision?.incoming);

	/**
	 * What this run will do with the import it is correcting, derived from the POSTED CHOICE.
	 *
	 * NEVER from the presence of a correction, and that distinction is the whole reason this is not
	 * a boolean. The run carries the batch id whether or not the control was left ticked, so a flag
	 * meaning "is this a correction" would render « l'import que vous corrigez sera remplacé » on a
	 * run that is going to delete nothing.
	 *
	 * `formCollision` is a collision raised by `/import`'s OWN action, which is never a correction:
	 * the correction branch returns the designation screen before the guard can run. So only a
	 * carried collision, handed over by `/import/columns`, can be anything but 'none'.
	 */
	const correctionContext: CorrectionContext = $derived(
		!carriedCollision?.repost.correction
			? 'none'
			: carriedCollision.repost.correction.deleteOldImport
				? 'replacing'
				: 'keeping'
	);

	/**
	 * Answered per collision rather than with a bare boolean.
	 *
	 * A boolean would stay true across the next submit, so the second collision of a session would be
	 * suppressed by the user's answer to the first. The key is the batch plus the file, which is
	 * exactly what the question was about.
	 */
	let dismissedCollision = $state<string | null>(null);
	let collisionError = $state<string | null>(null);
	let confirmingCollision = $state(false);
	const collisionKey = $derived(
		collisionExisting && collisionIncoming
			? `${collisionExisting.batchId}|${collisionIncoming.fileName}`
			: null
	);
	const collisionOpen = $derived(collisionKey !== null && dismissedCollision !== collisionKey);

	/**
	 * « Ne pas importer ». Nothing was written, so there is nothing to undo.
	 *
	 * The carried collision is dropped as well as dismissed: leaving it in module state would have it
	 * reappear behind the next upload, attached to a file the user has since replaced.
	 *
	 * ## Declining must not cost the designation
	 *
	 * Measured in the blind session: pressing « Ne pas importer » returned the user to a blank
	 * import form. The page behind this modal has already reset to the upload state, and the carried
	 * repost was the only place the answers still existed, so dismissing it destroyed the work the
	 * user had just done. They had designated four columns, been told duplicates were expected,
	 * been blocked, declined, and were then asked to start over from choosing the file.
	 *
	 * So a declined run that still has its file goes BACK TO THE DESIGNATION SCREEN with the
	 * answers intact, which is the plate's state 2. The dialog is not moved onto that screen:
	 * section 5.5 of the handoff keeps server refusals off it, and this is a way back rather than a
	 * relocation.
	 *
	 * `view` is CARRIED rather than rebuilt. A `DesignationFile` holds the file's headers, its sample
	 * values and its preview rows, and none of that can be reconstructed from a file name and an
	 * assignment: rebuilding it would mean inventing headers. It costs nothing to carry, since it is
	 * in memory at the moment the question is handed over.
	 *
	 * `correction` must survive too, or the second attempt would import beside the batch the first
	 * one was going to replace.
	 */
	function cancelCollision() {
		const carried = carriedCollision;
		dismissedCollision = collisionKey;
		collisionError = null;
		carriedCollision = null;
		clearPendingCollision();

		if (!carried) {
			// DECLINING GIVES THE DESTINATION BACK. The collision is about where this file goes, so
			// the account it was accepted with is withdrawn from the echo and from the control, and
			// the next press asks the account again. Kept, it would raise the same collision on every
			// press. The reading is not withdrawn: it is a fact about the file, which nothing here
			// puts in doubt.
			declinedAnswers = keptAnswers;
			chosenAccountId = null;
			return;
		}
		setPendingDesignation({
			file: carried.repost.file,
			view: carried.repost.view,
			initialAssignment: carried.repost.assignment,
			// The USER's answer, back onto the screen that asked for it. Same leg and same reasoning
			// as `hasHeaderRow`, which travels inside the view: declining must not cost the answer,
			// or the one screen built to stop the application guessing asks again and then guesses.
			dateOrder: carried.repost.dateOrder,
			// #1213, the same leg: a decline that did not come back was prefilled over on reopen.
			currencyDeclined: carried.repost.currencyDeclined,
			openOn: null,
			// #1207 pass B F1: the correction's remembered layers, or the reopened rows lose their
			// « Your choice » line while the save still stores the layer they were kept from.
			remembered: carried.repost.remembered,
			// Carried back WITH the user's choice, so declining reopens the screen the way they left
			// it rather than the way resolution guessed it.
			account: carried.repost.account,
			// The answer is DROPPED on the way back, and that is the point: the screen asks again.
			// Carrying it would re-tick a box the user is about to be re-shown, which is the echo
			// Planche 5c removed from the previous placement.
			correction: carried.repost.correction
				? {
						mappingId: carried.repost.correction.mappingId,
						batchId: carried.repost.correction.batchId,
						namedAt: carried.repost.correction.namedAt,
						replacedRows: carried.repost.correction.replacedRows,
						hasUserWork: carried.repost.correction.hasUserWork,
						lockedRows: carried.repost.correction.lockedRows
					}
				: null
		});
		void goto(resolve('/import/columns'));
	}

	/**
	 * « Importer quand même », re-posted with the answer to whichever action asked the question.
	 *
	 * The `/import` body is hand-assembled rather than a resubmit of the upload form, because this
	 * page renders that form TWICE (`hidden lg:block` and `lg:hidden`) and only the visible mount
	 * holds anything the browser would submit. Reading the shared `csvFiles` binding is the same fix
	 * the file input itself already carries: one value, read the same way whichever chrome is on.
	 *
	 * `correctMappingId` is deliberately NOT carried. That field asks `/import` to REOPEN the
	 * designation screen, and posting it here would turn a confirmation into a second request to
	 * designate.
	 *
	 * `replaceBatchId` IS carried, and the two are not the same field wearing different names. This
	 * comment used to say a correction never reaches this dialog, and that stopped being true when
	 * the guard learned to exclude the batch being replaced: what fires now is a third batch that
	 * also matches. Dropping the id here would import the corrected rows and leave the batch they
	 * were meant to replace in place, on the one screen that had just warned about doubling.
	 */
	async function confirmCollisionImport(event: SubmitEvent) {
		event.preventDefault();
		if (confirmingCollision) return;

		const carried = carriedCollision;
		const file = carried?.repost.file ?? csvFiles?.[0];
		if (!file) return;

		confirmingCollision = true;
		// Cleared per attempt, so a retry that succeeds leaves no banner contradicting the summary and
		// a retry that fails differently does not read as the first failure still standing.
		collisionError = null;

		const body = new FormData();
		body.set('csvFile', file);
		body.set('confirmCollision', '1');
		if (carried) {
			body.set('remember', String(carried.repost.remember));
			// Confirming re-posts the SAME run, and the designation action refuses a submission with
			// no account. Without this line « Importer quand même » becomes a refusal telling the user
			// to choose an account, with no control in front of them to choose one with.
			body.set('accountId', carried.repost.accountId);
			body.set('hasHeaderRow', String(carried.repost.hasHeaderRow));
			// Only when a human answered. An absent field is what the action reads as « no answer »,
			// and it then derives the order from the column, which is the correct behaviour for a
			// file nobody was asked about. Posting a default here would record a decision as the
			// user's.
			if (carried.repost.dateOrder) body.set('dateOrder', carried.repost.dateOrder);
			setDesignationFields(body, carried.repost);
			// Posted only when the choice is still ticked. The correction travels whole through the
			// dialog; this is where it becomes a request again.
			if (carried.repost.correction?.deleteOldImport) {
				body.set('replaceBatchId', carried.repost.correction.batchId);
				if (carried.repost.correction.lockedRows > 0) body.set('unlock', '1');
			}
			// #1207: whatever the consent, the rows were prefilled from the remembered correspondance.
			if (carried.repost.remembered)
				body.set('rememberedMappingId', carried.repost.remembered.mappingId);
		} else {
			/**
			 * THE ANSWERS THIS RUN WAS ACCEPTED WITH, WITHOUT WHICH CONFIRMING IS A LOOP.
			 *
			 * `carried` covers the run handed over by the designation screen and is null for a
			 * collision this page's own action raised: two accounts of one bank, a statement already
			 * imported into the first, re-imported into the second. The guard fires because the
			 * period and the counts are identical while the deduplication keys are scoped by account.
			 *
			 * Dropping the account re-posts a run with no account and the server asks it again;
			 * dropping the reading re-refuses with `ambiguous-date-order`, and « Importer quand même »
			 * reopens the very question it was pressed to get past. Both were found by a walk
			 * (`e2e/import-account-ambiguous.spec.ts`). Read from the collision reply's own echo, which
			 * is exactly what the server accepted for this file, rather than from the controls, which
			 * describe only the question that was last on screen.
			 */
			if (keptAnswers) {
				body.set('answersFor', keptAnswers.key);
				if (keptAccountId) body.set('accountId', keptAccountId);
				if (keptAnswers.dateOrder) body.set('dateOrder', keptAnswers.dateOrder);
				// APPENDED, one per answer: `set` would keep only the last column answered (#1255).
				for (const answer of keptAnswers.accountColumnAnswers) {
					body.append('accountColumnAnswer', writeAccountColumnAnswer(answer));
				}
			}
		}

		try {
			// `x-sveltekit-action` is what makes the reply a serialised ActionResult rather than a
			// rendered page. Without it there is nothing in the response worth reading and the summary
			// the server just built is dropped, which is the defect #338 recorded next door.
			const response = await fetch(carried ? resolve('/import/columns') : '', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const actionResult = deserialize<
				{ importResult: ImportSummaryResult; capReached?: boolean; replaced?: ReplaceOutcome },
				{ error?: string; replaceLockedRows?: number }
			>(await response.text());

			// EVERY non-success is applied, not only `failure`: `redirect` is the expired session, and
			// dropping it leaves the user pressing a button against a screen that does nothing.
			if (actionResult.type !== 'success') {
				// A statement covers the import to replace. The dialog says so, and its next press unlocks.
				if (
					actionResult.type === 'failure' &&
					actionResult.data?.replaceLockedRows &&
					carried?.repost.correction
				) {
					carried.repost.correction.lockedRows = actionResult.data.replaceLockedRows;
					collisionError = actionResult.data.error ?? m.import_correct_locked();
					return;
				}
				await applyAction(actionResult);
				return;
			}
			if (!actionResult.data?.importResult) {
				collisionError = m.import_columns_error_unexpected();
				return;
			}

			// The designated run's summary arrives as data rather than as this page's `form`, so it is
			// written into the same state the columns screen hands its results through. `/import`'s own
			// confirmation goes through `applyAction` instead, which sets `form`.
			if (carried) {
				clearPendingDesignation();
				clearPendingCollision();
				carriedCollision = null;
				carriedImport = {
					importResult: actionResult.data.importResult,
					capReached: actionResult.data.capReached === true,
					canRevisit: actionResult.data.importResult.invalidRows > 0,
					// The confirmation path replaces too. A correction CAN reach this dialog since the
					// guard learned to exclude the batch being replaced, and the outcome it reports has
					// to arrive with the summary or the promise made two screens ago goes unanswered.
					replaced: actionResult.data.replaced ?? { kind: 'none' }
				};
			} else {
				await applyAction(actionResult);
			}
		} catch {
			// ASVS 5.0 V16.5.1: generic, and the caught value is never rendered. V16.5.3: it fails
			// CLOSED, and the dialog deliberately stays OPEN. Dismissing it here would answer the
			// user's question for them with the wrong answer, since nothing was imported, and a dialog
			// that closes on failure is indistinguishable from one that closed on success.
			collisionError = m.import_columns_error_unexpected();
		} finally {
			confirmingCollision = false;
		}
	}
</script>

{#snippet keptSign(lineClass: string)}
	{#if keptSignLine}
		<p class={lineClass} data-testid="kept-sign-line">{keptSignLine.text}</p>
		<TapLink href={keptSignLine.href}>{m.import_summary_kept_sign_change()}</TapLink>
	{/if}
{/snippet}

<svelte:head>
	<title>{m.import_page_title()}</title>
</svelte:head>

<!--
	The correction path, arriving from « Modifier les colonnes » on the §3.7 recap.

	Two sentences and a hidden field. The field is what turns this upload from an import into a
	reopening: without it the file would be recognised by the very correspondance the user came to
	change, and imported through it again.

	The second sentence is NOT in the plate, and it is here because the plate does not model an
	import that has already happened. The dedupe key carries the label, so a corrected mapping does
	not produce duplicates: it produces a SECOND set of rows beside the first. A recovery path that
	silently doubles a statement is not a recovery path, so the step is named where it is about to
	be needed rather than left to be discovered afterwards.

	It names the ORDER too, and the order is not the obvious one. Deleting the bad import first
	looks right and is a trap: the recap is reached from that import's own row on `/imports`, so
	deleting it removes the only route back to the columns, and the user's next upload is read
	through the same wrong correspondance. Correct first, delete second.
-->
<!--
	What became of the import this correction replaced.

	SILENT in the common case, which is the whole win: the replacement happened and the summary the
	user is reading is the only import of that statement. The other two states each say one thing.

	`deleted` names the import by its date rather than saying « done », because the user chose this on
	a control that names one, and a confirmation naming the same import in the same format is what
	lets them check the two agree. That reason CHANGED with the control: this used to read « the user
	chose this on a control that named no date », which was true when written and was falsified by
	naming it. Both surfaces now go through one formatter so they cannot drift apart again.

	`withheld` RETRACTS a promise, and that is a different job from explaining the figures. Two
	screens announce the replacement before any row is counted, so a run that then withholds has told
	the user something that did not happen. It names the import, states both counts, names WHY the
	rows went, and carries the route to finish it by hand.

	The reasons are `groupInvalidRows` and `refusalLabel`, which is what the table below already
	renders. A second wording for a refusal reason is how two parts of one screen start disagreeing
	about the same rows.

	NEUTRAL, not a danger tint. The correction worked; this is a report about it, and the user did
	nothing wrong.

	No fragment anchor on the old batch's row: `/imports` renders every batch twice, desktop table
	and mobile card, so one id cannot address both and a duplicate sends the fragment to whichever
	copy is hidden. The two rows are the newest two and adjacent, and the confirmation there now
	names the timestamp, which is what makes them tellable apart.
-->
{#snippet replaceOutcome()}
	{#if replaced.kind === 'deleted'}
		<AlertBanner variant="info">
			{m.import_correct_delete_old_done({ date: replacedOn })}
		</AlertBanner>
	{:else if replaced.kind === 'withheld'}
		<AlertBanner variant="info">
			<span class="flex flex-col gap-1">
				<span>
					{m.import_correct_delete_withheld({
						date: replacedOn,
						importedRows: replaced.importedRows,
						replacedRows: replaced.replacedRows
					})}
				</span>
				{#each withheldReasons as group (group.key)}
					<span data-testid="withheld-reason">
						{group.count === 1
							? m.import_correct_delete_withheld_reason_one({
									count: group.count,
									reason: refusalLabel(group.head.fact)
								})
							: m.import_correct_delete_withheld_reason({
									count: group.count,
									reason: refusalLabel(group.head.fact)
								})}
					</span>
				{/each}
				{#if withheldReasonsHidden > 0}
					<span>
						{withheldReasonsHidden === 1
							? m.import_correct_delete_withheld_reasons_more_one({
									count: withheldReasonsHidden
								})
							: m.import_correct_delete_withheld_reasons_more({
									count: withheldReasonsHidden
								})}
					</span>
				{/if}
				<!--
					The route sits IN the body rather than in `AlertBanner`'s `action` snippet, and the
					reason is a measurement rather than a preference. That snippet renders its child as
					a `shrink-0` sibling of the message on one flex row, which suits the short labels
					it was built for. This label is long, and at 390 it took the row's whole width and
					squeezed the message, whose container is `flex-1 min-w-0`, down to about one word
					per line. Seen in a screenshot; the same collapse is why an individual reason span
					reported no box to a visibility check while carrying its text.
				-->
				<a href={resolve('/imports')} class="mt-1 font-semibold underline underline-offset-2">
					{m.import_correct_delete_withheld_action()}
				</a>
			</span>
		</AlertBanner>
	{:else if replaced.kind === 'withheldOtherPeriod'}
		<!--
			The file handed back was a DIFFERENT STATEMENT, so nothing was deleted.

			`warning` and not `info`, which is the one place this outcome differs in tone from its
			sibling above. That one reports a judgement the user still has to make about rows they may
			not have wanted; this one reports that the app was handed the wrong file, and the corrected
			rows it has just imported are a second copy of a statement already held. Something IS wrong
			and it is worth a tint — but not `error`, because nothing failed and nothing was lost.

			One sentence and the same route link. It names the withheld import by the same timestamp the
			control named, and its PERIOD, which is the fact the summary below cannot show: that panel
			prints the period of the file just imported, so repeating that would restate what is on
			screen and leave out the comparison.
		-->
		<AlertBanner variant="warning">
			<span class="flex flex-col gap-1">
				<span>
					{m.import_correct_delete_withheld_period({
						date: replacedOn,
						from: replacedPeriodBounds.from,
						to: replacedPeriodBounds.to
					})}
				</span>
				<a href={resolve('/imports')} class="mt-1 font-semibold underline underline-offset-2">
					{m.import_correct_delete_withheld_action()}
				</a>
			</span>
		</AlertBanner>
	{/if}
{/snippet}

<!-- `keptAnswers`: what the server accepted for the file in hand, posted back beside the answer to
     the question on screen. One snippet for both mounts, so the two forms cannot post differently. -->
{#snippet keptAnswerInputs()}
	{#if keptAnswers}
		<input type="hidden" name="answersFor" value={keptAnswers.key} />
		{#if keptAccountId}
			<input type="hidden" name="accountId" value={keptAccountId} />
		{/if}
		{#if keptAnswers.dateOrder}
			<input type="hidden" name="dateOrder" value={keptAnswers.dateOrder} />
		{/if}
		{#each keptAnswers.accountColumnAnswers as answer (answer.column)}
			<input type="hidden" name="accountColumnAnswer" value={writeAccountColumnAnswer(answer)} />
		{/each}
	{/if}
{/snippet}

{#snippet correctionNotice()}
	{#if data.correction}
		<input type="hidden" name="correctMappingId" value={data.correction.mappingId} />
		<!--
			The batch, posted beside the correspondance. Both are re-resolved server side and the
			PAIRING is re-resolved with them, so this is a carried value rather than a claim.

			Absent when the batch did not resolve, which is a link from before this shipped or one
			whose import has since been deleted. The correction still reopens the designation screen;
			it simply replaces nothing.
		-->
		{#if data.correction.batchId}
			<input type="hidden" name="correctBatchId" value={data.correction.batchId} />
		{/if}
		<div class="rounded-xl border border-zinc-200 bg-white p-3">
			{#if data.correction.step === 'sign'}
				<!-- #1305: the link's own words, so the member sees the link worked. -->
				<p class="text-sm font-semibold text-zinc-900">{m.import_summary_kept_sign_change()}</p>
				<p class="mt-1 text-xs text-zinc-600">
					{data.correction.fileName
						? m.import_columns_correct_sign_file({ file: data.correction.fileName })
						: m.import_columns_correct_sign_explanation()}
				</p>
			{:else}
				<p class="text-sm font-semibold text-zinc-900">{m.import_columns_correct_heading()}</p>
				<p class="mt-1 text-xs text-zinc-600">{m.import_columns_correct_explanation()}</p>
			{/if}
			<!--
				The sentence that used to sit here told the user to go and delete the old import
				themselves, which is the 13 step journey this wave removes. It is replaced by the
				control that does it, and the control NAMES WHAT IT COSTS: `imports_delete_cost_note`
				is reused rather than restated, because it is the sentence the explicit delete already
				shows and a second wording for one fact is how two screens start disagreeing.

				The note is absent when the batch carries no split and no tag. A warning about a loss
				that cannot occur is discounted every time after, and then it is not read on the one
				run where it was true.

				Only when a batch actually resolved: with nothing to replace there is nothing to
				choose, and a ticked box promising a deletion that cannot happen is the defect this
				wave exists to remove.
			-->
		</div>
	{/if}
{/snippet}

<main class="min-h-screen bg-zinc-50 px-4 py-8 text-zinc-950 sm:px-6 lg:px-8">
	{#if showAccountStep}
		<!-- #1369: the plain account question replaces the page at both widths, as on the designation screen. -->
		<AccountStep
			options={shownAccountOptions}
			selectedId={chosenAccountId}
			reason={accountStepReason}
			initialFocus={accountPanelFocus}
			{declaredCurrency}
			backLabel={m.import_heading()}
			onChoose={chooseFromStep}
			onBack={() => (accountStepOpen = false)}
			onCreate={openCreateSheet}
		/>
	{/if}
	<!-- ============ DESKTOP (≥lg, unchanged) ============ -->
	<section
		class="mx-auto hidden max-w-7xl space-y-8 lg:block"
		style:display={showAccountStep ? 'none' : undefined}
	>
		<div class="rounded-lg border border-zinc-200 bg-white p-6">
			<div class="flex flex-col items-start">
				<BackLink href={resolve('/')} label={m.nav_dashboard()} />
				<h1 class="mt-2 text-2xl font-bold">{m.import_heading()}</h1>
				<p class="mt-2 max-w-3xl text-sm text-zinc-600">
					{m.import_description()}
				</p>
			</div>

			<form
				class="mt-6 grid gap-4"
				method="POST"
				enctype="multipart/form-data"
				use:enhance={submitUpload}
			>
				{@render correctionNotice()}
				<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-sm text-zinc-600">
					<span class="font-medium text-zinc-800">{m.import_supported_formats()}</span>
					<br />
					<span class="font-medium text-zinc-800">{m.import_supported_profiles_label()}</span>
					{m.import_supported_profiles_list()}
				</div>
				{#if showRefusal && !refusalAsks}
					<AlertBanner variant="error">{formError}</AlertBanner>
				{/if}
				<FileDropZone
					name="csvFile"
					accept={IMPORT_ACCEPT}
					label={m.import_file_label()}
					bind:files={csvFiles}
					chooseLabel={m.common_file_dropzone_choose()}
					noFileLabel={m.common_file_dropzone_no_file()}
				/>

				{#if showRefusal && refusalAsks}
					<AlertBanner variant="error">{formError}</AlertBanner>
				{/if}

				{#if offersAccountChoice && accountOffer}
					<!--
						Two accounts of one bank, and the file cannot say which. The control that answers the
						refusal, beside the refusal: this path never opens the designation screen, so the
						question is asked where the user already is.

						The question itself is asked as `AccountStep` (#1369, #1376); this row is what Back
						leaves, its hint the step's reason. When the memory answered (#599), the row arrives
						chosen and says « Mémorisé, N imports depuis le … », as a private Claude Design canvas
						draws it (`accountRowHint`).

						`allowCreate` only in the currency-refusal state (#741): there the refusal asks for an
						account in a currency the user may not hold, and « Nouveau compte » is the one way
						forward from this screen. Everywhere else the question lists every destination the
						user holds and the footer stays off, as the canvas draws it.

						#600: the same question comes back WITH the currency refusal, and `declaredCurrency`
						lets the panel say which accounts are in the declared currency (a private
						Claude Design canvas). Deviations from that canvas,
						kept deliberately: the page frame around this form (header, card, navigation) is the
						page as it ships and is owned by the imports-page plates, not by this state; the
						row's chevron points down where the canvas draws it right at rest, the direction
						rule #686 records as undecided across the three chooser rows.
					-->
					<div class="relative min-w-0" data-testid="import-account-question">
						<AccountRow
							state={accountRowState}
							value={chosenAccount?.name}
							hint={accountRowHint}
							expanded={accountPanelOpen}
							panelId="import-account-panel-desktop"
							onOpen={toggleAccountPanel}
						/>
						<AccountPicker
							open={accountPanelOpen}
							options={shownAccountOptions}
							selectedId={chosenAccountId}
							panelId="import-account-panel-desktop"
							initialFocus={accountPanelFocus}
							allowCreate={offersCreate}
							{declaredCurrency}
							onChoose={chooseAccount}
							onClose={closeAccountPanel}
							onCreate={openCreateSheet}
						/>
						<!-- The answer rides the ordinary submit. Rendered only while the offer is current, so
						     an id chosen for one file can never be posted with another. -->
						<input type="hidden" name="accountId" value={chosenAccountId ?? ''} />
					</div>
				{/if}

				{#if offersReading && readingFile}
					<!--
						PLATE 7L. Recognition covers mapping, not reading: the column is already known, so
						this asks the one thing it does not, where the refusal is, exactly as the account
						question does. `ColumnPicker` opens at `step: 'reading'` alone — no column list,
						no back to it (7l names the price: this route's condition widens, not a new
						component).

						`anchored`: this is the 1280 mount, matching every other picker on this screen.
					-->
					<div class="relative" data-testid="import-reading-question">
						<button
							type="button"
							class="flex h-[68px] w-full items-center gap-3 rounded-xl bg-white px-4
								text-left transition-colors
								active:bg-zinc-100 lg:h-[56px] lg:hover:bg-zinc-50
								{readingPanelOpen ? 'bg-zinc-100' : ''}
								focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-zinc-400 focus-visible:outline-none"
							aria-haspopup="listbox"
							aria-expanded={readingPanelOpen}
							onclick={toggleReadingPanel}
						>
							<span class="flex min-w-0 flex-1 flex-col gap-1 lg:gap-0.5">
								<span class="truncate text-[13.5px] font-semibold text-zinc-900">
									{m.import_datesheet_title()}
								</span>
								{#if readingRowLine}
									<span class="truncate text-[11.5px] text-zinc-500">{readingRowLine}</span>
								{/if}
							</span>
							<svg
								class="size-4 shrink-0 text-zinc-400 transition-transform {readingPanelOpen
									? 'rotate-180'
									: ''}"
								viewBox="0 0 16 16"
								fill="none"
								aria-hidden="true"
							>
								<path
									d="M4 6l4 4 4-4"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</button>
						<ColumnPicker
							open={readingPanelOpen}
							variant="anchored"
							role="date"
							file={readingFile}
							assignment={readingAssignment}
							step="reading"
							dateReading={readingCardPairs}
							onChooseReading={chooseReading}
							onClose={closeReadingPanel}
						/>
						<!-- Posted only once a card is chosen (#1206): an unanswered press opens the
						     question instead (`readingAnswerMissing`), so no default leaves the page. -->
						{#if chosenDateOrder}
							<input type="hidden" name="dateOrder" value={chosenDateOrder} />
						{/if}
					</div>
				{/if}

				<!-- #485. NO fallback value, like `dateOrder` above: omitted entirely until answered,
				     because there is no safe default to post while unanswered, and posting one would
				     recreate the exact silent guess this feature exists to remove. Only while its own
				     question is current: once accepted, it rides `keptAnswerInputs` instead. -->
				{#if offersAccountColumn && liveAccountColumnAnswer}
					<input type="hidden" name="accountColumnAnswer" value={liveAccountColumnAnswer} />
				{/if}
				{@render keptAnswerInputs()}

				{#if offersDesignation}
					<!-- The file nothing recognised. A refusal that offers the repair rather than
					     stating the problem: the user's next step is naming three columns, and the
					     screen that does it is one tap away. -->
					<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
						<p class="text-sm font-semibold text-zinc-900">{m.import_columns_offer()}</p>
						<!--
							Not on the correction path: « Ce relevé n'est pas reconnu » is false there. The
							statement IS recognised, and that is precisely why the user is here. The block
							above already says what this upload is for.
						-->
						{#if !data.correction}
							<p class="mt-1 text-xs text-zinc-500">{m.import_columns_offer_explanation()}</p>
						{/if}
						<Button type="button" class="mt-3" onclick={designateColumns}>
							{m.import_columns_offer()}
						</Button>
					</div>
				{/if}

				<!-- `busyLabel` reuses the designation screen's « Import en cours… »: the same action, in
				     its course, so one verb for it on both screens. -->
				<Button
					type="submit"
					variant={offersDesignation ? 'secondary' : 'primary'}
					loading={uploading}
					busyLabel={m.import_columns_submitting()}
					class="justify-self-end"
				>
					{m.import_submit()}
				</Button>
			</form>
		</div>

		<!-- Above the summary, because it qualifies it: the counts below are true and the memorisation
		     they were produced under did not happen. `warning` rather than `error`: nothing failed
		     that the user asked for, the import landed, and only the convenience attached to it was
		     declined. -->
		{#if capReached}
			<!--
			#326. The cap is REFUSED rather than evicted, so without a way to free a row it is a
			permanent block: a user at the maximum can never import a new bank again. The refusal
			said so and named no screen, no issue and no next step — `store.ts` claimed otherwise in
			a comment for a whole release. The action snippet is the one the bulk-tag banner already
			uses; the destination is the list that now exists.
			-->
			<AlertBanner variant="warning">
				{m.import_columns_cap_reached()}
				{#snippet action()}
					<a
						href="{resolve('/settings')}?view=data#column-mappings"
						class="shrink-0 self-center font-semibold text-amber-900 underline underline-offset-2"
					>
						{m.import_columns_cap_reached_action()}
					</a>
				{/snippet}
			</AlertBanner>
		{/if}

		{@render replaceOutcome()}

		{#if importResult}
			<div class="rounded-lg border border-zinc-200 bg-white p-5">
				<div
					class="flex flex-col gap-3 border-b border-zinc-200 pb-4 md:flex-row md:items-start md:justify-between"
				>
					<div>
						<h2 class="text-lg font-bold">{m.import_summary_heading()}</h2>
						{#if importResult.fileName}
							<p class="mt-1 text-sm text-zinc-500">
								{m.import_summary_file({ name: importResult.fileName })}
							</p>
						{/if}
						<!--
						WHERE THE ROWS WENT, said once, on the screen that just put them there.

						The user chose this account two steps earlier and has had no confirmation since;
						a summary that names the file and not the destination answers the smaller half of
						« did that work ». Absent rather than « aucun » when the name could not be
						resolved, for the same reason the /imports pill is absent: silence is honest and
						a placeholder is a claim.
						-->
						{#if importResult.accountName}
							<p class="mt-1 text-sm text-zinc-500">
								{m.imports_success_into_account({
									count: importResult.importedRows,
									account: importResult.accountName
								})}
							</p>
						{/if}
						{@render keptSign('mt-1 text-sm text-zinc-500')}
						<!--
							WHAT THE IMPORT MEMORISED, said on the surface that reports what the import did.

							MOVED HERE FROM THE DESIGNATION SCREEN, and the move is the whole of the
							memorisation split. That screen carried this sentence and its opt-out link as one
							86 px block in state 2, which is the state with the least room, and the Date row's
							reading line needed 18 of the 25 px of air the body had. The sentence is the half
							that can move: it is a DISCLOSURE, and a disclosure is not owed before the act.
							The opt-out LINK stayed behind, because a consent must be in reach before the
							write and this surface is after it.

							Drawn from `rememberedMapping` and from nothing else. A user who pressed « Ne pas
							mémoriser » is not told their columns will be reused, which would be a false claim
							on the one screen whose job is reporting what happened. The automatic path sets
							the field false as a fact rather than a default: it uses a correspondance and
							never creates one.

							DRAWN TWICE, like every other line in this panel, because this page renders the
							summary once per chrome. `cap-reached.svelte.spec.ts` records what that costs:
							a notice added to one chrome and not the other is invisible to any test that does
							not choose between them. `remember-disclosure.svelte.spec.ts` asserts both, and
							uses DOM order as the discriminator for the same reason that one does.
						-->
						{#if importResult.rememberedMapping}
							<p class="mt-1 text-sm text-zinc-500">{m.import_columns_remember_sentence()}</p>
						{/if}
						<!--
							PLATE 7L'S DISCLOSURE. Zinc-500, one line, no glyph, no control, no chevron: it
							states a proof and must never read as a question. `dateOrderDisclosureLine` is
							null for the ordinary proven or defaulted import, so this renders on the minority
							of statements whose date order nobody but a human could settle.

							#619's overruled line takes this same slot and treatment, built to a private
							Claude Design canvas. DEVIATION from that canvas, measured in a browser: it drew
							the line on two lines at 390, and the ruled sentence wraps to THREE in this card's
							width at text-sm. Kept as ruled (string and treatment are both ruled, and three
							lines is under the four AGENTS.md sets); flagged to the controller.
						-->
						{#if dateOrderDisclosureLine}
							<p class="mt-1 text-sm text-zinc-500">{dateOrderDisclosureLine}</p>
						{/if}
						<!--
							REMOVED, #485: the notice this space held said the file named several accounts
							and every row went into one anyway. #485 moves that question before the write —
							`AccountColumnDialog` above answers it — so a SUCCESSFUL import reaching this
							markup has either never carried the signal, or already had it answered "not an
							account" a moment ago. Showing the notice in that surviving case would contradict
							the answer just given rather than inform anyone of something new. See
							`importSummary.ts`'s removal comment on `multiAccountFile` for the full reasoning.
						-->
					</div>
					{#if importResult.profile}
						<span class="w-fit rounded-md border border-zinc-200 px-3 py-1 text-sm font-medium">
							{importProfileLabel(importResult.profile)}
						</span>
					{/if}
				</div>

				{#if importResult.fileLevelRefusals > 0}
					<!-- #1273: red for the title only; what to do is read in ink, like `AlertBanner`. -->
					<div class="mt-4 rounded-xl border border-rose-300 bg-surface p-4">
						<p class="text-sm font-semibold text-rose-700">{m.import_summary_refused_heading()}</p>
						<p class="mt-1 text-sm text-ink">{m.import_summary_refused_description()}</p>
						<ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
							{#each fileLevelDetails as detail (detail.key)}
								<li>{refusalLabel(detail.fact)}</li>
							{/each}
						</ul>
					</div>
				{/if}

				<p class="mt-4 text-sm text-zinc-600">{rowsReadLine}</p>

				<!--
					Suppressed, not zeroed. Every one of these five is necessarily 0 when the file was
					refused whole, and a row of zeroes reads as a finding about the user's rows: « Lignes
					invalides : 0 » is how a reader concludes nothing was wrong with a file that imported
					nothing. The rows are accounted for by the sentence above and diagnosed by the block
					above that, which is the part of this panel that was already doing the work.
				-->
				{#if !refusedWhole}
					<div
						class="mt-3 grid gap-3 md:grid-cols-3 lg:grid-cols-5"
						data-testid="import-summary-figures"
					>
						<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
							<p class="text-xs text-zinc-500 uppercase">{m.import_stat_imported()}</p>
							<!--
								Gated for the same reason the refusal count below it is: a colour on a summary
								figure is a verdict about that figure, and zero is the one value where no
								verdict is available. « Importées 0 » in emerald is the headline fact of a
								failed import, drawn as good news.
							-->
							<p
								class="mt-1 text-xl font-semibold"
								class:text-emerald-700={importResult.importedRows > 0}
							>
								{importResult.importedRows}
							</p>
						</div>
						<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
							<p class="text-xs text-zinc-500 uppercase">{m.import_stat_duplicates()}</p>
							<p
								class="mt-1 text-xl font-semibold"
								class:text-amber-600={importResult.duplicateRows > 0}
							>
								{importResult.duplicateRows}
							</p>
						</div>
						<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
							<p class="text-xs text-zinc-500 uppercase">{m.import_stat_invalid()}</p>
							<!--
								Gated, like the mobile chrome forty lines below, which always was. Hardcoded
								rose painted « Lignes invalides 0 » — the best news this panel carries — in
								the colour it uses for a refusal, beside a red banner.
							-->
							<p
								class="mt-1 text-xl font-semibold"
								class:text-rose-700={importResult.invalidRows > 0}
							>
								{importResult.invalidRows}
							</p>
						</div>
						<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
							<p class="text-xs text-zinc-500 uppercase">{m.import_stat_total_debit()}</p>
							<p class="mt-1 text-xl font-semibold">
								{formatCents(importResult.totalDebitCents, undefined, importResult.denomination)}
							</p>
						</div>
						<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
							<p class="text-xs text-zinc-500 uppercase">{m.import_stat_total_credit()}</p>
							<p class="mt-1 text-xl font-semibold">
								{formatCents(importResult.totalCreditCents, undefined, importResult.denomination)}
							</p>
						</div>
					</div>
				{/if}

				{#if autoCategorizedLine}
					<p class="mt-3 text-sm text-zinc-600">{autoCategorizedLine}</p>
				{/if}
				{#if mirrorLine}
					<p class="mt-3 text-sm text-zinc-600">{mirrorLine}</p>
				{/if}
				{#each otherCurrencyLines as line (line)}
					<p class="mt-3 text-sm text-zinc-600">{line}</p>
				{/each}

				{#if importResult.period}
					<p class="mt-4 text-sm text-zinc-600">
						{m.import_period({
							from: importResult.period.from ?? 'n/a',
							to: importResult.period.to ?? 'n/a'
						})}
					</p>
				{/if}

				{#if rowLevelGroups.length > 0}
					<section class="mt-6 border-t border-zinc-200 pt-5">
						<div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
							<div>
								<h3 class="font-semibold">{m.import_invalid_heading()}</h3>
								<p class="mt-1 text-sm text-zinc-600">
									{m.import_invalid_description()}
								</p>
							</div>
							<CopyButton value={errorReport} label={m.import_copy_error_report()} />
						</div>

						<div class="mt-4 overflow-x-auto rounded-xl border border-zinc-200">
							<table class="w-full min-w-[760px] text-left text-sm">
								<thead class={tableHead}>
									<tr>
										<th class="px-3 py-2">{m.import_invalid_table_line()}</th>
										<th class="px-3 py-2">{m.import_invalid_table_reason()}</th>
										<th class="px-3 py-2">{m.import_invalid_table_field()}</th>
										<th class="px-3 py-2">{m.import_invalid_table_preview()}</th>
									</tr>
								</thead>
								<tbody>
									<!--
									One row per REASON, not per line. Twenty-five rows carrying one sentence
									twenty-five times pushed the offer to designate the columns off the fold,
									which is the action the reader needed. A group of one renders exactly as
									it always did — same line number, same preview, no disclosure — so the
									ordinary single-refusal case is untouched.
									-->
									{#each rowLevelGroups as group (group.key)}
										<tr class="border-t border-zinc-100">
											<td class="px-3 py-2 font-medium">
												{#if group.count === 1}
													{scopeLabel(group.head.scope)}
												{:else}
													{m.import_invalid_group_lines({ count: group.count })}
												{/if}
											</td>
											<td class="px-3 py-2 text-rose-700">{refusalLabel(group.head.fact)}</td>
											<td class="px-3 py-2">
												{group.head.field ? fieldLabel(group.head.field) : ''}
											</td>
											<td class="px-3 py-2 text-zinc-600">
												{#if group.count === 1}
													{group.head.preview}
												{:else}
													<!--
													A native <details>. The referential has no disclosure brique and
													#332 is the issue that decides what the table ones become, so
													inventing a fourth here would define a shared component from the
													rarest case — the ordering that issue exists to prevent.
													-->
													<details class="group/reveal">
														<summary
															class="cursor-pointer list-none text-zinc-700 underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
														>
															{m.import_invalid_group_reveal({ count: group.count })}
														</summary>
														<ul class="mt-2 space-y-1">
															{#each group.rows as row (row.key)}
																<li class="flex gap-2">
																	<span class="shrink-0 font-medium text-zinc-500">
																		{scopeLabel(row.scope)}
																	</span>
																	<span>{row.preview}</span>
																</li>
															{/each}
														</ul>
													</details>
												{/if}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>

						{#if importResult.hiddenInvalidRowsCount > 0}
							<p class="mt-3 text-sm text-zinc-600">
								{m.import_hidden_errors({ count: importResult.hiddenInvalidRowsCount })}
							</p>
						{/if}

						{#if carriedImport?.canRevisit}
							<!--
							Plate §1q table B: the ONE addition to the invalid-rows screen. It reopens the
							designation screen « en état 2, désignations intactes », so a user whose amount
							column was wrong corrects one row instead of redoing the import. A TapLink, not a
							Button: the primary here is still « Voir les transactions ».
						-->
							<TapLink class="mt-4" onclick={() => goto(resolve('/import/columns'))}>
								{m.import_columns_revisit()}
							</TapLink>
						{/if}
					</section>
				{/if}

				<Button href="/transactions" class="mt-5">
					{m.import_view_transactions()}
				</Button>
			</div>
		{/if}
	</section>

	<!-- ============ MOBILE (<lg) ============ -->
	<section
		class="mx-auto max-w-7xl space-y-6 lg:hidden"
		style:display={showAccountStep ? 'none' : undefined}
	>
		<div class="flex flex-col items-start">
			<BackLink href={resolve('/')} label={m.nav_dashboard()} />
			<h1 class="mt-2 text-2xl font-bold">{m.import_heading()}</h1>
			<p class="mt-1 text-sm text-zinc-500">{m.import_description()}</p>
		</div>

		<div class="rounded-xl bg-zinc-50 p-4 text-xs text-zinc-500">
			<span class="font-medium text-zinc-700">{m.import_supported_formats()}</span>
			<br />
			<span class="font-medium text-zinc-700">{m.import_supported_profiles_label()}</span>
			{m.import_supported_profiles_list()}
		</div>

		<form class="grid gap-4" method="POST" enctype="multipart/form-data" use:enhance={submitUpload}>
			{@render correctionNotice()}
			{#if showRefusal && !refusalAsks}
				<AlertBanner variant="error">{formError}</AlertBanner>
			{/if}
			<FileDropZone
				name="csvFile"
				accept={IMPORT_ACCEPT}
				label={m.import_file_label()}
				bind:files={csvFiles}
				chooseLabel={m.common_file_dropzone_choose()}
				noFileLabel={m.common_file_dropzone_no_file()}
			/>

			{#if showRefusal && refusalAsks}
				<AlertBanner variant="error">{formError}</AlertBanner>
			{/if}

			{#if offersAccountChoice && accountOffer}
				<!--
					The same question at 390. Its own `panelId`, because two elements answering to one
					`aria-controls` is a duplicate id in the document, which is this host's hazard
					rather than the component's. The STATE is shared, so an answer survives a rotation.

					No hint on the row. The banner directly above is the refusal and carries the reason; a
					provenance line repeating it would say one thing twice, in the one place a user is
					already being told that something went wrong.

					`allowCreate` in the currency-refusal state only (#741), as at 1280.
				-->
				<div class="relative min-w-0" data-testid="import-account-question">
					<AccountRow
						state={accountRowState}
						value={chosenAccount?.name}
						hint={accountRowHint}
						expanded={accountPanelOpen}
						panelId="import-account-panel-mobile"
						onOpen={toggleAccountPanel}
					/>
					<AccountPicker
						open={accountPanelOpen}
						options={shownAccountOptions}
						selectedId={chosenAccountId}
						panelId="import-account-panel-mobile"
						initialFocus={accountPanelFocus}
						allowCreate={offersCreate}
						{declaredCurrency}
						onChoose={chooseAccount}
						onClose={closeAccountPanel}
						onCreate={openCreateSheet}
					/>
					<!-- The answer rides the ordinary submit. Rendered only while the offer is current, so
					     an id chosen for one file can never be posted with another. -->
					<input type="hidden" name="accountId" value={chosenAccountId ?? ''} />
				</div>
			{/if}

			{#if offersReading && readingFile}
				<!-- The same question at 390. `sheet`: this is the mobile mount, matching every other
				     picker on this screen. The STATE is shared with the 1280 mount, so an answer
				     survives a rotation. -->
				<div class="relative" data-testid="import-reading-question">
					<button
						type="button"
						class="flex h-[68px] w-full items-center gap-3 rounded-xl bg-white px-4
							text-left transition-colors
							active:bg-zinc-100 lg:h-[56px] lg:hover:bg-zinc-50
							{readingPanelOpen ? 'bg-zinc-100' : ''}
							focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-zinc-400 focus-visible:outline-none"
						aria-haspopup="listbox"
						aria-expanded={readingPanelOpen}
						onclick={toggleReadingPanel}
					>
						<span class="flex min-w-0 flex-1 flex-col gap-1 lg:gap-0.5">
							<span class="truncate text-[13.5px] font-semibold text-zinc-900">
								{m.import_datesheet_title()}
							</span>
							{#if readingRowLine}
								<span class="truncate text-[11.5px] text-zinc-500">{readingRowLine}</span>
							{/if}
						</span>
						<svg
							class="size-4 shrink-0 text-zinc-400 transition-transform {readingPanelOpen
								? 'rotate-180'
								: ''}"
							viewBox="0 0 16 16"
							fill="none"
							aria-hidden="true"
						>
							<path
								d="M4 6l4 4 4-4"
								stroke="currentColor"
								stroke-width="1.5"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						</svg>
					</button>
					<ColumnPicker
						open={readingPanelOpen}
						variant="sheet"
						role="date"
						file={readingFile}
						assignment={readingAssignment}
						step="reading"
						dateReading={readingCardPairs}
						onChooseReading={chooseReading}
						onClose={closeReadingPanel}
					/>
					<!-- Posted only once a card is chosen: see the desktop mount's comment. -->
					{#if chosenDateOrder}
						<input type="hidden" name="dateOrder" value={chosenDateOrder} />
					{/if}
				</div>
			{/if}

			<!-- #485. NO fallback value, like `dateOrder` above: see the desktop mount's comment. -->
			{#if offersAccountColumn && liveAccountColumnAnswer}
				<input type="hidden" name="accountColumnAnswer" value={liveAccountColumnAnswer} />
			{/if}
			{@render keptAnswerInputs()}

			{#if offersDesignation}
				<!-- The file nothing recognised. A refusal that offers the repair rather than
				     stating the problem: the user's next step is naming three columns, and the
				     screen that does it is one tap away. -->
				<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
					<p class="text-sm font-semibold text-zinc-900">{m.import_columns_offer()}</p>
					<!--
							Not on the correction path: « Ce relevé n'est pas reconnu » is false there. The
							statement IS recognised, and that is precisely why the user is here. The block
							above already says what this upload is for.
						-->
					{#if !data.correction}
						<p class="mt-1 text-xs text-zinc-500">{m.import_columns_offer_explanation()}</p>
					{/if}
					<Button type="button" class="mt-3" onclick={designateColumns}>
						{m.import_columns_offer()}
					</Button>
				</div>
			{/if}

			<Button
				type="submit"
				variant={offersDesignation ? 'secondary' : 'primary'}
				loading={uploading}
				busyLabel={m.import_columns_submitting()}
				class="h-11 w-full !rounded-xl"
			>
				{m.import_submit()}
			</Button>
		</form>

		<!-- Same placement and same reason as the desktop chrome: it qualifies the counts below it. -->
		{#if capReached}
			<!--
			#326. The cap is REFUSED rather than evicted, so without a way to free a row it is a
			permanent block: a user at the maximum can never import a new bank again. The refusal
			said so and named no screen, no issue and no next step — `store.ts` claimed otherwise in
			a comment for a whole release. The action snippet is the one the bulk-tag banner already
			uses; the destination is the list that now exists.
			-->
			<AlertBanner variant="warning">
				{m.import_columns_cap_reached()}
				{#snippet action()}
					<a
						href="{resolve('/settings')}?view=data#column-mappings"
						class="shrink-0 self-center font-semibold text-amber-900 underline underline-offset-2"
					>
						{m.import_columns_cap_reached_action()}
					</a>
				{/snippet}
			</AlertBanner>
		{/if}

		{@render replaceOutcome()}

		{#if importResult}
			<div class="{cardBase} p-5">
				<div class="flex items-start justify-between gap-3">
					<div>
						<h2 class="font-sans text-xs font-semibold tracking-wide text-zinc-500 uppercase">
							{m.import_summary_heading()}
						</h2>
						{#if importResult.fileName}
							<p class="mt-1 text-sm font-medium break-all text-zinc-900">
								{importResult.fileName}
							</p>
						{/if}
						{#if importResult.accountName}
							<p class="mt-1 text-xs text-zinc-500">
								{m.imports_success_into_account({
									count: importResult.importedRows,
									account: importResult.accountName
								})}
							</p>
						{/if}
						{@render keptSign('mt-1 text-xs text-zinc-500')}
						<!-- The mobile chrome's copy. See the desktop block above for why it is drawn twice. -->
						{#if importResult.rememberedMapping}
							<p class="mt-1 text-sm text-zinc-500">{m.import_columns_remember_sentence()}</p>
						{/if}
						{#if dateOrderDisclosureLine}
							<p class="mt-1 text-sm text-zinc-500">{dateOrderDisclosureLine}</p>
						{/if}
						<!-- REMOVED, #485. See the desktop block above for why. -->
					</div>
					{#if importResult.profile}
						<span class="shrink-0">
							<Badge tone="neutral">{importProfileLabel(importResult.profile)}</Badge>
						</span>
					{/if}
				</div>

				{#if importResult.fileLevelRefusals > 0}
					<div class="mt-3 rounded-xl border border-rose-300 bg-surface p-3">
						<p class="text-sm font-semibold text-rose-700">{m.import_summary_refused_heading()}</p>
						<p class="mt-1 text-xs text-ink">{m.import_summary_refused_description()}</p>
						<ul class="mt-2 list-disc space-y-1 pl-4 text-xs text-ink">
							{#each fileLevelDetails as detail (detail.key)}
								<li>{refusalLabel(detail.fact)}</li>
							{/each}
						</ul>
					</div>
				{/if}

				<p class="mt-3 text-sm text-zinc-600">{rowsReadLine}</p>

				{#if !refusedWhole}
					<div class="mt-3 grid grid-cols-2 gap-3" data-testid="import-summary-figures">
						<div class="rounded-xl bg-zinc-50 p-3">
							<p class="text-[11px] text-zinc-500 uppercase">{m.import_stat_imported()}</p>
							<p
								class="mt-1 text-lg font-bold"
								class:text-emerald-700={importResult.importedRows > 0}
							>
								{importResult.importedRows}
							</p>
						</div>
						<div class="rounded-xl bg-zinc-50 p-3">
							<p class="text-[11px] text-zinc-500 uppercase">{m.import_stat_duplicates()}</p>
							<p
								class="mt-1 text-lg font-bold"
								class:text-amber-600={importResult.duplicateRows > 0}
							>
								{importResult.duplicateRows}
							</p>
						</div>
						<div class="rounded-xl bg-zinc-50 p-3">
							<p class="text-[11px] text-zinc-500 uppercase">{m.import_stat_invalid()}</p>
							<p class="mt-1 text-lg font-bold" class:text-rose-700={importResult.invalidRows > 0}>
								{importResult.invalidRows}
							</p>
						</div>
						<div class="rounded-xl bg-zinc-50 p-3">
							<p class="text-[11px] text-zinc-500 uppercase">{m.import_stat_total_debit()}</p>
							<p class="mt-1 text-lg font-bold">
								{formatCents(importResult.totalDebitCents, undefined, importResult.denomination)}
							</p>
						</div>
						<div class="rounded-xl bg-zinc-50 p-3">
							<p class="text-[11px] text-zinc-500 uppercase">{m.import_stat_total_credit()}</p>
							<p class="mt-1 text-lg font-bold">
								{formatCents(importResult.totalCreditCents, undefined, importResult.denomination)}
							</p>
						</div>
					</div>
				{/if}

				{#if autoCategorizedLine}
					<p class="mt-3 text-xs text-zinc-600">{autoCategorizedLine}</p>
				{/if}
				{#if mirrorLine}
					<p class="mt-3 text-xs text-zinc-600">{mirrorLine}</p>
				{/if}
				{#each otherCurrencyLines as line (line)}
					<p class="mt-3 text-xs text-zinc-600">{line}</p>
				{/each}

				{#if importResult.period}
					<p class="mt-4 text-xs text-zinc-500">
						{m.import_period({
							from: importResult.period.from ?? 'n/a',
							to: importResult.period.to ?? 'n/a'
						})}
					</p>
				{/if}

				<Button href="/transactions" class="mt-5 flex h-11 w-full">
					{m.import_view_transactions()}
				</Button>
			</div>

			{#if rowLevelGroups.length > 0}
				<div class="{cardBase} p-5">
					<div class="flex items-center justify-between gap-3">
						<h3 class="font-bold text-zinc-950">{m.import_invalid_heading()}</h3>
						<CopyButton value={errorReport} label={m.import_copy_error_report()} />
					</div>
					<p class="mt-1 text-sm text-zinc-500">{m.import_invalid_description()}</p>

					<div class="mt-4 space-y-3">
						<!--
						The SAME grouping as the 1280 table, over the same derived value. This list is a
						second copy of one screen rather than a second screen, and collapsing only the
						table left the width where the repetition costs most — eight cards of one
						sentence, on 390 px — exactly as it was. Measured at 390 before this: the offer
						to designate the columns sat above eight identical cards.
						-->
						{#each rowLevelGroups as group (group.key)}
							<div class="rounded-xl border border-zinc-100 bg-zinc-50/60 p-3">
								<p class="text-xs text-zinc-400">
									{#if group.count === 1}
										{m.import_invalid_table_line()}
										{scopeLabel(group.head.scope)}
									{:else}
										{m.import_invalid_group_lines({ count: group.count })}
									{/if}
								</p>
								<p class="mt-0.5 font-semibold text-rose-600">{refusalLabel(group.head.fact)}</p>
								<!-- Both of these are omitted rather than rendered empty: a field prefix with
								     nothing after it, or an empty preview box, each state something the refusal
								     does not say. A header scoped refusal names no field and previews no row. -->
								{#if group.head.field}
									<p class="mt-1 text-xs text-zinc-500">
										{m.import_invalid_field_prefix()}
										{fieldLabel(group.head.field)}
									</p>
								{/if}
								{#if group.count === 1}
									{#if group.head.preview}
										<p
											class="mt-2 rounded-lg bg-zinc-100 px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap text-zinc-600"
										>
											{group.head.preview}
										</p>
									{/if}
								{:else}
									<details class="mt-2">
										<summary
											class="cursor-pointer list-none text-xs text-zinc-600 underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
										>
											{m.import_invalid_group_reveal({ count: group.count })}
										</summary>
										<div class="mt-2 space-y-2">
											{#each group.rows as row (row.key)}
												<p
													class="rounded-lg bg-zinc-100 px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap text-zinc-600"
												>
													<span class="text-zinc-400">{scopeLabel(row.scope)}</span>
													{row.preview}
												</p>
											{/each}
										</div>
									</details>
								{/if}
							</div>
						{/each}
					</div>

					{#if importResult.hiddenInvalidRowsCount > 0}
						<p class="mt-3 text-center text-xs text-zinc-400">
							{m.import_hidden_errors({ count: importResult.hiddenInvalidRowsCount })}
						</p>
					{/if}

					{#if carriedImport?.canRevisit}
						<!--
							Plate §1q table B: the ONE addition to the invalid-rows screen. It reopens the
							designation screen « en état 2, désignations intactes », so a user whose amount
							column was wrong corrects one row instead of redoing the import. A TapLink, not a
							Button: the primary here is still « Voir les transactions ».
						-->
						<TapLink class="mt-4" onclick={() => goto(resolve('/import/columns'))}>
							{m.import_columns_revisit()}
						</TapLink>
					{/if}
				</div>
			{/if}
		{/if}
	</section>
</main>

<!--
	The duplicate-statement question, for both paths that can raise it.

	Outside the two upload sections rather than inside either: this page renders its form twice, one
	chrome per breakpoint, and a dialog rendered per chrome would exist twice with two focus traps.
	The `<form>` here owns nothing but the submit, which `ConfirmDialog`'s primary is; the handler
	assembles the body itself, so the Enter key works and neither mount is involved.
-->
{#if collisionExisting && collisionIncoming}
	<form onsubmit={confirmCollisionImport}>
		<DuplicateStatementDialog
			open={collisionOpen}
			existing={collisionExisting}
			incoming={collisionIncoming}
			importedAt={collisionExisting.createdAt}
			confirming={confirmingCollision}
			error={collisionError}
			{correctionContext}
			onCancel={cancelCollision}
		/>
	</form>
{/if}

<!--
	#485's one offer, outside the two upload sections for the same reason `DuplicateStatementDialog`
	is: one dialog, one focus trap, for a page that renders its form twice. No wrapping `<form>`:
	neither button submits anything itself, both just record the answer and close, and the primary
	submit two forms up is what actually re-posts, carrying the hidden input set above.
-->
<!--
	#741's create sheet, ONCE, outside both upload forms: the sheet carries its own `<form>`, and a
	form inside a form is not HTML; and this page renders its upload form twice, so a sheet per chrome
	would be two focus traps. Mounted only while the refusal that offers it is on screen.

	DEVIATIONS FROM THE CANVAS (a private Claude Design canvas), kept deliberately: the canvas draws
	a bottom sheet at 390 and a 440 px modal with a 12 px radius at 1280; this is the sheet exactly as
	the designation screen already shows it, brique 15's compact variant (a centred card at 390) at
	plate 6h's 340 px at 1280, which `CreateAccountSheet.svelte.spec.ts` pins. Repainting it is a
	referential change for both hosts, not one this state can make for one of them.
-->
{#if offersAccountChoice}
	<CreateAccountSheet
		open={createOpen}
		prefill={accountOffer?.prefillName ||
			(createCurrency ? m.import_account_default_name({ currency: createCurrency }) : '')}
		state={createPhase}
		error={createError}
		errorField={createErrorField}
		currency={createCurrency}
		onSubmit={submitCreate}
		onCancel={cancelCreate}
	/>
{/if}

{#if accountColumnOffer}
	<AccountColumnDialog
		open={accountColumnDialogOpen}
		column={accountColumnOffer.column}
		header={accountColumnOffer.header}
		samples={accountColumnOffer.samples}
		onConfirmAccount={() => chooseAccountColumn('is-account')}
		onDenyAccount={() => chooseAccountColumn('not-account')}
		onClose={closeAccountColumnDialog}
	/>
{/if}

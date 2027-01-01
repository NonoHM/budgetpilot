import { layersByRole, storedAmountSign, storedLayers } from '$lib/server/import/mapping/layers';
import type { AmountSign } from '$lib/domain/amountSign';
import { fail, type Actions } from '@sveltejs/kit';
import { EVENT } from '$lib/server/logging/names';
import { log } from '$lib/server/logging';
import * as m from '$lib/paraglide/messages';
import { isUploadedFile } from '$lib/server/uploadedFile';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import {
	fileDimensionRefusal,
	importHeaderCells,
	parseCsvTransactionRows
} from '$lib/server/import/csv';
import {
	designationFactsAsDetected,
	designationFactsAsRemembered,
	designationRowFacts
} from '$lib/server/import/designationFacts';
import { headerRowVerdict } from '$lib/server/import/headerRowVerdict';
import { normalizeParsedRows } from '$lib/server/import/utils/csv';
import { refusalCellValue } from '$lib/server/import/utils/safety';
import { applyColumnMapping } from '$lib/server/import/mapping/apply';
import { currencyColumnsToAsk } from '$lib/server/import/headerlessCurrency';
import { columnProposals } from '$lib/server/import/columnProposals';
import { readColumnMapping, recordColumnMappingUse } from '$lib/server/import/mapping/store';
import { correctionMatchesFile, designationAssignment } from '$lib/server/import/mapping/recap';
import { adoptStatementFragment, decideAutoAccount } from '$lib/server/import/autoAccount';
import { rememberAnsweredAccount } from '$lib/server/import/accountMemory';
import { answerKeyFor, keptAnswers, readBoundAnswers } from '$lib/server/import/answerBinding';
import { ImportFileError, isSupportedImportFile, readImportFile } from '$lib/server/import/file';
import { importFileMaxBytes } from '$lib/server/import/resourceBounds';
import { PROFILE_READS_AMOUNT_PAIR } from '$lib/server/import/splitAmount';
import {
	designationCanHelp,
	emptyParseFacts,
	splitAmountFact
} from '$lib/server/import/offerFacts';
import { resolveImportOffer } from '$lib/server/import/offerPrecedence';
import { fileCurrencyRefusal, mixesWith } from '$lib/server/import/declaredCurrency';
import { accountDenominationFor } from '$lib/server/import/currencyDeclaration';
import { DEFAULT_DENOMINATION, DEFAULT_EXPONENT, type Denomination } from '$lib/domain/money';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { isImportRateLimited, recordImportAttempt } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import {
	buildInvalidRowDetails,
	getHiddenInvalidRowsCount,
	otherCurrencyRows,
	withoutOtherCurrency,
	type ImportInvalidRowDetail
} from '$lib/server/import/invalidRowDetails';
// Re-exported: this type was declared here and `page.server.spec.ts` names it from this module.
export type { ImportInvalidRowDetail } from '$lib/server/import/invalidRowDetails';
import { resolveImportBucketAccountBySource } from '$lib/server/import/persist';
import { writeImport } from '$lib/server/import/writeImport';
import { importFileErrorLabel, statementTooLarge } from '$lib/i18n/importFileErrorLabel';
import { describeIncomingBatch, findCollidingBatch } from '$lib/server/import/collision';
import { withoutStoredExportRows } from '$lib/server/import/storedExportRows';
import { buildAccountOffer, type AccountOffer } from '$lib/server/import/accountOffer';
import { resolveProfile } from '$lib/server/import/registry';
import type { ParsedCsvRow } from '$lib/server/import/types';
import { emptyParseHeadline, refusalLabel } from '$lib/i18n/refusalLabel';
import { isSamplePadding } from '$lib/domain/columnDesignation';
import type { PageServerLoad } from './$types';
import { readAccountDisplayName } from '$lib/server/accounts/service';
import { lockedRowsOf } from '$lib/server/accounts/statementLock';
import { IMPORTED_COUNT_SELECT, importedCountOf } from '$lib/server/import/importedCount';
import type { ImportSummaryResult } from '$lib/domain/importSummary';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { prefilledAccountId } from '$lib/import/accountHint';

/**
 * Sources an import CSV row can land on, based on the auto-detected profile (see
 * getImportSource below). The exact one is only known after the file is uploaded and its
 * profile detected, so the selector's visibility can't be decided from a single source.
 */

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	// `?correct=<id>&batch=<id>` arrives from « Modifier les colonnes » on the recap.
	//
	// Both are resolved against THIS user before either is echoed into the form, and the PAIRING is
	// resolved too: the batch must be one this user owns AND one that was read through the
	// correspondance it claims. Two ids from the address bar decide which designation reopens and
	// which import a later request deletes, so an unrelated batch id must not be able to ride along
	// to the delete on the strength of a correspondance id that is genuinely the user's.
	const correctParam = url.searchParams.get('correct');
	const batchParam = url.searchParams.get('batch');
	const correcting = correctParam
		? await prisma.columnMapping.findFirst({
				where: { id: correctParam, userId: user.id },
				select: { id: true }
			})
		: null;
	// The batch is resolved SEPARATELY and may come back null while the correspondance resolves. A
	// link from before this shipped, or one whose batch has since been deleted, must still reopen
	// the designation screen: falling through to an ordinary import would read the file through the
	// very correspondance the user has just declared wrong, which is the defect this path exists to
	// prevent. It simply replaces nothing, which is exactly the behaviour that shipped before.
	const correctingBatch =
		correcting && batchParam
			? await prisma.importBatch.findFirst({
					where: { id: batchParam, userId: user.id, columnMappingId: correcting.id },
					// `createdAt` so the CONTROL can name what it destroys. « Supprimer l'ancien import »
					// names nothing once a user holds several, and this flow produces two imports of one
					// statement minutes apart as its ordinary shape. The same discriminant the delete
					// confirmation and the withheld retraction already use, so all three name one import
					// identically rather than describing it three ways.
					// The imported count so the destructive confirmation of Planche 5c can say what it
					// removes. The primary's own count is the NEW file's rows and this is the OLD
					// import's: two different numbers, and the confirmation names both because that is
					// what a confirmation for a compound act owes its reader.
					//
					// ASVS 5.0 v5.0.0-2.2.1: the widening is a SELECTED COLUMN and not a widened where
					// clause. The lookup is still scoped by `userId` and by `columnMappingId`, so this
					// reads one more field of a batch the caller already owns.
					//
					// The rows FILED under the batch, not the stored counter (D3, `importedCount.ts`): this
					// number is what the delete destroys, and a counter at 0 over filed rows would make a
					// destructive confirmation understate its own cost.
					select: { id: true, createdAt: true, fileName: true, ...IMPORTED_COUNT_SELECT }
				})
			: null;
	// Both fall through rather than refuse, so the line is the only trace of an id that did not
	// resolve; the batch is looked up only once the correspondance resolved (L4a).
	if (correctParam && !correcting) logReferenceRefused(user.id, 'column_mapping');
	else if (correcting && batchParam && !correctingBatch) {
		logReferenceRefused(user.id, 'import_batch');
	}
	// What the replacement destroys BEYOND the rows, so the control can name it and can stay SILENT
	// when there is nothing to name. A warning about a loss that cannot occur is discounted every
	// time after, and then it is not read on the one run where it was true, so the app answers the
	// question rather than hedging it.
	//
	// Counted rather than fetched: only the presence of any of them decides the sentence, and a
	// count is what the index on `importBatchId` already serves.
	const userWorkCount = correctingBatch
		? await prisma.transaction.count({
				where: {
					userId: user.id,
					importBatchId: correctingBatch.id,
					OR: [
						{ splits: { some: {} } },
						{ tags: { some: {} } },
						{ receipts: { some: {} } },
						{ memberNote: { not: null } }
					]
				}
			})
		: 0;
	const lockedRows = correctingBatch ? await lockedRowsOf(user.id, correctingBatch.id) : 0;
	return {
		correction: correcting
			? {
					mappingId: correcting.id,
					// #1305: a closed set, so the address bar can only name a step that exists.
					step: url.searchParams.get('step') === 'sign' ? ('sign' as const) : null,
					batchId: correctingBatch?.id ?? null,
					// Formatted on the page, where the negotiated locale is known. Null exactly when
					// `batchId` is, so the label and the control appear and disappear together.
					replacedAt: correctingBatch?.createdAt.toISOString() ?? null,
					// #1305: the file to choose again, named on the notice (null on a legacy batch).
					fileName: correctingBatch?.fileName ?? null,
					replacedRows: correctingBatch ? importedCountOf(correctingBatch) : 0,
					hasUserWork: userWorkCount > 0,
					lockedRows
				}
			: null
	};
};

/**
 * The account offer, in the shape that survives the wire.
 *
 * `rememberedAt` leaves as an ISO string rather than a `Date`, and the formatting happens on the
 * page: the negotiated locale is known there, and this repository has one expensive instance of a
 * module reaching for an ambient locale on the server. `namedAt` on this same payload already
 * follows the convention.
 */
async function accountOfferPayload(
	userId: string,
	rows: ParsedCsvRow[],
	hasHeaderRow: boolean,
	/** #1208: the uploaded file's name, which may propose the account. */
	fileName: string,
	source?: string
) {
	return accountOfferFrom(
		await buildAccountOffer({ userId, rows, source, hasHeaderRow, fileName })
	);
}

/**
 * The serialisable half of an offer, split out because two callers now hold one.
 *
 * The designation branches build the offer here; the auto path's account question is handed one
 * that `decideAutoAccount` already built to make its own decision. Rebuilding it there would run
 * the resolver twice and give the screen a second answer that nothing keeps equal to the first.
 */
function accountOfferFrom(offer: AccountOffer) {
	return {
		options: offer.options,
		resolution: offer.resolution,
		prefillName: offer.prefillName,
		memory: offer.memory && {
			useCount: offer.memory.useCount,
			rememberedAt: offer.memory.rememberedAt.toISOString()
		},
		// Nobody has chosen yet on the way in. The screen derives its prefill from `resolution`.
		chosenId: null
	};
}

/**
 * Is this file in euros although no column says it? Read from the header and not from the profile,
 * since a remembered column choice reads the same file as `mapped` (#1738). Several formats share the
 * `csv` account, which a member who counts in dollars has in dollars, so such a file is compared with
 * its destination as if it declared them.
 *
 * Banque Populaire keeps its accounts in euros. An export of this app from before its currency column
 * is in euros too, unless the account is known: a bank could already be synced in dollars, so the
 * account that the file names, or that the member chose, says the currency.
 */
function inEurosByFormat(
	headers: string[],
	declared: ReadonlyArray<string | undefined>,
	accountKnown: boolean
): boolean {
	if (declared.some(Boolean)) return false;
	const format = resolveProfile(headers, 'auto')?.profile;
	return format === 'banque-populaire' || (format === 'maison' && !accountKnown);
}

/**
 * The currency « Nouveau compte » creates the account in (#1560): the one the next press would ask
 * for were the account created in the member's, so the created account is never refused. Null when
 * theirs is accepted: nothing declared, or theirs among the codes (its rows import and the others
 * are listed, #1454). Read through `fileCurrencyRefusal`, the comparison the currency
 * rung itself makes, and resolved against the endpoint's allow list.
 */
function createCurrencyFor(
	declared: ReadonlyArray<string | undefined>,
	base: Denomination
): string | null {
	const refused = fileCurrencyRefusal(declared, base);
	return refused ? (accountDenominationFor(refused.declared)?.currency ?? null) : null;
}

/**
 * M1 (contradiction pass): the memory pre-fills only an account the file can land in. A remembered
 * account in a currency the file's own declaration contradicts would be posted on the next press
 * and refused (#600), so the question is asked unanswered instead, as if nothing were remembered.
 * `fileCurrencyRefusal` is the one comparison the currency rung itself makes.
 */
function withoutRefusedMemory(
	offer: AccountOffer,
	declared: ReadonlyArray<string | undefined>
): AccountOffer {
	const resolution = offer.resolution;
	// #1370: the only-account prefill is a prefill too, and is withdrawn the same way.
	const prefilled = prefilledAccountId(resolution);
	if (prefilled === null) return offer;
	const account = offer.options.find((option) => option.id === prefilled);
	if (!account || fileCurrencyRefusal(declared, account) === null) return offer;
	return {
		...offer,
		resolution: {
			rank: 3,
			kind: 'unknown',
			fileNamesAccount: resolution.rank === 3 && resolution.kind === 'remembered'
		},
		memory: null
	};
}

export const actions: Actions = {
	default: async ({ locals, request, getClientAddress }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const importFile = formData.get('csvFile');
		if (!isUploadedFile(importFile) || importFile.size === 0) {
			return fail(400, { error: m.import_error_no_file() });
		}

		if (!isSupportedImportFile(importFile.name)) {
			return fail(400, { error: m.import_error_bad_extension() });
		}

		// The reachable denial on this path is a LOOP, not one request: one upload is bounded by the
		// resource ceiling and cheap, and nothing stopped the second. Checked BEFORE the file is read,
		// so a tripped counter costs nothing to answer.
		const importIp = resolveClientAddress({ getClientAddress, request });
		const trip = await isImportRateLimited(user.id, importIp);
		if (trip) {
			logWorkRateLimited('IMPORT', trip, user.id);
			return fail(429, { error: m.import_error_too_many_attempts() });
		}
		await recordImportAttempt(user.id, importIp);

		if (importFile.size > importFileMaxBytes()) {
			return fail(400, {
				error: statementTooLarge(importFile.size, importFileMaxBytes())
			});
		}

		const importData = await readUploadedImportFile(importFile);
		if ('error' in importData) return fail(400, { error: importData.error });
		if (importData.rows.length === 0) {
			return fail(400, { error: m.import_error_empty_file() });
		}
		const categorizationRules = await prisma.categorizationRule.findMany({
			where: { userId: user.id, active: true },
			select: {
				id: true,
				pattern: true,
				targetCategory: true,
				type: true,
				active: true
			},
			orderBy: { createdAt: 'asc' }
		});

		// A mapping this user designated for this exact header shape, if there is one.
		//
		// Resolved HERE rather than inside the parser: `parseCsvTransactions` reaching Prisma is
		// what made it unbundlable and put every profile parser out of a fuzzer's reach. The
		// database stays at the route and the parser stays a pure function of its input.
		//
		// `readColumnMapping` is scoped by `user.id`, always. The fingerprint is derived from a
		// bank's PUBLIC column names, so every user of that bank shares one: a lookup without the
		// owner would read another user's configuration, and that is the designed behaviour of the
		// key rather than a rare collision.
		const headerCells = importHeaderCells(importData.rows);
		const remembered =
			headerCells.length === 0 ? null : await readColumnMapping(user.id, headerCells);
		const verdict = remembered ? applyColumnMapping(remembered, headerCells) : null;

		/**
		 * The correction path: this upload exists to REOPEN a memorised correspondance, not to import.
		 *
		 * Reached from « Modifier les colonnes » on the §3.7 recap. The file is asked for again
		 * because nothing kept it (owner ruling 2), and the screen it reopens is the plate's state 2
		 * « désignations intactes »: the user came to change one row, so the other three arrive
		 * already designated.
		 *
		 * The decision is made BEFORE the parse, and deliberately. Letting the file parse first would
		 * import it through the very mapping the user has just told us is wrong, and the correction
		 * would arrive one bad import too late. The posted id is resolved against this user's own
		 * mappings, never trusted as an id.
		 */
		const correctMappingId = formData.get('correctMappingId');
		const correctBatchId = formData.get('correctBatchId');
		const correcting =
			typeof correctMappingId === 'string' && correctMappingId.length > 0
				? await prisma.columnMapping.findFirst({
						where: { id: correctMappingId, userId: user.id }
					})
				: null;
		// The batch the correction replaces, resolved the same way and against the same pairing the
		// load used. Absent rather than refused when it does not resolve: a correction whose batch
		// cannot be verified still designates, it simply does not replace anything, which is exactly
		// today's behaviour and never a delete taken on a bad id.
		const correctingBatch =
			correcting && typeof correctBatchId === 'string' && correctBatchId.length > 0
				? await prisma.importBatch.findFirst({
						where: { id: correctBatchId, userId: user.id, columnMappingId: correcting.id },
						select: { id: true }
					})
				: null;
		// The same two silent fall-throughs as the load, logged the same way (L4a).
		if (typeof correctMappingId === 'string' && correctMappingId.length > 0 && !correcting) {
			logReferenceRefused(user.id, 'column_mapping');
		} else if (
			correcting &&
			typeof correctBatchId === 'string' &&
			correctBatchId.length > 0 &&
			!correctingBatch
		) {
			logReferenceRefused(user.id, 'import_batch');
		}
		// The wrong file, handed back. Refused rather than designated, and this is not fussiness: the
		// screen would open, the user would designate, and the mapping written would be a NEW one
		// under this file's fingerprint. Correct for the file they picked by mistake, and leaving the
		// correspondance they came to fix exactly where it was, with nothing anywhere saying so.
		if (correcting && !correctionMatchesFile(correcting, headerCells)) {
			return fail(400, { error: m.import_columns_correct_wrong_file() });
		}
		/**
		 * #351: THE SAME GUARD AS THE UPLOAD DOOR, with the one fact this door may read before a
		 * parse. A header-only file used to open the screen on « Importer 0 lignes », and a file over
		 * the row bound opened it too, though the upload door refuses both.
		 *
		 * A refused correction falls through to the ordinary path below, which meets the same fact
		 * first (`parseImportRows` calls `fileDimensionRefusal` before any profile) and answers it the
		 * way the upload door answers that file, before any profile or correspondance reads a column:
		 * the same function this guard just called, so the two cannot disagree.
		 */
		const correctionOpens =
			correcting !== null &&
			designationCanHelp({
				headerCells,
				refusals: [fileDimensionRefusal(importData.rows)?.fact].filter(
					(fact) => fact !== undefined
				),
				columnsDisowned: true
			});
		if (correcting && correctionOpens) {
			return fail(400, {
				designation: {
					// A correction is a remembered mapping, saved under a header row: layer 1 (#1203).
					account: await accountOfferPayload(user.id, importData.rows, true, importFile.name),
					name: importFile.name,
					headers: headerCells,
					// Every per-row fact, for line 1 as headers AND as data (#735): the « Première
					// ligne » switch swaps them in the browser, and `designationRowFacts` is the one
					// definition of both. Detection seeds no column over the remembered ones (#352).
					...designationFactsAsRemembered(
						importData.rows,
						Math.max(0, importData.rows.length - 1),
						importData.signedByFormat
					)
				},
				// Null per role where the remembered column is not in this file. A neighbour picked by
				// proximity would put the money column somewhere plausible and silent.
				correctingAssignment: designationAssignment(correcting, headerCells),
				// #1207: what each remembered role was kept from, through the one reader, so a layer
				// left behind by a writer older than 1.4 reads unknown rather than as a fact.
				correctingLayers: layersByRole(storedLayers(correcting)),
				// #1294: the kept sign answer and the account it was given for, through the one reader.
				// The screen shows it answered only for that account and only where it asks the sign.
				correctingAmountSign: storedAmountSign(correcting),
				// Resolved under the member above; posted back so the save can tell the screen drew it.
				correctingMappingId: correcting.id,
				// Carried into the designation screen, which is the request that will delete. Until
				// this field existed nothing survived the navigation to say the run was a correction
				// at all, which is why the collision guard fired against the very batch the user came
				// to fix.
				//
				// `deleteOldImport` is the user's answer, read from the control's hidden companion.
				//
				// TESTED POSITIVELY FOR 'true', NEVER NEGATIVELY AGAINST 'false', and the difference
				// is a delete. An unchecked box is absent from a submission, which is why the hidden
				// companion exists at all; a hand crafted or truncated request can omit BOTH, and a
				// `!== 'false'` test would then derive CONSENT from silence and destroy an import the
				// user never agreed to lose. This shipped that way for one commit.
				//
				// The two failures are not symmetric, which is what settles the direction. Deriving
				// "keep" from a lost field leaves two imports and a way to repair them; deriving
				// "delete" destroys rows with no undo. That is the same degradation argument
				// `deleteBatch.ts` uses to fix the write-then-delete ordering, applied to a default
				// rather than to a sequence.
				//
				// The control is always rendered when a batch resolved, so the ordinary flow always
				// posts a value and never relies on this default.
				correction: correctingBatch
					? {
							batchId: correctingBatch.id,
							deleteOldImport: formData.get('deleteOldImport') === 'true'
						}
					: null
			});
		}

		// Only `recognised` parses through the mapping. `partial` and `lost` are the plate's states
		// 3b and 3c, which belong to the designation screen: until it exists they fall through to
		// today's behaviour rather than refusing, so a bank that renames a column costs the user
		// exactly what it costs them today and not more.
		const useMapping = verdict?.kind === 'recognised';

		/**
		 * EVERY ANSWER THIS REQUEST CARRIES, read only if it was given for THIS file.
		 *
		 * The page posts each answer the server accepted for the file in hand, keyed by the file's
		 * digest (`answerBinding.ts`). A key that is not this file's drops every answer at once, so
		 * an account chosen for one statement can never file the rows of the next one.
		 */
		const answerKey = await answerKeyFor(importFile);
		const answers = readBoundAnswers(formData, answerKey);

		// One parse, run again with the kept sign answer once the destination is known (#1294, below).
		const parse = (amountSign?: AmountSign, onlyCurrency?: string, exponent?: number) =>
			parseCsvTransactionRows(importData.rows, {
				maxBytes: importFileMaxBytes(),
				profile: useMapping ? 'mapped' : 'auto',
				columnMapping: useMapping ? remembered! : undefined,
				sourceName: importFile.name || importData.kind,
				categorizationRules: categorizationRules.map((rule) => ({
					...rule,
					type: rule.type === 'income' || rule.type === 'expense' ? rule.type : 'any'
				})),
				// The reading offer below is the caller, through the same closed-set validator
				// `/import/columns` reads its own answer with, and only once bound to this file.
				dateOrder: answers.dateOrder ?? undefined,
				// #485's account-column offer below is the caller. No suppression flag, as for `dateOrder`.
				accountColumnAnswers: answers.accountColumnAnswers,
				amountSign,
				signedByFormat: importData.signedByFormat,
				onlyCurrency,
				exponent,
				now: new Date()
			});
		let result = parse();

		/**
		 * WHICH ACCOUNT THIS AUTO-DETECTED FILE LANDS IN, decided before anything is written.
		 *
		 * There is no account row on this path: `/import` imports a recognised file without ever
		 * showing the designation screen. The destination used to be `(name: 'Compte import CSV',
		 * source)`, and the boot backfill renames those buckets, so that lookup silently stopped
		 * matching and made a second one. MEASURED: `created=true`, `buckets=2`.
		 *
		 * Looked up WITHOUT creating: a run the user abandons at the collision dialog must leave no
		 * row behind, and creating here would make the next run report their destination choice as
		 * « ignored », since that sentence is derived from whether the bucket was created.
		 *
		 * Decided whether or not the parse produced rows, because the account question is a rung of
		 * `offerPrecedence.ts` and not a step of this function's control flow: it is asked BEFORE the
		 * date reading, and a file whose dates are in question has produced nothing yet. Where it
		 * ranks against the other questions is that module's decision, never this call site's.
		 */
		const source = getImportSource(result.summary.profile);
		const decision = await decideAutoAccount({
			userId: user.id,
			source,
			rows: importData.rows,
			// The bound answer to a previous `ask`, when the user has given one for this file.
			chosenId: answers.accountId,
			fileName: importFile.name
		});

		/**
		 * #1294, THE KEPT SIGN ANSWER. The member answered « money out » or « money in » for this
		 * correspondance and an account; the parse above was refused for want of that answer only.
		 * Applied when the statement lands in that SAME account (owner ruling: another account sharing
		 * the header row is asked as before), read only through `storedAmountSign`, and only where the
		 * file still proves no sign: a file with a minus sign never asks, so it never reaches this.
		 * Both ids are this member's: the destination was resolved under them and the mapping was read
		 * under them; the stored id is compared, never looked up (ASVS v5.0.0-8.2.2). Re-parsed before
		 * any consumer of the result: the profile read above is the same either way.
		 */
		const destinationAccountId =
			decision.kind === 'account'
				? decision.bucket.accountId
				: decision.kind === 'by-source'
					? (decision.existing?.accountId ?? null)
					: null;
		const keptSign = useMapping ? storedAmountSign(remembered!) : null;
		if (
			keptSign !== null &&
			keptSign.accountId === destinationAccountId &&
			result.invalidRows.length === 1 &&
			result.invalidRows[0].fact.code === 'ambiguous-amount-sign'
		) {
			result = parse(keptSign.sign);
		}
		const kept = keptAnswers(answerKey, answers, {
			accountId: answers.accountId !== null && decision.kind === 'account'
		});

		/**
		 * #600: the currency the FILE declares against the destination, as soon as the destination
		 * is known, and whether or not the parse produced rows: `csv.ts` carries the declaration out
		 * of the empty parse that leaves the date question open, so this can outrank that question.
		 * Its place in the order is `offerPrecedence.ts`'s decision (the `currency` rung), never this
		 * call site's.
		 *
		 * The destination is the account the decision names, or, for a `by-source` decision with no
		 * account yet, the bucket `resolveImportBucketAccountBySource` creates below, in the
		 * same `assumed` currency. While the account is the open question there is no destination,
		 * and no fact: the account is asked first.
		 */
		const stated = result.summary.declaredCurrencies ?? [];
		const inEuros = inEurosByFormat(headerCells, stated, decision.kind === 'account');
		const declared = inEuros ? [DEFAULT_DENOMINATION.currency] : stated;
		const base = await totalsCurrency(user.id);
		// The first of its account opens it in the member's currency, unless its format is in euros.
		const assumed = inEuros ? DEFAULT_DENOMINATION : base;
		const destination =
			decision.kind === 'account'
				? decision.bucket
				: decision.kind === 'by-source'
					? (decision.existing ?? assumed)
					: null;
		const currencyRefusal = destination ? fileCurrencyRefusal(declared, destination) : null;
		// #1454: a file in the account's currency AND another one keeps the account's rows and lists
		// the others (`other-currency`), parsed again before any consumer reads the rows.
		// #1500: and a row declaring no currency is read at the destination's exponent, so an undeclared
		// statement into a yen account reads « 1200 » as 1200 yen, never 1200 hundredths.
		const onlyCurrency =
			destination && !currencyRefusal && mixesWith(declared, destination)
				? destination.currency
				: undefined;
		if (destination && (onlyCurrency || destination.exponent !== DEFAULT_EXPONENT)) {
			result = parse(result.summary.amountSignApplied, onlyCurrency, destination.exponent);
		}

		// The zero-transaction facts, each only on a parse that produced nothing, through the one
		// definition `/import/columns` reads too (`offerFacts.ts`):
		// - `dateOrder`, #433's auto-path remainder (plate 7l): the parse door refused to guess an
		//   ambiguous column under a recognised profile;
		// - `multiAccount`, #485 PROVEN: refused outright, no answer here lets it import as several;
		// - `accountColumn`, #485 UNPROVEN: the one offer it carries, whether the column names accounts.
		const produced = result.transactions.length > 0;
		/**
		 * #1591: a column of currency codes no name declares, on a file recognised without the
		 * designation screen, through the rule `/import/columns` asks from (#1601) and only once the
		 * destination is known.
		 */
		const rememberedAssignment = useMapping
			? designationAssignment(remembered!, headerCells)
			: null;
		const unreadCurrency = destination
			? currencyColumnsToAsk(result.summary, destination.currency)
			: [];
		const {
			dateOrder: dateOrderRefusal,
			multiAccount: multiAccountRefusal,
			accountColumn: accountColumnRefusal,
			everyRow
		} = emptyParseFacts(result);
		// BEFORE the designation offer, because the plate puts it there and because the shape is
		// knowable from the bytes. §1q table B: « La détection doit refuser le fichier AVANT cet
		// écran et le nommer sur /imports. » `splitAmountFact` says when it is not asked (#712).
		const splitFact = splitAmountFact(result, headerCells, importData.rows);

		/**
		 * THE ONE ORDER, read from `offerPrecedence.ts`: which refusal or question this request
		 * answers with, the next UNANSWERED question in the order that module defines. A question is
		 * `answered` only by an answer bound to this file, and an answered question is never asked
		 * again, which is what ends the date/account alternation measured on 1.1.1.
		 */
		const offer = resolveImportOffer({
			produced,
			split: splitFact,
			multiAccount: multiAccountRefusal,
			accountColumn: accountColumnRefusal
				? { state: 'open', fact: accountColumnRefusal }
				: answers.accountColumnAnswers.length > 0
					? { state: 'answered' }
					: null,
			account:
				decision.kind === 'ask'
					? { state: 'open', fact: decision.offer }
					: decision.kind === 'refused'
						? { state: 'refused', reason: decision.reason }
						: kept.accountId !== null
							? { state: 'answered' }
							: null,
			currency: currencyRefusal,
			currencyColumn: unreadCurrency,
			dateOrder: dateOrderRefusal
				? { state: 'open', fact: dateOrderRefusal }
				: answers.dateOrder
					? { state: 'answered' }
					: null
		});

		if (offer.rung === 'account') {
			if (offer.question.state === 'refused') {
				// The two refusals `resolveImportBucketAccountById` tells apart, answered with the same
				// two sentences the designation screen uses. Not-yours and not-found are one answer
				// because the asker may not be the owner; archived is its owner's own account and
				// only that sentence says what to do next. `answers` goes back WITHOUT the refused
				// account, so the page stops posting it and the next press asks again.
				return fail(400, {
					error:
						offer.question.reason === 'archived'
							? m.import_account_error_archived()
							: m.import_account_error_required(),
					answers: kept
				});
			}
			/**
			 * THE REFUSAL CARRIES THE CONTROL THAT ANSWERS IT, which is the whole of #476.
			 *
			 * The designation screen is not reachable from here by design (ruling A1: it does not
			 * open for a recognised file), so the offer is the same shape the designation screen's
			 * account row is given, drawn on this page instead. `account` and not `designation`: the
			 * columns are known, and submitting a designation would write a `ColumnMapping` under
			 * this file's fingerprint that shadows the built-in profile for ever.
			 *
			 * The sentence follows the CAUSE (#599): « plusieurs comptes pour cette banque » is false
			 * for a user who holds one, whose file names another. That user is told what the row
			 * asks, in the sentence the row's own error state already uses, rather than a fact about
			 * their accounts that is not true.
			 */
			const cause = decision.kind === 'ask' ? decision.cause : 'several-accounts';
			return fail(400, {
				error:
					cause === 'names-another-account'
						? m.import_account_error_required()
						: m.import_account_error_ambiguous_auto(),
				account: {
					...accountOfferFrom(withoutRefusedMemory(offer.question.fact, declared)),
					// « Nouveau compte » whenever the file names an identifier no account holds, on
					// either cause (`AccountOffer.offersNewAccount`).
					allowCreate: offer.question.fact.offersNewAccount,
					// #1560: « Nouveau compte » creates the account in the file's currency. Created in the
					// default, the next press is refused (#600) and the identifier is held by the wrong
					// account, so the refusal's own « Nouveau compte » is refused too.
					fileCurrency: createCurrencyFor(declared, base)
				},
				answers: kept
			});
		}

		if (offer.rung === 'currency') {
			/**
			 * #600, refused before any question left open below it, AND WITH THE CONTROL THAT ANSWERS
			 * IT. The sentence ends « Choisissez un compte en EUR », so the account question comes
			 * back on the same screen, the same offer #476's question draws. MEASURED by a browser
			 * walk before this, at 390 and at 1280: the refusal carried no account control, and the
			 * only way back to the question was pressing « Importer le relevé » again, which nothing
			 * said.
			 *
			 * `answers` goes back WITHOUT the account, exactly as for a refused account above: it is
			 * the account this file cannot go into, so the row reopens unanswered rather than
			 * pre-filled with the choice just refused.
			 */
			return fail(400, {
				error: refusalLabel(offer.fact),
				// With the currency the file declared, so the panel can say which accounts are in it
				// (a private Claude Design canvas).
				account: {
					...accountOfferFrom(
						await buildAccountOffer({
							userId: user.id,
							rows: importData.rows,
							source,
							// A recognised profile, read with its header row.
							hasHeaderRow: true,
							fileName: importFile.name
						})
					),
					declaredCurrency: offer.fact.declared
				},
				answers: keptAnswers(answerKey, answers, { accountId: false })
			});
		}

		if (offer.rung === 'currencyColumn') {
			/**
			 * #1591: the designation screen asks the currency, as it does for a file nothing
			 * recognised (#1262), with the Currency row prefilled when one column can be it, and every
			 * role this file was recognised by. Nothing is written until it is answered there, and a
			 * file with such a column is never remembered (#1262), so its next statement asks again.
			 */
			// Read with its header row: the file was recognised by it.
			const facts = designationFactsAsDetected(
				importData.rows,
				Math.max(0, result.summary.totalRows),
				{ kind: 'resolved', hasHeaderRow: true },
				importData.signedByFormat
			);
			const proposals = columnProposals(importData.rows, true);
			const detected = proposals.designated;
			return fail(400, {
				answers: kept,
				// « Confirm it » only over a prefilled row; otherwise the member has a column to choose.
				error:
					detected.currency === null
						? m.import_columns_error_currency_unanswered({ count: offer.columns[0] + 1 })
						: m.import_error_currency_column_unread({ count: offer.columns[0] + 1 }),
				designation: {
					account: await accountOfferPayload(
						user.id,
						importData.rows,
						true,
						importFile.name,
						source
					),
					name: importFile.name,
					headers: headerCells,
					...facts,
					proposals: {
						...proposals,
						designated: rememberedAssignment
							? { ...rememberedAssignment, currency: detected.currency }
							: detected
					}
				},
				askCurrency: true as const
			});
		}

		if (offer.rung !== 'none') {
			// Every rung left here is reached only on a parse that produced nothing: the four facts
			// above are computed only then, and `generic` is defined by it.
			const offersDesignation =
				offer.rung === 'generic' &&
				designationCanHelp({
					headerCells,
					refusals: result.invalidRows.map((refusal) => refusal.fact),
					columnsDisowned: false,
					amountPairRead: PROFILE_READS_AMOUNT_PAIR[result.summary.profile]
				});
			// Line 1 read as headers, which is what this route detects. The reading and account
			// offers read these directly; the designation offer adds the other answer's (#735).
			// Computed on first read, by an offer that draws them: they walk columns x rows, and a
			// refusal with no offer (a file over the bounds, #628) must not pay for a payload nothing
			// reads.
			let rowFacts: ReturnType<typeof designationRowFacts> | undefined;
			const detectedRowFacts = () =>
				(rowFacts ??= designationRowFacts(importData.rows, true, importData.signedByFormat));
			/**
			 * #1217: line 1 as the file shows it, for the detected offer only. A remembered mapping is
			 * the member's own answer, saved under a header row, and layer 1 comes before the file's
			 * evidence (#1203). A line 1 that reads as a transaction in one date column and not in
			 * another proves two answers, so the file is refused (AGENTS.md, the four outcomes).
			 */
			const lineOne = offersDesignation && !remembered ? headerRowVerdict(importData.rows) : null;
			if (lineOne?.kind === 'contradictory') {
				const cells = normalizeParsedRows(importData.rows.slice(0, 1))[0]?.cells ?? [];
				return fail(400, {
					answers: kept,
					error: m.import_error_line_one_contradicts({
						// The record's own line: the reader drops blank lines, so the first record can sit lower.
						line: importData.rows[0]?.line ?? 1,
						dateCell: refusalCellValue(cells[lineOne.dateColumn] ?? ''),
						otherCell: refusalCellValue(cells[lineOne.otherColumn] ?? '')
					})
				});
			}
			const headerReadingRowCount = Math.max(0, result.summary.totalRows);
			const designationFacts = !offersDesignation
				? undefined
				: lineOne === null
					? designationFactsAsRemembered(
							importData.rows,
							headerReadingRowCount,
							importData.signedByFormat,
							detectedRowFacts()
						)
					: designationFactsAsDetected(
							importData.rows,
							headerReadingRowCount,
							lineOne,
							importData.signedByFormat,
							detectedRowFacts()
						);
			/**
			 * #1207 C2c-S1: a remembered mapping refused only for the sign question fit this file's
			 * columns, so the member is not made to designate every column again for one question (walk
			 * finding: 0 of 3 designated on the second statement in a format). Per-row refusals the
			 * parse also met are not lost: they surface in the summary once the sign is answered.
			 * Sent as the correction branch sends a remembered mapping (`correcting*`), so the page
			 * builds `pending.remembered` and the save keeps each role's STORED layer; carried as
			 * detection instead, every role was saved as « member » (narrow pass on 72a9562c). These
			 * fields do not make the run a correction: that is `correction`, from the load.
			 * Any other refusal under a remembered mapping keeps the empty offer (#352).
			 */
			const signOnly =
				result.invalidRows.length === 1 &&
				result.invalidRows[0].fact.code === 'ambiguous-amount-sign';
			const rememberedForSign =
				designationFacts && remembered && signOnly
					? {
							correctingAssignment: designationAssignment(remembered, headerCells),
							correctingLayers: layersByRole(storedLayers(remembered)),
							correctingMappingId: remembered.id
						}
					: {};
			const splitRefusal: ImportInvalidRowDetail[] = splitFact
				? [
						{
							key: -1,
							scope: { kind: 'header' },
							fact: splitFact,
							profile: result.summary.profile,
							preview: ''
						}
					]
				: [];

			return fail(400, {
				// What the page keeps for this file, so the answer to the question asked here rides
				// the next request beside every answer already accepted. Only a QUESTION needs it; a
				// refusal carries it too because it costs nothing and a stale page state costs a loop.
				answers: kept,
				error:
					offer.rung === 'split' || offer.rung === 'multiAccount'
						? refusalLabel(offer.fact)
						: offer.rung === 'accountColumn'
							? m.import_error_ambiguous_account_column()
							: offer.rung === 'dateOrder'
								? m.import_error_ambiguous_date_order()
								: signOnly
									? refusalLabel(result.invalidRows[0].fact)
									: emptyParseHeadline(everyRow),
				// The file nothing recognised, offered to the designation screen rather than left as
				// a refusal, when `designationCanHelp` says naming columns can change the outcome
				// (the same function the correction door reads). Only on the `generic` rung. Every
				// other rung is excluded for its own reason — `dateOrder` per plate
				// 7l (recognition covers mapping, not reading, so there is no column left to
				// redesignate), `multiAccount`/`accountColumn` one level over (naming columns cannot
				// answer "does this file cover more than one account" either) — and `resolveImportOffer`'s
				// order is what guarantees at most one of them is ever true.
				designation: designationFacts
					? {
							account: await accountOfferPayload(
								user.id,
								importData.rows,
								// The answer the facts below are read under, so the prefill reads the lines the
								// screen shows (#1248).
								designationFacts.detectedHeaderRow,
								importFile.name,
								// The profile IS known on this branch, unlike the correction branch above, which
								// decides before anything is parsed. It is what lets the create sheet open on
								// « Banque Populaire ···4417 » rather than on the fragment alone.
								getImportSource(result.summary.profile)
							),
							name: importFile.name,
							headers: headerCells,
							...designationFacts
						}
					: undefined,
				...rememberedForSign,
				// #1207 C2c-S1, blind test: the sign is the one open question, so the page goes straight
				// to the screen that asks it instead of stopping on a refusal that says it three times.
				...(designationFacts && signOnly ? { askSign: true as const } : {}),
				// Plate 7l: opens `ColumnPicker` at `step: 'reading'` alone, no column list, no back
				// to it. `dateColumn` is the profile's OWN declared index, never a user's guess:
				// recognition already covers mapping, so this offer answers the one thing it does
				// not, the reading, and nothing about which column holds the date is in question.
				// Gated on `offer.rung`, not on `dateOrderRefusal` alone: the WINNING rung, per
				// `offerPrecedence.ts`, is what may open a dialog, never a fact that merely exists.
				reading:
					offer.rung === 'dateOrder'
						? {
								name: importFile.name,
								headers: headerCells,
								samples: detectedRowFacts().samples,
								dateReadings: detectedRowFacts().dateReadings,
								firstRow: detectedRowFacts().firstRow,
								detectedHeaderRow: true,
								rowCount: Math.max(0, result.summary.totalRows),
								dateColumn: offer.fact.column
							}
						: undefined,
				/**
				 * #485's one offer. `column` is the index the door found evidence on; `header` and
				 * `samples` are read HERE rather than carried on the fact, same reason `dateColumn`'s
				 * sibling fields are: the fact names the evidence, the route names it for a screen.
				 * `samples` reuses `detectedRowFacts().samples`, chosen to DISCRIMINATE (#342) rather than the first
				 * rows, which is exactly what this question needs shown: two values that differ.
				 * Gated on `offer.rung`, same reason as `reading` above.
				 *
				 * FOUND BY A BROWSER WALK: the samples pad every column to 3 entries with `''`
				 * so the reading offer's cards can render « (vide) » for a sparse column — a
				 * convention this offer does not share, and the dialog joins `samples` with `', '`
				 * for its evidence line, so the padding rendered live as a trailing "10000001,
				 * 10000002, ". Filtered here, at the one boundary where the padded convention meets
				 * this offer's own (unpadded) contract.
				 */
				accountColumn:
					offer.rung === 'accountColumn'
						? {
								column: offer.fact.column,
								header: headerCells[offer.fact.column] ?? '',
								samples: (detectedRowFacts().samples[offer.fact.column] ?? []).filter(
									(value) => !isSamplePadding(value)
								)
							}
						: undefined,
				importResult: {
					...buildImportResult(
						result.summary.totalRows,
						0,
						result.summary.duplicateRows,
						// #1509: the other-currency lines are said apart, as on the success summary below.
						result.summary.invalidRows -
							otherCurrencyRows(result.invalidRows).reduce((sum, { rows }) => sum + rows, 0),
						// The synthesised split-amount refusal is a complaint about the file too, so it is
						// counted with them rather than left out of every figure on the screen.
						result.summary.fileLevelRefusals + splitRefusal.length,
						0,
						0,
						[...splitRefusal, ...buildInvalidRowDetails(importData.previewRowsByLine, result)],
						getHiddenInvalidRowsCount(withoutOtherCurrency(result.invalidRows).length)
					),
					otherCurrencyRows: otherCurrencyRows(result.invalidRows)
				}
			});
		}

		/**
		 * The statement this run appears to repeat, read through different columns.
		 *
		 * BEFORE `recordColumnMappingUse` and before every write below it, because a run the user
		 * then abandons has to leave nothing behind: no batch, no bucket, and no use counted against
		 * the correspondance whose recap sentence says « utilisée N fois ».
		 *
		 * `server/import/collision.ts` holds the rule and the argument for each of its three terms.
		 * The one that matters at this call site is the third: the check stays silent unless
		 * deduplication is about to miss this file entirely, so it cannot fire on the ordinary
		 * re-import of an already-imported file. That run is the one every user performs, and a
		 * warning shown on it is a warning nobody reads by the third month.
		 */
		// Unreachable: an `ask` or a `refused` decision is the account rung, and `none` means no rung
		// was pending. Asserted rather than assumed, because « the order above covers this » is a
		// claim about two pieces of code that nothing keeps in step, and it narrows the type below.
		if (decision.kind === 'ask' || decision.kind === 'refused') {
			throw new Error('offerPrecedence answered none over a pending account question');
		}

		if (formData.get('confirmCollision') !== '1') {
			// The bucket this run will land on, looked up WITHOUT creating it. The deduplication
			// key carries the Account.id a row lands on, so the fingerprints compared below have to
			// be built against that account. Creating it here instead would report the user's
			// destination-account choice as "ignored" on the next run, because that sentence comes
			// from whether the bucket was created.
			//
			// Null when the bucket does not exist yet, and the empty key list that follows is exact
			// rather than lenient: a bucket with no rows has no fingerprints to recognise.
			const collisionBucket = decision.kind === 'account' ? decision.bucket : decision.existing;
			const target = collisionBucket && {
				accountId: collisionBucket.accountId,
				source: getImportSource(result.summary.profile),
				currency: collisionBucket.currency,
				exponent: collisionBucket.exponent,
				providerAccountId: collisionBucket.providerAccountId
			};
			// The rows the write step would write: an exported one already stored is not (#1183, #1808).
			const { transactions: toWrite, takenKeyHashes } = await withoutStoredExportRows(
				user.id,
				result.transactions,
				collisionBucket ?? assumed,
				collisionBucket?.accountId ?? null
			);
			const days = toWrite.map((row) => row.date).sort();
			let incoming = describeIncomingBatch(
				toWrite,
				{ from: days[0] ?? null, to: days.at(-1) ?? null },
				target,
				assumed
			);
			// A recognised row of the destination that holds a key settles it, as its key would (T3).
			let collision = null;
			if (takenKeyHashes.size === 0) {
				collision = await findCollidingBatch(user.id, incoming);
				// The whole file too, so a repeat of an import that stored those rows is still recognised.
				if (!collision && toWrite.length > 0 && toWrite.length < result.transactions.length) {
					incoming = describeIncomingBatch(
						result.transactions,
						result.summary.period,
						target,
						assumed
					);
					collision = await findCollidingBatch(user.id, incoming);
				}
			}
			if (collision) {
				return fail(409, {
					collision,
					// « Importer quand même » re-posts this run, answers included, from here.
					answers: kept,
					// The same three figures for the file in hand. They are equal to the other side's
					// by construction (but for the fees an import made before #1659 lacks), and
					// showing both is the point: the identity IS the evidence,
					// and a warning that asserts a resemblance without showing it asks to be believed.
					incoming: {
						fileName: importFile.name,
						periodStart: incoming.period.from,
						periodEnd: incoming.period.to,
						transactionCount: incoming.transactionCount,
						debitCents: incoming.debitCents,
						creditCents: incoming.creditCents,
						denomination: incoming.denomination
					}
				});
			}
		}

		// An account that is already decided is NOT resolved again. `decideAutoAccount` returns a
		// bucket only when the file named one of this source's own accounts or the user answered
		// with one, and both are resolutions this path may not repeat: re-asking by source would
		// come back `ambiguous` and refuse the run the user has just answered.
		//
		// `created: false` by construction on that branch. A decided account is one that already
		// exists, so nothing was created for it, and the « destination choice ignored » sentence
		// downstream is derived from this flag.
		let bucket: { accountId: string; created: boolean };
		if (decision.kind === 'account') {
			bucket = { accountId: decision.bucket.accountId, created: false };
		} else {
			const resolved = await resolveImportBucketAccountBySource({
				userId: user.id,
				source,
				denomination: assumed
			});
			// Unreachable: the same question was asked above, before anything was written, and an
			// `ask` was returned there. Asserted rather than assumed, because « the check above
			// covers this » is a claim about two pieces of code that nothing keeps in step.
			if (resolved.kind === 'ambiguous') {
				return fail(400, { error: m.import_account_error_ambiguous_auto() });
			}
			bucket = { accountId: resolved.bucket.accountId, created: resolved.created };
		}
		const written = await writeImport({
			batch: {
				userId: user.id,
				accountId: bucket.accountId,
				source,
				fileName: importFile.name,
				profile: result.summary.profile,
				rowCount: result.summary.totalRows,
				invalidRows: result.summary.invalidRows,
				period: result.summary.period,
				// Only when the mapping actually read this file. `useMapping` is the same condition the
				// parser was given, so the link cannot claim a correspondance a different profile parsed.
				columnMappingId: useMapping ? (remembered?.id ?? null) : null,
				// What this import APPLIED, so a later reinterpretation has a fact rather than a guess.
				// Taken from the summary the parser returned, never recomputed here: a second derivation
				// would be a second answer, and the batch would record one the import did not use.
				dateOrder: result.summary.dateOrder ?? null
			},
			transactions: result.transactions,
			parseDuplicateRows: result.summary.duplicateRows
		});
		// #662: a failed write is a sentence that says what landed, never a bare 500. 500 because it
		// is the server's failure rather than the file's; the currency backstop is the file's, and is
		// the same refusal and status this route gives before writing (#600).
		if (!written.ok) {
			// The FAILURE, not a sentence: the page renders it, because a partial failure names the
			// import by a timestamp that has to be formatted in the reader's time zone, by the same
			// function `/imports` names it with (D3, `importTimestamp.ts`).
			return fail(written.failure.kind === 'currency' ? 400 : 500, {
				writeFailure: written.failure
			});
		}
		const { batchId, persisted } = written;

		// Counted only once the write SUCCEEDED, and only for the mapping that parsed it. The recap
		// sentence this feeds says « utilisée N fois » about a designation that WORKED: a file refused
		// by every row, or a write that failed after the parse (D3), is not one, and counting it would
		// overstate how much the user should trust the correspondance.
		if (useMapping && remembered) await recordColumnMappingUse(user.id, remembered.id);

		/**
		 * #696: THE MEMORY'S WRITER, on the answered-account path, once the import SUCCEEDED.
		 *
		 * Only when the USER's answer decided the account: `kept.accountId` is set exactly when a
		 * bound answer resolved (`decideAutoAccount` reads `chosenId` first), so an account the file
		 * named, or the one account of a source, writes nothing. `rememberAnsweredAccount` then
		 * writes only for a file naming one identifier no account holds, the one case the memory is
		 * ever read for.
		 *
		 * AFTER the write and unable to undo it: the rows are in the ledger and the summary below is
		 * true whatever happens here. A failure to remember costs one question on the next statement,
		 * so it is logged without any identifier and the import still reports success (ASVS
		 * v5.0.0-16.2.5: the fragment and the identifier are never logged).
		 */
		// #1578: an account this import created takes the file's identifier, so its next statement
		// is filed by rank 1 rather than asked about. After the write, like the memory below.
		if (bucket.created) {
			await adoptStatementFragment({
				userId: user.id,
				accountId: bucket.accountId,
				rows: importData.rows
			});
		}

		if (decision.kind === 'account' && kept.accountId !== null) {
			try {
				await rememberAnsweredAccount({
					userId: user.id,
					rows: importData.rows,
					accountId: decision.bucket.accountId,
					// This door always parses with a header row (#1211).
					hasHeaderRow: true
				});
			} catch {
				log({ event: EVENT.importAccountNotRemembered, attributes: {} });
			}
		}

		return {
			importResult: {
				fileName: importFile.name,
				profile: result.summary.profile,
				totalRows: result.summary.totalRows,
				importedRows: persisted.importedRows,
				// #1509: a line kept for an account in another currency is valid, said apart.
				invalidRows:
					result.summary.invalidRows -
					otherCurrencyRows(result.invalidRows).reduce((sum, { rows }) => sum + rows, 0),
				otherCurrencyRows: otherCurrencyRows(result.invalidRows),
				fileLevelRefusals: result.summary.fileLevelRefusals,
				duplicateRows: persisted.duplicateRows,
				autoCategorizedRows: persisted.autoCategorizedRows,
				// Rows answered by the KEPT sign answer (#1294) are checked for a stored mirror as on the
				// designation door, and said the same way (note pass N3).
				mirrorRows: persisted.mirrorRows,
				leftOutIds: persisted.leftOutIds,
				...(persisted.mirrorRows > 0 && result.summary.amountSignApplied
					? {
							mirrorStoredAs:
								result.summary.amountSignApplied === 'out' ? ('in' as const) : ('out' as const)
						}
					: {}),
				totalDebitCents: persisted.importedDebitCents,
				totalCreditCents: persisted.importedCreditCents,
				denomination: persisted.denomination,
				period: result.summary.period,
				batchId,
				invalidRowDetails: buildInvalidRowDetails(importData.previewRowsByLine, result),
				hiddenInvalidRowsCount: getHiddenInvalidRowsCount(
					withoutOtherCurrency(result.invalidRows).length
				),
				// Named through the ONE rule both screens read, so the summary and the Comptes list
				// cannot call one account two things. Read back rather than threaded out of the
				// resolution, which returns an id: the id is what the resolver knows, and the name is
				// a rendering question the resolver has no business answering.
				accountName: await readAccountDisplayName(user.id, bucket.accountId),
				// FALSE ON THIS PATH, AND THAT IS A FACT RATHER THAN A DEFAULT. This route USES a
				// remembered correspondance and never creates one: `saveColumnMapping` has exactly
				// one production call site and it is the designation route's action. Nobody
				// designated anything here, so there is nothing new to disclose.
				rememberedMapping: false,
				// Plate 7l. Populated whenever THIS parse's date order was chosen rather than proven or
				// defaulted — see `CsvImportSummary.dateOrderDisclosure`'s docstring for the one rule.
				dateOrderDisclosure: result.summary.dateOrderDisclosure ?? null,
				// #1294: only when THIS parse applied the kept answer. The auto path posts no answer of
				// its own, so an applied answer here is the kept one, and `remembered` is the mapping
				// that holds it (the correction link reopens it). Only when rows were saved: « Amounts
				// saved as … » over a re-import whose every row was a duplicate is false (pass A R1).
				keptAmountSign:
					result.summary.amountSignApplied && useMapping && persisted.importedRows > 0
						? { sign: result.summary.amountSignApplied, mappingId: remembered!.id }
						: null
			} satisfies ImportSummaryResult
		};
	}
};

function buildImportResult(
	totalRows: number,
	importedRows: number,
	duplicateRows: number,
	invalidRows: number,
	fileLevelRefusals: number,
	totalDebitCents: number,
	totalCreditCents: number,
	invalidRowDetails: ImportInvalidRowDetail[] = [],
	hiddenInvalidRowsCount = 0
) {
	return {
		totalRows,
		importedRows,
		duplicateRows,
		invalidRows,
		fileLevelRefusals,
		// Nothing was written, so no rule ran. Stated rather than left undefined: this object and the
		// one the success path builds are read by the same panel.
		autoCategorizedRows: 0,
		mirrorRows: 0,
		totalDebitCents,
		totalCreditCents,
		invalidRowDetails,
		hiddenInvalidRowsCount
	};
}

function getImportSource(profile: string): string {
	if (profile === 'banque-populaire') return 'banque_populaire';
	if (profile === 'revolut') return 'revolut';
	return 'csv';
}

async function readUploadedImportFile(file: File) {
	try {
		return await readImportFile(file, { maxBytes: importFileMaxBytes() });
	} catch (caught) {
		if (caught instanceof ImportFileError) return { error: importFileErrorLabel(caught) };
		throw caught;
	}
}

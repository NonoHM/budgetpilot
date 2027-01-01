import { fail, type Actions } from '@sveltejs/kit';
import { EVENT } from '$lib/server/logging/names';
import { log } from '$lib/server/logging';
import * as m from '$lib/paraglide/messages';
import { isImportRateLimited, recordImportAttempt } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { importHeaderCells, parseCsvTransactionRows } from '$lib/server/import/csv';
import { ImportFileError, isSupportedImportFile, readImportFile } from '$lib/server/import/file';
import { importFileMaxBytes } from '$lib/server/import/resourceBounds';
import { mappingFromPostedIndices } from '$lib/server/import/mapping/designation';
import { readAccountColumnAnswers } from '$lib/domain/accountColumnAnswer';
import { CSV_MAX_COLUMNS_CEILING } from '$lib/server/import/columnBounds';
import { readDateOrderAnswer } from '$lib/server/import/dateOrder';
import { readAmountSignAnswer } from '$lib/server/import/amountSign';
import { fingerprintFor } from '$lib/server/import/mapping/fingerprint';
import {
	readColumnMapping,
	recordColumnMappingUse,
	saveColumnMapping
} from '$lib/server/import/mapping/store';
import { columnMappingLayers, storedAmountSign } from '$lib/server/import/mapping/layers';
import { MAPPING_ROLES } from '$lib/server/import/mapping/model';
import { emptyParseHeadline, refusalLabel } from '$lib/i18n/refusalLabel';
import { refusalCellValue } from '$lib/server/import/utils/safety';
import { resolveImportOffer } from '$lib/server/import/offerPrecedence';
import { emptyParseFacts } from '$lib/server/import/offerFacts';
import { fileCurrencyRefusal, mixesWith } from '$lib/server/import/declaredCurrency';
import {
	buildInvalidRowDetails,
	getHiddenInvalidRowsCount,
	otherCurrencyRows,
	withoutOtherCurrency
} from '$lib/server/import/invalidRowDetails';
import {
	ImportBucketAccountError,
	resolveImportBucketAccountById
} from '$lib/server/import/persist';
import { writeImport } from '$lib/server/import/writeImport';
import { rememberAnsweredAccount } from '$lib/server/import/accountMemory';
import { importFileErrorLabel, statementTooLarge } from '$lib/i18n/importFileErrorLabel';
import { describeIncomingBatch, findCollidingBatch } from '$lib/server/import/collision';
import { deleteImportBatch } from '$lib/server/import/deleteBatch';
import { periodsOverlap } from '$lib/domain/periodOverlap';
import type { ReplaceOutcome } from '$lib/import/completedImport.svelte';
import type { ImportSummaryResult } from '$lib/domain/importSummary';
import { readAccountDisplayName } from '$lib/server/accounts/service';
import { lockedRowsOf } from '$lib/server/accounts/statementLock';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete, logSensitiveUpdate } from '$lib/server/logging/data';
import {
	currencyCodeColumns,
	currencyColumnsToAsk,
	readCurrencyAnswer
} from '$lib/server/import/headerlessCurrency';

/**
 * The import the designation screen submits, and the ONE place its choices become facts.
 *
 * ## Everything that decides anything is re-derived here
 *
 * ASVS 5.0 **V8.3.1**. The browser posts the FILE and four INDICES. This action re-reads the file,
 * re-derives its own header list, and resolves every index against that list. It never reads a
 * column name, a column count or a header flag from the request, because each of those is a value
 * an attacker would want to move and none of them is cheaper to trust than to recompute.
 *
 * The four indices are the only client input that survives, and `mappingFromPostedIndices` is where
 * they are validated: positively, against the closed role set and against the real column count.
 *
 * ## Every read and write is scoped by `userId`
 *
 * **V8.x**, and it is stated because the fingerprint invites the opposite. A fingerprint is a hash
 * of a bank's PUBLIC column names, so every customer of that bank shares one: a lookup keyed on it
 * alone would read another user's configuration, and that is the designed behaviour of a shape key
 * rather than a rare collision. `saveColumnMapping` takes the owner as its first argument for the
 * same reason.
 *
 * ## What this action does not decide
 *
 * It does not bound or sanitise the stored column names, and it must not: `saveColumnMapping` does
 * that for every write path at once, including the restore path, which is the one that bypassed the
 * service last time this repository shipped an invariant in "the" write path.
 */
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

		let importData;
		try {
			importData = await readImportFile(importFile, { maxBytes: importFileMaxBytes() });
		} catch (caught) {
			// The same sentence per code as `/import` (#595). This door used to answer « vide » for every
			// code, which called an unreadable workbook empty.
			if (caught instanceof ImportFileError)
				return fail(400, { error: importFileErrorLabel(caught) });
			throw caught;
		}
		if (importData.rows.length === 0) {
			return fail(400, { error: m.import_error_empty_file() });
		}

		// THE server's own header list. Read from the file this request carried, through the same
		// helper the parser resolves against, so the bytes designated are the bytes parsed.
		const headers = importHeaderCells(importData.rows);
		const hasHeaderRow = formData.get('hasHeaderRow') !== 'false';
		/**
		 * THE READING THE USER ANSWERED, when the file left the question open.
		 *
		 * Read off the form exactly as `hasHeaderRow` above is, and for the same reason: it is a
		 * per-file parse decision that the parser cannot take from any single value, because a cell
		 * reading `06/01/2026` is two valid dates with nothing in it to separate them. The answer is
		 * the screen's second step and it rides this POST.
		 *
		 * `readDateOrderAnswer` is the whole of the validation and it lives beside the type, not
		 * here: positive, against the closed set, and `undefined` for anything else, so an absent or
		 * hostile value is no answer: on an ambiguous column the parser refuses it (#1200). Nothing about
		 * precedence is decided here either. `decideDateOrder` is the one definition, and it consults
		 * an override only where the column leaves the question genuinely ambiguous: a file that
		 * proves its own order ignores this, and a file that proves both is refused whatever it says.
		 */
		const dateOrder = readDateOrderAnswer(formData.get('dateOrder'));
		// The sign answer (#1207 C2c-S1), read the same way: the closed pair or nothing, so a hostile or
		// absent value is no answer and the parser refuses an unsigned column. Not logged, the same
		// named exemption as `dateOrder` above: a read of a form field, not a write.
		const amountSign = readAmountSignAnswer(formData.get('amountSign'));

		const resolved = mappingFromPostedIndices({
			headers,
			posted: Object.fromEntries(
				// Read from the closed role set rather than from the form's own keys: a posted field
				// the application does not know is never looked at, which is V2.2.1 as a property of
				// the loop rather than as a rejection.
				MAPPING_ROLES.map((role) => [role, asString(formData.get(`${role}Index`))])
			),
			hasHeaderRow
		});
		if (!resolved.ok) {
			return fail(400, { error: m.import_columns_error_invalid_designation() });
		}

		/**
		 * #1213, #1262: THE CURRENCY COLUMN THE MEMBER DESIGNATED, with or without a header row. Its
		 * column is the file's declaration; « No currency column » (`none`) lets the account's
		 * currency apply. A header the import reads by name (`currency`, `devise`) declares whatever
		 * is posted, so `none` never files its USD rows as EUR.
		 *
		 * And when nobody answered while a column holds another currency than the account's, the door
		 * ASKS below, once the account is known, rather than filing the rows under the account's
		 * currency (owner ruling, options 3 and 2). That is the control: the screen prefills the role
		 * from the same detector, but a post that skips it is asked. Only the Currency role answers (a code column given to Category is still asked),
		 * and one answer covers every detected column: both decided in the PR, reversible.
		 */
		const answer = readCurrencyAnswer(formData.get('currencyIndex'), resolved.mapping);
		if (answer.kind === 'invalid')
			return fail(400, { error: m.import_columns_error_invalid_designation() });
		const currencyIndex = answer.kind === 'designated' ? answer.index : undefined;

		const categorizationRules = await prisma.categorizationRule.findMany({
			where: { userId: user.id, active: true },
			select: { id: true, pattern: true, targetCategory: true, type: true, active: true },
			orderBy: { createdAt: 'asc' }
		});

		// One parse, run again keeping the account's rows once the account is known (#1454, below).
		const parse = (onlyCurrency?: string, exponent?: number) =>
			parseCsvTransactionRows(importData.rows, {
				onlyCurrency,
				exponent,
				now: new Date(),
				maxBytes: importFileMaxBytes(),
				profile: 'mapped',
				columnMapping: resolved.mapping,
				// The user's answer, carried into the PARSE and not only into the mapping. Without it
				// the parser consumed row 0 as a header on a file that has none, losing one
				// transaction per import in silence. See `server/import/headerlessFile.spec.ts`.
				hasHeaderRow,
				currencyIndex,
				// The user's answer, carried into the PARSE. Without it the parser re-derived the order
				// and settled an ambiguous column with the application default, so a user who chose
				// « Mois puis jour » read `4 mars 2026` on the row and the import stored `2026-04-03`.
				// Every date in the file wrong, the summary reporting success. See #639.
				// No « the screen already asked » flag (#1200): an ambiguous column that arrives without
				// an answer is refused by the parser, like on every other door.
				dateOrder,
				amountSign,
				signedByFormat: importData.signedByFormat,
				sourceName: importFile.name || importData.kind,
				categorizationRules: categorizationRules.map((rule) => ({
					...rule,
					type: rule.type === 'income' || rule.type === 'expense' ? rule.type : 'any'
				})),
				// #485. No suppression flag: choosing a
				// destination account (below, `resolveImportBucketAccountById`) is a plain picker over
				// this user's accounts, never a read of the file's own account column, so this door has
				// no prior mechanism that could have already asked whether the file covers more than
				// one account. Same fix, same door, no exclusion to draw.
				accountColumnAnswers: readAccountColumnAnswers(
					formData.getAll('accountColumnAnswer'),
					CSV_MAX_COLUMNS_CEILING
				)
			});
		// #1500 (second contradiction pass F3): the account is looked up BEFORE the file is judged
		// empty, so a file declaring no currency is read at its exponent. Read in hundredths, a file
		// of dinar amounts (« 12,500 ») keeps no row and was refused here as empty. The lookup's own
		// refusal still answers below, after the file's, in the order it always did.
		const bucketLookup = await resolveImportBucketAccountById({
			userId: user.id,
			accountId: asString(formData.get('accountId')) ?? ''
		}).then(
			(account) => ({ account, error: null }),
			(error: unknown) => ({ account: null, error })
		);
		let result = parse(undefined, bucketLookup.account?.exponent);

		// #1601: the rule `/import` asks from. Before the empty parse, as the currency outranks the date
		// reading there. With no account resolved nothing is written: the account is refused below.
		if (answer.kind === 'absent' && bucketLookup.account) {
			const [unanswered] = currencyColumnsToAsk(result.summary, bucketLookup.account.currency);
			if (unanswered !== undefined)
				return fail(400, {
					error: m.import_columns_error_currency_unanswered({ count: unanswered + 1 }),
					keepDesignation: true
				});
		}

		if (result.transactions.length === 0) {
			// Back to the screen with the designations intact rather than to the upload. The user's
			// answer may be right and the file wrong, and making them re-upload to find out is how a
			// correctable mistake becomes a reason to give up.
			//
			// AND THE REASON, when the file was refused as a whole. « Aucune transaction valide à
			// importer » is true and useless: it is the same sentence a user gets for a missing date
			// column, so it leaves them re-designating at random. A file- or header-scoped refusal
			// is a fact about the FILE: it is refused on its size, its date column proves both
			// readings, the money is split across two columns, or the amounts are magnitudes beside
			// a direction column. Naming it is the difference between a refusal that teaches and one
			// that only blocks (#648, #622). Row-scoped refusals are deliberately not surfaced here:
			// sixty-six of them are a summary, not a banner. See #343.
			// The facts through the one definition `/import` reads too (`offerFacts.ts`): the first
			// file- or header-scoped refusal, and #485's two, PROVEN (refused outright, no offer) and
			// UNPROVEN (the one offer this branch gains).
			const {
				fileScoped: fileScopedRefusal,
				multiAccount: multiAccountRefusal,
				accountColumn: accountColumnRefusal,
				dateOrder: dateOrderRefusal,
				everyRow
			} = emptyParseFacts(result);
			// #1200. The reading is the one question this door CAN answer: the Date row reopens it.
			// Same sentence `/import` gives the same fact, and the designation is kept.
			if (dateOrderRefusal)
				return fail(400, { error: m.import_error_ambiguous_date_order(), keepDesignation: true });
			// #1207 C2c-S1. The sign is the other question this door CAN answer: the Amount row opens its
			// step on `askAmountSign` (the amount column's index), and the sentence covers a client that
			// drew no step. The parser's verdict reads only rows carrying a dated amount, so this can
			// fire where the screen's per-column state said `signed`: this field is how it still asks.
			if (fileScopedRefusal?.code === 'ambiguous-amount-sign')
				return fail(400, {
					error: refusalLabel(fileScopedRefusal),
					keepDesignation: true,
					askAmountSign: fileScopedRefusal.column
				});
			// THE ONE ORDER, same function `/import` reads: no `split`, `account` or `dateOrder` on this
			// door (see `offerPrecedence.ts`'s own docstring for why), so those are simply never passed.
			// `produced: false` because this branch is the empty parse. `header` is `offerPrecedence.ts`'s
			// name for this rung; `fileScoped` is the wider set of codes this door now feeds into it.
			const offer = resolveImportOffer({
				produced: false,
				header: fileScopedRefusal,
				multiAccount: multiAccountRefusal,
				accountColumn: accountColumnRefusal ? { state: 'open', fact: accountColumnRefusal } : null
			});
			/**
			 * #485's `accountColumn` rung REFUSES rather than asks on this door, and DOES NOT carry
			 * an offer: `/import/columns` has no interactive control for it (#670), and shipping the
			 * "confirm before importing" sentence with no way to confirm is the exact dead end
			 * `designationCanHelp` (`offerFacts.ts`) names for `/import`'s offer, applied to the door the
			 * user is already ON rather than one they would be sent to. `not-account`/`is-account`
			 * are never posted from this door for the same reason: nothing here can answer.
			 *
			 * The message NAMES THE RECOURSE instead: this door cannot silently drop the column
			 * either, because an unproven signal is still real evidence, and #485's whole point is
			 * that a file that might name several accounts must not import as one silently. The only
			 * two honest outcomes left are refuse-with-recourse (this) or ask (which this door
			 * cannot do), never a third state that guesses.
			 */
			const accountColumnHeader =
				// On a headerless file line 1 is a transaction, never a column name (#1211).
				hasHeaderRow && accountColumnRefusal && headers[accountColumnRefusal.column]
					? headers[accountColumnRefusal.column]
					: undefined;
			return fail(400, {
				error:
					offer.rung === 'header' || offer.rung === 'multiAccount'
						? refusalLabel(offer.fact, {
								// #622's second defect: the ONLY door that knows the user designated
								// this column rather than a profile auto-detecting it. Bounded here,
								// before it reaches a rendered sentence, for the same reason #623
								// bounds one on its way into a fact payload: this module renders
								// language and does not itself reach `$lib/server`.
								designatedDateColumn: resolved.mapping.dateColumn
									? refusalCellValue(resolved.mapping.dateColumn)
									: null
							})
						: offer.rung === 'accountColumn'
							? accountColumnHeader
								? m.import_error_account_column_unanswerable({ header: accountColumnHeader })
								: m.import_error_account_column_unanswerable_no_header({
										count: offer.fact.column + 1
									})
							: emptyParseHeadline(everyRow),
				keepDesignation: true
			});
		}

		/**
		 * The batch this correction replaces, resolved before it can decide anything.
		 *
		 * The id crossed a navigation in the browser's own memory (`pendingDesignation`), so it
		 * arrives here as an input and nothing more: it is re-resolved against this user's own
		 * batches, exactly like the correspondance id on `/import`. An id that names a delete is
		 * never carried on trust.
		 */
		const replaceParam = asString(formData.get('replaceBatchId'));
		const replacing =
			replaceParam && replaceParam.length > 0
				? await prisma.importBatch.findFirst({
						where: { id: replaceParam, userId: user.id },
						// The PERIOD comes back with the id, because nothing else on this request can tell
						// whether the file handed back is the statement being corrected. See the withhold
						// block below.
						select: {
							id: true,
							createdAt: true,
							periodStart: true,
							periodEnd: true
						}
					})
				: null;
		// Absent rather than refused, so this line is the only trace of an id that did not resolve.
		if (replaceParam && !replacing) logReferenceRefused(user.id, 'import_batch');
		// #187: before anything is written, the correspondance included. The write comes before the
		// delete here, so a refusal after it would leave both imports.
		const lockedRows = replacing ? await lockedRowsOf(user.id, replacing.id) : 0;
		if (lockedRows > 0 && formData.get('unlock') !== '1') {
			return fail(409, {
				error: m.import_correct_locked(),
				replaceLockedRows: lockedRows,
				keepDesignation: true
			});
		}

		/**
		 * The statement this designation appears to repeat.
		 *
		 * THIS route is where the blind usability session actually doubled its finances, and the
		 * reason it needs its own call rather than being covered by the one on `/import`. The path
		 * that doubled was not a correction: a file auto-detected and imported, then the SAME file
		 * designated by hand because the first read had put the wrong column in `label`. Nothing in
		 * that sequence sets `?correct=`, so a guard scoped to the correction path would leave the
		 * observed defect open.
		 *
		 * Before `saveColumnMapping` and before every write below it, so a run the user abandons
		 * leaves no batch, no memorised correspondance and no use counted against one.
		 */
		/**
		 * THE ACCOUNT THIS STATEMENT BELONGS TO, AND THE FIRST CLIENT-SUPPLIED OBJECT REFERENCE THIS
		 * ROUTE HAS EVER ACCEPTED.
		 *
		 * `AGENTS.md` says never take a `userId` from the client. This is the same class one object
		 * over: the id decides which account a statement is filed into, it arrives in a POST body,
		 * and a reference a client posts is a claim rather than a fact. `resolveImportBucketAccountById`
		 * puts `userId` in the SAME where clause, so not-yours and not-found are one answer and this
		 * endpoint cannot be used to enumerate other users' account ids.
		 *
		 * ## Every one of the five refusals is a 400 the user can read, and never a 500
		 *
		 * Malformed, missing, well formed but nonexistent, and belonging to somebody else all reach
		 * `not-found` and share one sentence. An ARCHIVED account of the user's own gets its own,
		 * because they own it and the useful thing to say is what to do next. The text says what to
		 * DO rather than what went wrong: « Choisissez le compte de ce relevé » rather than
		 * « accountId invalide », which names a field the user never saw.
		 *
		 * `keepDesignation` because a refusal here must not cost the work: the user is being asked
		 * which account, not asked to designate the columns again.
		 *
		 * Resolved BEFORE the collision check, so both it and the write below reason about one
		 * account rather than two, and before any write, so a refusal leaves nothing behind.
		 */
		const bucket = bucketLookup.account;
		if (!bucket) {
			const { error } = bucketLookup;
			// The posted account did not resolve under this user. An archived one of their own has an
			// answer of its own, and a failed read is not a lookup that found nothing (L4a rule 3).
			if (error instanceof ImportBucketAccountError && error.reason === 'not-found') {
				logReferenceRefused(user.id, 'account');
			}
			return fail(400, {
				error:
					error instanceof ImportBucketAccountError && error.reason === 'archived'
						? m.import_account_error_archived()
						: m.import_account_error_required(),
				keepDesignation: true
			});
		}

		/**
		 * #600: the currency the file DECLARES, against the account the user just chose. Same call as
		 * `/import`'s, right after the destination resolves and before the collision question, the
		 * memorised correspondance and every write. `keepDesignation` because the repair is choosing
		 * another account on this screen, not designating the columns again.
		 */
		const declared = result.summary.declaredCurrencies ?? [];
		const currencyRefusal = fileCurrencyRefusal(declared, bucket);
		if (currencyRefusal) {
			// With the currency the file declared, so the screen's account panel can say which accounts
			// are in it, exactly as `/import`'s does (#600, second contradiction pass F3).
			return fail(400, {
				error: refusalLabel(currencyRefusal),
				keepDesignation: true,
				declaredCurrency: currencyRefusal.declared
			});
		}
		// #1454: the account's rows import, the rows in another currency are listed. A re-parse that
		// keeps no row is refused like the empty parse above, before the mapping is saved or a batch
		// written (final pass R1): « Importé 0 » would be a batch for nothing.
		if (mixesWith(declared, bucket)) {
			result = parse(bucket.currency, bucket.exponent);
			if (result.transactions.length === 0) {
				return fail(400, { error: m.import_error_no_valid_transactions(), keepDesignation: true });
			}
		}

		if (formData.get('confirmCollision') !== '1') {
			// The account the user CHOSE, which is now the same object the write path below uses.
			//
			// It used to be a lookup by name that could come back null, and the null case existed
			// because the bucket might not have been created yet. There is no such case now: an
			// account the user picked from the panel exists by construction, and the fingerprints
			// compared below are built against the very row the rows will land in. Resolving it
			// once, above, is also what stops the collision check and the write from ever reasoning
			// about two different accounts.
			//
			// `'csv'` is the SOURCE, and it stays the literal it was: it describes how the file was
			// READ (designated by hand), not which account it lands in. Those two were the same
			// question only while the destination was derived from the profile.
			const incoming = describeIncomingBatch(result.transactions, result.summary.period, {
				accountId: bucket.accountId,
				source: 'csv',
				currency: bucket.currency,
				exponent: bucket.exponent,
				providerAccountId: bucket.providerAccountId
			});
			// The batch being replaced is not a collision with itself: a correction re-reads the same
			// statement, so it matches all three terms by construction. Scoped to that one id rather
			// than to the correction path, because a genuine earlier import of the same statement
			// still doubles the money and still has to raise the dialog.
			const collision = await findCollidingBatch(
				user.id,
				incoming,
				replacing ? { excludeBatchId: replacing.id } : {}
			);
			if (collision) {
				return fail(409, {
					collision,
					incoming: {
						fileName: importFile.name,
						periodStart: incoming.period.from,
						periodEnd: incoming.period.to,
						transactionCount: incoming.transactionCount,
						debitCents: incoming.debitCents,
						creditCents: incoming.creditCents,
						denomination: incoming.denomination
					},
					// The designations survive the question, exactly as they survive a refusal. The
					// user is being asked whether to import, not asked to designate again.
					keepDesignation: true
				});
			}
		}

		// Memorised by default, and only once the file actually produced transactions. A mapping
		// remembered from a parse that yielded nothing is a promise about a shape we have not
		// actually read successfully.
		/**
		 * A headerless file is designated every time and is NEVER memorised.
		 *
		 * There is nothing stable to fingerprint. The digest is taken over the cells of row 0, and
		 * for this file row 0 is a TRANSACTION: measured, the same statement in June and in July
		 * produces different digests, so a correspondance written here could never be found again.
		 * It would sit in a capped table forever, counting against a limit whose only escape is
		 * deleting it by hand.
		 *
		 * The distinction the design plate did not draw, and the one that made this look decided:
		 * a file whose headers are merely UNREADABLE has a header row that repeats identically
		 * every month, so its positional fingerprint IS stable and it is memorised by position, as
		 * the plate rules. A file with no header row at all is the other state.
		 *
		 * The fallbacks are worse rather than merely absent. Hashing the column count would
		 * collide every headerless statement of the same width into one correspondance, so a
		 * second bank's file would be read through the first's columns — which is exactly the
		 * « montants dans la colonne des dates » the plate warns about, made automatic.
		 */
		let capReached = false;
		let columnMappingId: string | null = null;
		// #1262: a stored mapping carries no currency column (`DESIGNATION_ROLES`), so remembering a
		// file with a column of codes the import does not read by name, designated or declined, would
		// file the next statement of this shape under the account's currency in silence (contradiction
		// pass F1). Not remembered; the next file is designated again.
		const rememberable =
			currencyIndex === undefined &&
			currencyCodeColumns(importData.rows, hasHeaderRow).length === 0;
		if (hasHeaderRow && rememberable && formData.get('remember') !== 'false') {
			// #1207: the layer of each kept role, from the server's own proposals and the row this save
			// replaces, never from the form (ASVS v5.0.0-8.3.1).
			const remembered = await readColumnMapping(user.id, headers);
			const saved = await saveColumnMapping(
				user.id,
				fingerprintFor(headers, resolved.mapping.matchBy),
				resolved.mapping,
				columnMappingLayers(
					importData.rows,
					headers,
					resolved.mapping,
					remembered,
					// #1207 (owner ruling: carry): the screen prefilled this row from memory when the
					// correction names it. The posted id is COMPARED with the row read under the
					// member, never used to read one, so a forged value can only lose a label.
					remembered !== null && asString(formData.get('rememberedMappingId')) === remembered.id
				),
				// #1294: the answer the PARSE applied (never the posted field: a file whose own signs
				// decided it applied none), kept for the account the rows land in, resolved above under
				// the member. Null otherwise, so the next unsigned statement of the format asks again.
				result.summary.amountSignApplied
					? { sign: result.summary.amountSignApplied, accountId: bucket.accountId }
					: null
			);
			// A refusal to REMEMBER never refuses the IMPORT: the user asked to import a file, and
			// the memorisation is a convenience attached to it. The cap is reported and the rows land.
			if (!saved.ok && saved.reason.code === 'cap-reached') capReached = true;
			// Kept on the batch so `/imports` can open the recap for THIS import rather than guess
			// which of a user's mappings read it. A user who opted out of memorisation gets no link,
			// and rightly: there is nothing memorised to correct.
			if (saved.ok) columnMappingId = saved.id;
			// #1294: a kept answer replaced or cleared changes how every later unsigned statement of
			// that account is read, so it decides its log line (`overrule_remembered_account`'s
			// precedent). A first answer is no change: this request's `import_file` line records it.
			const before = remembered === null ? null : storedAmountSign(remembered);
			const after = result.summary.amountSignApplied ?? null;
			if (
				saved.ok &&
				before !== null &&
				(before.sign !== after || before.accountId !== bucket.accountId)
			) {
				logSensitiveUpdate(user.id, 'change_kept_amount_sign');
			}
		}

		const written = await writeImport({
			batch: {
				userId: user.id,
				accountId: bucket.accountId,
				source: 'csv',
				fileName: importFile.name,
				profile: result.summary.profile,
				rowCount: result.summary.totalRows,
				invalidRows: result.summary.invalidRows,
				period: result.summary.period,
				columnMappingId,
				// As on the upload path: the order the parse applied, read off its own summary.
				dateOrder: result.summary.dateOrder ?? null
			},
			transactions: result.transactions,
			parseDuplicateRows: result.summary.duplicateRows,
			// Posted only under the member's consent to replace; see `replacesBatchId` on persist.
			...(replacing ? { replacesBatchId: replacing.id } : {})
		});
		// #662, as on `/import`: a failed write is a sentence that says what landed. RETURNED BEFORE
		// the replace below, so a correction whose write failed never deletes the import it was meant
		// to replace: write-then-delete holds on the failure branch too. `keepDesignation` because the
		// designations are not what failed; the repair the sentence names is on `/imports`.
		if (!written.ok) {
			return fail(written.failure.kind === 'currency' ? 400 : 500, {
				// The failure, not a sentence: see `/import`'s same branch for why the page renders it.
				writeFailure: written.failure,
				keepDesignation: true
			});
		}
		const { batchId, persisted } = written;

		// The run that designates IS a use, and the recap says « utilisée N fois » out loud. A mapping
		// created at zero would tell the user, on the very screen built to let them check it, that the
		// import they are looking at never happened. Counted AFTER the write succeeded (D3): a run
		// whose write failed did not use the correspondance to import anything.
		if (columnMappingId) await recordColumnMappingUse(user.id, columnMappingId);

		/**
		 * The memory's writer on THIS door too (M3, contradiction pass), with the auto path's
		 * condition: the account is the USER's answer, which on this screen it always is (the row is
		 * the only way `accountId` arrives, resolved above against the user's own accounts). The
		 * writer itself refuses a file that names no identifier, or one another account holds. After
		 * the write, and unable to undo it: a failure costs one question next time, and is logged
		 * without any identifier (ASVS v5.0.0-16.2.5).
		 */
		try {
			await rememberAnsweredAccount({
				userId: user.id,
				rows: importData.rows,
				accountId: bucket.accountId,
				// The member's answer, the one the parse above read (#1211).
				hasHeaderRow
			});
		} catch {
			log({ event: EVENT.importAccountNotRemembered, attributes: {} });
		}

		/**
		 * The replace, and the one guard between it and a silent loss of transactions.
		 *
		 * ## AFTER the write, never before
		 *
		 * The full reasoning lives in `deleteBatch.ts` and it is not a preference. This route cannot
		 * put the write and the delete in one transaction, because `persistImportedTransactions`
		 * catches a unique violation and carries on, which PostgreSQL does not allow inside one. The
		 * ordering is therefore the only control there is: write-then-delete degrades to a doubled
		 * state the user already knows how to repair, delete-then-write degrades to data loss with
		 * the file held only in the browser.
		 *
		 * ## AND THE DELETE IS WITHHELD WHEN THE CORRECTION LANDED FEWER ROWS THAN IT WOULD DESTROY
		 *
		 * The control the user ticked consented to replacing this batch, not to replacing it with
		 * less. Moving the amount role onto a column with blanks produces exactly that: the blank
		 * rows are refused, the new batch is smaller, and deleting the old one is a net loss of
		 * transactions inside a flow called correction.
		 *
		 * Withheld rather than refused, because a smaller corrected batch is often CORRECT: rows
		 * that only imported because a reference column happened to parse as a number are not data
		 * worth keeping, and refusing outright would send the user back through the whole old
		 * journey for a repair that worked. So the deliberate delete waits on `/imports`, behind the
		 * confirmation that names the timestamp and the splits-and-tags cost.
		 *
		 * ## TWO DETAILS DECIDE WHETHER THIS CHECK IS ANY GOOD
		 *
		 * The count is LIVE and not the batch's `importedRows` column. That column is a fact about
		 * the past import; this needs the verdict on the present, which is what the delete will
		 * actually destroy. The two diverge as soon as the user has deleted a row by hand, and
		 * getting it backwards lets the guard pass while real rows die.
		 *
		 * And it compares COUNTS, NEVER TOTALS. A correction that fixes the amount column changes
		 * the totals by design, so a totals check fires on every correct repair, and a check that
		 * fires on the good case is discounted within a week and then removed.
		 */
		// ONE field with three states rather than two booleans. "Nothing was replaced" and "the
		// replacement was withheld" are different things to say, and the second has to RETRACT a
		// promise: two screens announce the replacement before any row is counted, so a run that
		// then withholds owes the user the NAME of the import it did not delete. `replacedAt` is
		// that name, and it doubles as the identifier they need on `/imports`.
		let replaced: ReplaceOutcome = { kind: 'none' };
		if (replacing) {
			const replacedRows = await prisma.transaction.count({
				where: { userId: user.id, importBatchId: replacing.id }
			});
			const replacedAt = replacing.createdAt.toISOString();
			const replacedPeriod = {
				from: replacing.periodStart?.toISOString() ?? null,
				to: replacing.periodEnd?.toISOString() ?? null
			};
			if (!periodsOverlap(replacedPeriod, result.summary.period)) {
				// THE WRONG STATEMENT, handed back. Withheld for the same reason and by the same
				// mechanism as the fewer-rows case, and it is the more dangerous of the two: that one
				// costs rows the user may not have wanted, this one costs a whole statement they never
				// touched.
				//
				// `correctionMatchesFile` on `/import` cannot see it. It compares the header SHAPE, and
				// two statements from one bank have identical headers by construction, so the check that
				// exists passes on precisely the file that must not be accepted. Walked in a browser
				// before this guard existed: correcting a July import with June's file deleted July and
				// left two copies of June, with the summary reporting the deletion as a success.
				//
				// A WARNING RATHER THAN A REFUSAL, and the asymmetry is the argument. Refusing would send
				// a user whose file is merely oddly dated back through the thirteen-step tail this wave
				// exists to remove; withholding leaves both imports and a named route to finish by hand.
				// Two statements of the same month always overlap however their dates are read, so this
				// fires on a wrong file and essentially nothing else.
				replaced = { kind: 'withheldOtherPeriod', replacedAt, replacedPeriod };
			} else if (persisted.importedRows < replacedRows) {
				replaced = {
					kind: 'withheld',
					replacedAt,
					replacedRows,
					importedRows: persisted.importedRows
				};
			} else {
				// `null` only when the batch no longer resolves; 0 transactions is still a delete.
				const deleted = await deleteImportBatch(user.id, replacing.id);
				if (deleted !== null) {
					replaced = { kind: 'deleted', replacedAt };
					logSensitiveDelete(user.id, deleted, 'import_replace');
					if (lockedRows > 0) logSensitiveUpdate(user.id, 'unlock_reconciled');
				}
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
				mirrorRows: persisted.mirrorRows,
				leftOutIds: persisted.leftOutIds,
				...(persisted.mirrorRows > 0 && amountSign
					? { mirrorStoredAs: amountSign === 'out' ? ('in' as const) : ('out' as const) }
					: {}),
				totalDebitCents: persisted.importedDebitCents,
				totalCreditCents: persisted.importedCreditCents,
				denomination: persisted.denomination,
				period: result.summary.period,
				batchId,
				// The rejected rows themselves, not only their count. This route used to return the
				// count alone, so a designated import could reject rows and name none of them, on the
				// one run where the user had just chosen the columns and could still tell a wrong
				// choice from a bad file. Same shape as `/import` so one panel draws both (#338).
				invalidRowDetails: buildInvalidRowDetails(importData.previewRowsByLine, result),
				hiddenInvalidRowsCount: getHiddenInvalidRowsCount(
					withoutOtherCurrency(result.invalidRows).length
				),
				// Named through the ONE rule both screens read, so the summary and the Comptes list
				// cannot call one account two things. Read back rather than threaded out of the
				// resolution, which returns an id: the id is what the resolver knows, and the name is
				// a rendering question the resolver has no business answering.
				accountName: await readAccountDisplayName(user.id, bucket.accountId),
				// Non-null exactly when this run stored a correspondance: a headerless file is never
				// memorised, and an opt-out skips the block entirely. The disclosure sentence on the
				// summary is drawn from this and from nothing else, so a user who opted out is not
				// told their columns will be reused.
				rememberedMapping: columnMappingId !== null,
				dateOrderDisclosure: result.summary.dateOrderDisclosure ?? null,
				// #1294: this door applies the answer the member gave ON this screen, never a kept one.
				keptAmountSign: null
			} satisfies ImportSummaryResult,
			capReached,
			replaced
		};
	}
};

function asString(value: FormDataEntryValue | null): string | null {
	return typeof value === 'string' ? value : null;
}

function isUploadedFile(value: FormDataEntryValue | null): value is File {
	return (
		typeof value === 'object' &&
		value !== null &&
		'name' in value &&
		'size' in value &&
		'text' in value &&
		typeof value.name === 'string' &&
		typeof value.size === 'number' &&
		typeof value.text === 'function'
	);
}

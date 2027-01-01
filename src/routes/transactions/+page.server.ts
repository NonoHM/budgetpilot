import {
	createRuleFromCorrection,
	findRuleOffer
} from '$lib/server/categorization/ruleFromCorrection';
import { applyRuleToPast } from '$lib/server/categorization/rules';
import { fail, type Actions } from '@sveltejs/kit';
import { log } from '$lib/server/logging';
import { ATTRIBUTE, EVENT } from '$lib/server/logging/names';
import { loggableError } from '$lib/server/errors';
import * as m from '$lib/paraglide/messages';
import {
	TRANSACTION_NATURES,
	applyKindSign,
	type TransactionKind,
	type TransactionNature,
	isTransactionNature
} from '$lib/domain/transaction';
import { MAX_NOTE_LENGTH, normalizeNote } from '$lib/domain/transactionNote';
import { noteTexts, saveNote } from '$lib/server/transactions/note';
import { lockedBy, LOCK_SELECT } from '$lib/server/accounts/statementLock';
import { requireUser } from '$lib/server/auth';
import { readCategoryColors } from '$lib/server/categories/colors';
import { prisma } from '$lib/server/db';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { findManualAccount } from '$lib/server/budget/dashboard';
import { createTransaction } from '$lib/server/transactions/manualEntry';
import { convertRows, NOTHING_FOREIGN, type Coverage } from '$lib/server/money/conversion';
import { computeNameKey, computeNullableNameKey } from '$lib/server/naming/nameKey';
import { parseSeenRow } from '$lib/domain/seenRow';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { setTransactionTags } from '$lib/server/tags/service';
import { clearSplits, replaceSplits } from '$lib/server/transactions/splits';
import { parseDraftAmountCents } from '$lib/domain/splitDraft';
import { countTagsInScope, type TagScopeCount } from '$lib/server/tags/counts';
import {
	applyTagToFilteredSet,
	type BulkTagResult,
	undoBulkTag,
	MAX_BULK_TAG_TRANSACTIONS
} from '$lib/server/tags/bulk';
import { MAX_TAGS_PER_TRANSACTION, normalizeTagName } from '$lib/domain/tags';
import {
	findMatchingCategoryRule,
	parseCategoryRuleInput,
	ROW_MATCH_SELECT
} from '$lib/server/categorization/rules';
import { loadMemberHistory, type MemberHistory } from '$lib/server/categorization/history';
import {
	acceptShownProposals,
	computeSuggestion,
	type ProposalRule,
	loadProposalRules,
	parseShownProposals,
	parseUndoRecord,
	undoAcceptedRows,
	MAX_ACCEPT_ALL_ROWS,
	type AcceptedRow,
	type Proposal
} from '$lib/server/categorization/proposals';
import {
	buildCategoryNatureMap,
	getEffectiveCategory,
	getEffectiveTransactionNature,
	mapTransactionAllocations,
	EFFECTIVE_CATEGORY_SELECT,
	type SplitRow
} from '$lib/server/transactions/nature';
import { splitIndicatorOf } from '$lib/domain/allocation';
import { projectAccountForDetail } from '$lib/server/transactions/accountProjection';
import { displayAccountName, type NameableAccount } from '$lib/server/accounts/projection';
import { transactionAccounts } from '$lib/server/transactions/accountOptions';
import { listNotes } from '$lib/server/transactions/listNotes';
import {
	fileSelected,
	parseFilingRecord,
	parseSelectedIds,
	undoFiling
} from '$lib/server/transactions/selection';
import { loadTransferPartner, loadProposalsWithPage } from '$lib/server/transactions/transferPairs';
import { transferPairActions } from '$lib/server/transactions/transferPairActions';
import {
	buildTransactionWhere,
	normalizeId,
	normalizeIdList,
	resolveUncategorizedCategoryId,
	UNKNOWN_ID
} from '$lib/server/transactions/where';
import { resolveTransactionScope } from '$lib/server/transactions/scope';
import { namedWhenFew } from '$lib/server/transactions/fewMatches';
import { orderMatched, pageIdsByAmount } from '$lib/server/transactions/listOrder';
import { parseTableSort, sortParam } from '$lib/domain/tableSort';
import { TRANSACTION_SORT } from '$lib/domain/transactionSort';
import { parseRowsPerPage, ROWS_PER_PAGE_COOKIE } from '$lib/domain/rowsPerPage';
import { parseColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { isSplitTransaction } from '$lib/server/transactions/splits';
import { countSplitsInScope, userHasAnySplit } from '$lib/server/transactions/splitCounts';
import type { Prisma } from '$lib/server/database/types';
import {
	anonymizeDetailText,
	anonymizeReference,
	truncateText
} from '$lib/server/transactions/anonymize';
import {
	computeFilteredTotals,
	computeForeignTotals,
	tallyTransactions,
	type KindCounts,
	countKinds,
	sumFilteredTotals,
	resolveTransactionType,
	pickMatchedAllocation,
	type FilteredTotals
} from '$lib/server/transactions/totals';
import type { PageServerLoad } from './$types';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { payeeName } from '$lib/server/transactions/payeeName';
import { deleteTransactionWithin } from '$lib/server/transactions/delete';
import { flushReceiptRemovals } from '$lib/server/receipts/removals';
import {
	attachReceipt,
	deleteReceipt,
	linkReceipt,
	listReceipts,
	listWaitingReceipts,
	unlinkReceipt,
	type ReceiptRefusal
} from '$lib/server/receipts/service';
import { readReceiptFile } from '$lib/server/receipts/received';
import { receiptMaxBytes } from '$lib/server/receipts/quota';
import { throughUploadGate } from '$lib/server/receipts/uploadGate';
import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import { receiptRefusalLabel } from '$lib/i18n/receiptLabel';
import {
	logSensitiveCreate,
	logSensitiveDelete,
	logSensitiveUpdate
} from '$lib/server/logging/data';

/** The join row Prisma returns for the `tags` relation, before flattenTagLinks unwraps it. */
interface TagLinkRow {
	tag: { id: string; name: string; colorToken: string };
}

const MAX_MANUAL_CATEGORY_LENGTH = 60;
const MAX_MANUAL_NATURE_LENGTH = 32;
// Defensive cap on the Focus mode stack (see forEachTransactionBatch/rawForClassify removal in
// CLAUDE.md technical debt): ids only, so memory cost is negligible even at the cap, but an
// unbounded findMany on a pathological "everything uncategorized" history is still avoided.
const FOCUS_STACK_CAP = 5000;

/**
 * How many rows wait for a category, and their ids, newest first. A pile under the cap is read whole
 * and sorted here: asked for an order, SQLite goes through every row by date to find the few that
 * match, 2.2 s for 1,000,000 rows (#1900).
 */
async function readClassifyStack(where: Prisma.TransactionWhereInput) {
	const uncategorizedCount = await prisma.transaction.count({ where });
	if (uncategorizedCount === 0) return { uncategorizedCount, classifyStackIds: [] };
	if (uncategorizedCount > FOCUS_STACK_CAP) {
		const newest = await prisma.transaction.findMany({
			where,
			select: { id: true },
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: FOCUS_STACK_CAP
		});
		return { uncategorizedCount, classifyStackIds: newest.map(({ id }) => id) };
	}
	const pile = await prisma.transaction.findMany({
		where,
		select: { id: true, date: true },
		take: FOCUS_STACK_CAP
	});
	pile.sort((a, b) => b.date.getTime() - a.date.getTime() || (a.id < b.id ? 1 : -1));
	return { uncategorizedCount, classifyStackIds: pile.map(({ id }) => id) };
}

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const user = requireUser(locals.user);
	const page = parsePositiveInteger(url.searchParams.get('page')) ?? 1;
	const selectedId = normalizeId(url.searchParams.get('selected'));

	const [categories, mappings, selectedTransaction, uncategorizedCategoryId, allTags] =
		await Promise.all([
			prisma.category.findMany({
				where: { userId: user.id },
				orderBy: { name: 'asc' },
				// `id` is here for the split editor: a part references its category by id, and
				// `replaceSplits` re-resolves that id under the session. The manual-category selector
				// beside it works in NAMES because `Transaction.manualCategory` is a free-text column;
				// the two are not interchangeable and the load hands out both rather than making the
				// page convert between them.
				select: { id: true, name: true }
			}),
			prisma.categoryNatureMapping.findMany({
				where: { userId: user.id },
				orderBy: { categoryName: 'asc' },
				select: { categoryName: true, nature: true }
			}),
			selectedId
				? prisma.transaction.findFirst({
						where: { id: selectedId, userId: user.id },
						select: {
							id: true,
							accountId: true,
							date: true,
							label: true,
							amountCents: true,
							currency: true,
							exponent: true,
							type: true,
							source: true,
							notes: true,
							memberNote: true,
							bankOperationType: true,
							manualCategory: true,
							natureManual: true,
							dedupeKey: true,
							metadataJson: true,
							transferPairId: true,
							createdAt: true,
							updatedAt: true,
							category: { select: { name: true } },
							account: {
								select: {
									name: true,
									// Selected for `displayAccountName` alone: the generic bucket's stored name is
									// the machine's, and the substitution that turns it into a sentence needs the
									// folded key and the institution to know which rows it applies to.
									nameKey: true,
									institution: true,
									netWorthAccount: { select: { name: true } },
									...LOCK_SELECT
								}
							},
							importBatch: {
								select: { id: true, fileName: true, source: true, rowCount: true, createdAt: true }
							},
							// Blast-radius row 42. Ordered by `position` because that order is
							// user-visible rather than incidental: it decides which part carries the
							// rounding cent (1e), and the editor's accessible names — « Montant de la
							// part 2 » — are built from the index it produces.
							splits: {
								select: { categoryId: true, amountCents: true, note: true, position: true },
								orderBy: { position: 'asc' }
							},
							tags: { select: { tag: { select: { id: true, name: true, colorToken: true } } } },
							// #1731: which access token added it, when one did.
							apiCreation: { select: { tokenName: true } }
						}
					})
				: Promise.resolve(null),
			resolveUncategorizedCategoryId(user.id),
			// The whole tag list, not a page of it: MAX_TAGS_PER_TRANSACTION bounds what one
			// transaction carries, and a user's total tag count is small by construction because a
			// tag with no transactions is pruned the moment it loses its last one.
			prisma.tag.findMany({
				where: { userId: user.id },
				orderBy: { name: 'asc' },
				select: { id: true, name: true, colorToken: true }
			})
		]);

	// No authz_fail for a `?selected=` that resolves to nothing: it is the panel's own state, and the
	// page re-runs this load with the id it just deleted after every panel delete, so a line here
	// would be written on each ordinary delete (L4a, code contradiction pass). The panel stays closed.

	const mappingMap = buildCategoryNatureMap(mappings);

	// Resolved BEFORE the scope, because it can change what the scope is.
	//
	// The Répartition control is not rendered until at least one répartition exists. The design's
	// own answer for the moment the last one is removed: "s'il était actif il est d'abord retiré, la
	// ligne de résumé revenant au total complet". Without this the user keeps an ACTIVE filter with
	// no control to clear it — invisible, un-removable except by editing the URL, and narrowing the
	// list to nothing. So the parameter is dropped from the URL the scope is built from, which also
	// makes every href built from `filters` come back clean.
	const splitFilterAvailable = await userHasAnySplit(user.id);
	const scopeUrl = new URL(url);
	if (!splitFilterAvailable) scopeUrl.searchParams.delete('split');

	// Passes `uncategorizedCategoryId` in rather than letting the resolver look it up itself: it is
	// already fetched above (the "à classer" pile needs the same value), so routing the load through
	// the shared resolver costs no extra query.
	const scope = await resolveTransactionScope(user.id, scopeUrl, { uncategorizedCategoryId });
	const { filters } = scope;

	const sort = parseTableSort(url.searchParams.get('sort'), TRANSACTION_SORT);
	// One page of the pile is what « Accept all » posts back, so there the page and the accept's cap
	// are one figure, and the pile keeps its own order.
	const classifying = filters.type === 'classify';
	const pageSize = classifying
		? MAX_ACCEPT_ALL_ROWS
		: parseRowsPerPage(cookies.get(ROWS_PER_PAGE_COOKIE));
	const listSort = classifying ? TRANSACTION_SORT.rest : sort;

	// PR5: under a category filter, the row's own display swaps from the DOMINANT allocation to the
	// MATCHED one (see docs/using/split-transactions.md and mapTransactionListItem below). Folded
	// once, here, the same way `categoryTotalsScope` below folds it once for the band.
	const categoryFilterNameKey = filters.category ? computeNameKey(filters.category) : null;

	// "To classify" pile: independent of the current tab/filters (see classifyStackIds comment
	// below) — always the global uncategorized-by-category set, computed in SQL instead of
	// scanning every transaction into memory (see CLAUDE.md technical debt on rawForClassify).
	const uncategorizedPileWhere = buildTransactionWhere({
		userId: user.id,
		type: 'classify',
		category: '',
		importBatchId: '',
		uncategorizedCategoryId
	});

	// Started here and awaited at the end: on a server engine it runs beside the reads below instead
	// of after them (#1900). Marked as handled, so that another read failing first stays the one error.
	const transferProposalsRead = loadProposalsWithPage(user.id);
	transferProposalsRead.catch(() => {});

	// Same reason, and the longest read of the page on MariaDB (#1917).
	const currencyRead = totalsCurrency(user.id);
	currencyRead.catch(() => {});
	const tallyRead =
		scope.kind === 'sql'
			? currencyRead.then((currency) => tallyTransactions(scope.where, currency))
			: null;
	tallyRead?.catch(() => {});
	const accountsRead = transactionAccounts(user.id);
	accountsRead.catch(() => {});
	// A manual entry is in the currency of its own account, or of the totals before the first one.
	const manualAccountRead = findManualAccount(user.id);
	manualAccountRead.catch(() => {});

	// The rules and the history every proposal on this page reads, loaded as the accept loads them
	// (`loadProposalRules`), so a proposal shown is the one the accept recomputes.
	const [{ uncategorizedCount, classifyStackIds }, history, rules] = await Promise.all([
		readClassifyStack(uncategorizedPileWhere),
		loadMemberHistory(user.id, categories, uncategorizedCategoryId),
		loadProposalRules(user.id, categories)
	]);
	let selectedSuggestion: Proposal | null = null;
	if (selectedTransaction && filters.type === 'classify') {
		const selNat = getEffectiveTransactionNature(
			{
				amountCents: selectedTransaction.amountCents,
				type: resolveTransactionType(selectedTransaction),
				category: getEffectiveCategory(selectedTransaction),
				natureManual: selectedTransaction.natureManual
			},
			mappingMap
		);
		selectedSuggestion = computeSuggestion(
			selectedTransaction,
			selNat.nature,
			rules,
			history,
			mappingMap
		);
	}

	// Spreads EFFECTIVE_CATEGORY_SELECT rather than naming `manualCategory` and `category` by hand,
	// which is what this list did before: `sumFilteredTotals` now answers a per-category question for
	// a regular expression, so this read joined the family of money reads the fragment exists to keep in
	// agreement. Naming the columns here again would have made a fourth copy, and forgetting `splits`
	// would have silently reported a répartie row's whole total under the filtered category.
	const transactionSelect = {
		id: true,
		accountId: true,
		date: true,
		label: true,
		amountCents: true,
		currency: true,
		exponent: true,
		type: true,
		source: true,
		natureManual: true,
		transferPairId: true,
		...EFFECTIVE_CATEGORY_SELECT,
		tags: { select: { tag: { select: { id: true, name: true, colorToken: true } } } },
		_count: { select: { receipts: true } },
		// #1189: the row says which account a paired transfer meets.
		transferPair: {
			select: {
				account: { select: { name: true, nameKey: true, source: true, institution: true } }
			}
		}
	} as const;

	interface TransactionListRow {
		id: string;
		accountId: string;
		date: Date;
		label: string;
		amountCents: number;
		currency: string;
		exponent: number;
		type: string | null;
		source: string;
		manualCategory: string | null;
		natureManual: TransactionNature | null;
		transferPairId: string | null;
		category: { name: string };
		splits: SplitRow[];
		tags: TagLinkRow[];
		_count: { receipts: number };
		transferPair: { account: NameableAccount } | null;
	}

	const queryError = scope.kind === 'invalid' && scope.reasons.regex;
	const dateRangeError = scope.kind === 'invalid' && scope.reasons.range;

	let totalTransactions: number;
	let safePage: number;
	let totalPages: number;
	let transactions: TransactionListRow[];
	let filteredTotals: FilteredTotals;
	// #313, #1453: what the totals band did with rows in another currency (converted at their date,
	// or left out without a rate). The list keeps every row in its own currency.
	let coverage: Coverage = NOTHING_FOREIGN;
	const currency = await currencyRead;
	/** How many rows of each kind the filter matches. */
	let kinds: KindCounts | null = null;
	const readRows = async (ids: string[]): Promise<TransactionListRow[]> => {
		const rows: TransactionListRow[] = await prisma.transaction.findMany({
			where: { userId: user.id, id: { in: ids } },
			select: transactionSelect
		});
		const place = new Map(ids.map((id, index) => [id, index]));
		return rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
	};
	// Set only on the `scan` branch below, to the ids the JS match admitted **on the tag-free scope**.
	// Reused for the tag counts rather than re-running the match: see the comment at `tagCounts`.
	//
	// Tag-free is load-bearing and was wrong once. Taking the ids from the tag-FILTERED match put
	// the tag conjunct back into the count as `id: { in: … }`, undoing the strip below through the
	// most ordinary filter on the page: with `?tag=A&q=foo`, every other tag's count became
	// |A ∩ B ∩ q| instead of |B ∩ q|, so any tag that does not co-occur with A read 0 — and the
	// filter panel makes a zero-count option unselectable. The count added to prevent a filter that
	// returns nothing was instead forbidding filters that return plenty.
	let matchedIds: string[] | null = null;
	// The size of that same tag-free scope, for the dropdown's "Toutes" row. It is NOT
	// `totalTransactions`, which is the tag-FILTERED total: with `?tag=Portugal` active, that would
	// have "Toutes" claim the same figure as "Portugal", i.e. that clearing the filter changes
	// nothing. Equal to it, and computed without a second query, whenever no tag filter is active.
	let tagScopeTotal = 0;
	/** The same ids with the tag filter applied: what the list shows, over every page. */
	let shownIds: string[] | null = null;
	// The one place the "does this filter carry a category dimension" question is asked, so the two
	// totals paths cannot disagree about it. Empty string means no dimension, never "the category
	// whose name is empty".
	const categoryTotalsScope = filters.category
		? { userId: user.id, name: filters.category }
		: undefined;
	if (scope.kind === 'invalid') {
		totalTransactions = 0;
		totalPages = 1;
		safePage = 1;
		transactions = [];
		filteredTotals = { incomeCents: 0, expenseCents: 0 };
	} else if (scope.kind === 'sql') {
		const tally = (await tallyRead)!;
		totalTransactions = tally.count;
		// One extra count, and only when a tag filter is actually on. Without one the two scopes are
		// the same set by construction, so asking twice would buy nothing.
		tagScopeTotal = filters.tagId
			? await prisma.transaction.count({ where: scope.whereWithoutTag })
			: totalTransactions;
		totalPages = Math.max(1, Math.ceil(totalTransactions / pageSize));
		safePage = Math.min(page, totalPages);
		const slice = { skip: (safePage - 1) * pageSize, take: pageSize };
		const readPage = async (): Promise<TransactionListRow[]> => {
			const where = filters.query
				? await namedWhenFew(user.id, scope.where, totalTransactions)
				: scope.where;
			if (where === null) return [];
			if (listSort.key === 'date') {
				return prisma.transaction.findMany({
					where,
					select: transactionSelect,
					// The `id` tiebreak is load-bearing, not decoration. `date` alone is not a total order —
					// a bank import routinely lands a whole day's transactions on one date — and with
					// `skip`/`take` the engine is free to order tied rows differently per query. Two adjacent
					// pages are two queries, so a row could appear on both, or on neither: a user paginating
					// could simply never see a transaction they own, with nothing anywhere reporting it.
					//
					// `forEachTransactionBatch` (the regular expression's scan) and `classifyStackRows` already order by
					// both columns; this was the one paged read that did not, so the list and the scan
					// disagreed about what "the next page" means.
					orderBy: [{ date: listSort.dir }, { id: listSort.dir }],
					...slice
				});
			}
			const ids = await pageIdsByAmount(
				user.id,
				where,
				listSort.dir,
				currency,
				filters.category,
				slice
			);
			return readRows(ids);
		};
		transactions = await readPage();
		// Alongside the count, over the same `where`: the total describes the filtered SET, which
		// is why it is not derived from `transactions` (that is one page of it).
		const [inBase, foreign] = await Promise.all([
			categoryTotalsScope
				? computeFilteredTotals(scope.where, currency, categoryTotalsScope)
				: tally.totals,
			computeForeignTotals(
				user.id,
				scope.where,
				currency,
				categoryTotalsScope?.name,
				tally.foreignCount
			)
		]);
		filteredTotals = {
			incomeCents: inBase.incomeCents + foreign.totals.incomeCents,
			expenseCents: inBase.expenseCents + foreign.totals.expenseCents
		};
		coverage = foreign.coverage;
		kinds = {
			income: tally.baseKinds.income + foreign.kinds.income,
			expense: tally.baseKinds.expense + foreign.kinds.expense
		};
	} else {
		// The scan runs ONCE, on the tag-free scope, and the tag filter is applied to its result in
		// JS. Scanning the tag-filtered scope instead and reusing its ids for the counts is what
		// produced the tautology described at `matchedIds`; scanning twice would be the same rows
		// read twice. The predicate mirrors `tags: { some: { tagId } }` exactly.
		//
		// Only what the match, the order and the totals need, and the relations only under the filter
		// that asks for them: every row of the scope is read here, and one page of them is shown (#1904).
		const select = {
			id: true,
			date: true,
			label: true,
			amountCents: true,
			currency: true,
			exponent: true,
			type: true
		} as const;
		const relations = {
			...select,
			...EFFECTIVE_CATEGORY_SELECT,
			tags: { select: { tagId: true } }
		} as const;
		const matched =
			filters.category || filters.tagId
				? await scope.collect(relations, { tagFree: true })
				: (await scope.collect(select, { tagFree: true })).map((row) => ({
						...row,
						manualCategory: null,
						category: null,
						splits: [],
						tags: []
					}));
		tagScopeTotal = matched.length;
		const filtered = filters.tagId
			? matched.filter((row) => row.tags.some((link) => link.tagId === filters.tagId))
			: matched;
		totalTransactions = filtered.length;
		totalPages = Math.max(1, Math.ceil(totalTransactions / pageSize));
		safePage = Math.min(page, totalPages);
		const ordered = await orderMatched(user.id, filtered, listSort, currency, filters.category);
		transactions = await readRows(
			ordered.slice((safePage - 1) * pageSize, safePage * pageSize).map(({ id }) => id)
		);
		// A regular expression matches in JS, so the SQL aggregate would not see the same set. Same
		// numbers, different source; totals.spec.ts pins the two implementations against one fixture.
		const converted = await convertRows(user.id, filtered, currency);
		filteredTotals = sumFilteredTotals(converted.rows, currency, filters.category || undefined);
		coverage = converted.coverage;
		matchedIds = matched.map((row) => row.id);
		shownIds = filtered.map((row) => row.id);
		kinds = countKinds(filtered);
	}

	/**
	 * A narrowing the user could apply that WOULD fit under the bulk cap, with its real count.
	 *
	 * Offered only when the bulk action would refuse — over `MAX_BULK_TAG_TRANSACTIONS` — and only
	 * when the nature tab is still "Toutes", since that is the dimension being proposed. If neither
	 * half lands under the cap the answer is `null` and the banner offers NOTHING: proposing a route
	 * that cannot help is the /upcoming-bills defect closed in #99, and re-creating it here would be
	 * worse, because this one names a number the user can check.
	 *
	 * The dimension is income-vs-expense rather than the category, because that one is exact in SQL:
	 * `tallyTransactions` gives what `resolveTransactionType` gives row by row (totals.db-smoke.ts
	 * asserts it over the whole type x sign matrix, on all three engines). The effective
	 * CATEGORY is computed in JS from manual overrides and rules, so a SQL groupBy on `categoryId`
	 * would count something the user is not looking at.
	 *
	 * The larger of the two viable halves is chosen: it is the most inclusive narrowing that still
	 * passes, so the user is asked to give up as little as possible.
	 */
	let bulkFallback: { kind: TransactionKind; count: number } | null = null;
	// Gated on the DISCRIMINANT, not on the two derived booleans. `queryError`/`dateRangeError` are
	// a re-derivation of `scope.kind === 'invalid'`, and using them for control flow is what forced
	// the `!` assertions this block used to carry — silencing the compiler on exactly the guarantee
	// `scope.ts` promises it enforces. The equivalence held only while `invalid` meant precisely
	// `range || regex`; a third refusal reason would have made both booleans false on an `invalid`
	// scope, and this block would have queried with `undefined`.
	if (
		scope.kind !== 'invalid' &&
		totalTransactions > MAX_BULK_TAG_TRANSACTIONS &&
		filters.type === 'all'
	) {
		const candidates = (['expense', 'income'] as const).map((kind) => ({
			kind,
			count: kinds?.[kind] ?? 0
		}));
		bulkFallback =
			candidates
				.filter((c) => c.count > 0 && c.count <= MAX_BULK_TAG_TRANSACTIONS)
				.sort((a, b) => b.count - a.count)[0] ?? null;
	}

	let tagCounts: TagScopeCount[] | null = null;
	// Same reason as the block above: narrowed on `scope.kind`, so the tag-free predicate is read
	// off the scope instead of being asserted non-undefined.
	if (scope.kind !== 'invalid') {
		try {
			// A regular expression is matched in JS AFTER the SQL query (see `scope.ts`'s own
			// docstring). Counting over the raw `where` while one is active would count a STRICT SUPERSET of what the user is looking at, so when
			// `matchedIds` was set above, the count is narrowed to exactly that id set instead.
			// The id list is passed separately rather than folded into the where: unbounded, it
			// becomes one `IN (...)` as long as the whole matched set, and SQLite caps host
			// parameters — so a user with enough transactions and a broad enough search silently
			// and permanently got "comptes indisponibles" via the catch below, with no trace
			// anywhere. countTagsInScope chunks it and sums.
			tagCounts = await countTagsInScope(
				user.id,
				scope.kind === 'sql' ? scope.whereWithoutTag : scope.whereWithoutTagBeforeQuery,
				matchedIds
			);
		} catch (error) {
			// Best-effort enrichment: a failure here must never fail the page. The filter panel
			// renders its own "comptes indisponibles" state from a null tagCounts.
			//
			// The error's NAME only, never the error. A Prisma error on a transaction query embeds
			// parameter values, which here means labels and amounts — the banking data this project
			// does not put in logs. Logged at all because the bare catch that preceded this made a
			// systematic failure (an engine limit, a migration drift, a provider-specific groupBy
			// incompatibility) indistinguishable from a transient one, and left no evidence.
			logCountsUnavailable('tags', error);
			tagCounts = null;
		}
	}

	// The per-option counts, a question about the current SCOPE — distinct from
	// `splitFilterAvailable` above, which is user-wide and decides whether the control exists at
	// all. Inferring one from the other is what would make the control vanish the moment a filter
	// narrowed to rows that happen to carry no parts: "un filtre qui s'évapore pendant qu'on
	// l'utilise est pire que le filtre inutile qu'on cherchait à éviter".
	const splitCounts =
		scope.kind === 'invalid'
			? null
			: await countSplitsInScope(
					user.id,
					scope.kind === 'sql' ? scope.whereWithoutSplit : scope.whereWithoutSplitBeforeQuery,
					shownIds,
					{
						// Without a split filter, the scope is the one already counted.
						total: scope.kind === 'sql' && filters.split === 'all' ? totalTransactions : undefined,
						hasSplits: splitFilterAvailable
					}
				).catch((error) => {
					// Best-effort, exactly like tagCounts above, and the name only for the same reason:
					// a Prisma error on a transaction query embeds parameter values, which here means
					// labels and amounts.
					logCountsUnavailable('splits', error);
					return null;
				});

	const [notes, accounts, transferProposals, transferPartner] = await Promise.all([
		listNotes(
			user.id,
			transactions.map((row) => row.id)
		),
		accountsRead,
		transferProposalsRead,
		loadTransferPartner(user.id, selectedTransaction?.transferPairId ?? null)
	]);

	return {
		categoryColors: await readCategoryColors(user.id),
		// An empty list means « none for this filter » or « none yet », and the two need opposite
		// advice. Asked only when the list is empty.
		hasNoTransactions:
			totalTransactions === 0 &&
			(await prisma.transaction.findFirst({
				where: { userId: user.id },
				select: { id: true }
			})) === null,
		transferProposals,
		transferPartner,
		splitFilterAvailable,
		splitCounts,
		transactions: transactions.map((t) => ({
			...mapTransactionListItem(t, mappingMap, rules, history, categoryFilterNameKey),
			note: notes.get(t.id) ?? null
		})),
		columns: parseColumns(cookies.get(TRANSACTION_COLUMNS.cookie), TRANSACTION_COLUMNS),
		selectedTransaction: selectedTransaction
			? mapTransactionDetail(selectedTransaction, mappingMap, categories, uncategorizedCategoryId)
			: null,
		selectedReceipts: selectedTransaction
			? await listReceipts(user.id, selectedTransaction.id)
			: [],
		waitingReceipts: selectedTransaction
			? await listWaitingReceipts(user.id, WAITING_SHOWN)
			: { total: 0, receipts: [] },
		receiptMaxBytes: receiptMaxBytes(),
		manualEntryCurrency: (await manualAccountRead)?.currency ?? (await currencyRead).currency,
		selectedSuggestion,
		categoryOptions: buildCategoryOptions(categories),
		splitCategoryOptions: buildSplitCategoryOptions(categories, uncategorizedCategoryId),
		categories,
		accounts,
		allTags,
		natureOptions: TRANSACTION_NATURES,
		filters: {
			q: filters.query,
			qMode: filters.qMode,
			type: filters.type,
			category: filters.category,
			from: filters.fromParam,
			to: filters.toParam,
			importBatchId: filters.importBatchId,
			// Re-serialized from the PARSED list, never echoed from the raw param: what the page
			// carries forward through pagination is exactly what the query ran on.
			//
			// A list with no usable id matches nothing, and must still say so in the export's address:
			// dropped there, it would hand over the whole history.
			ids: filters.ids ? filters.ids.join(',') || UNKNOWN_ID : '',
			tag: filters.tagId,
			account: filters.accountId,
			split: filters.split,
			sort: sortParam(sort, TRANSACTION_SORT)
		},
		filteredTotals,
		...coverage,
		tagCounts,
		// How many transactions the current filter matches with the tag dimension REMOVED — the
		// figure the "Toutes" row of the tag dropdown reports. Deliberately outside `pagination`,
		// which describes the list actually being paged and must keep describing exactly that.
		tagScopeTotal,
		bulkFallback,
		queryError,
		dateRangeError,
		// Consumed by PeriodFilter's presets ("Ce mois-ci", "12 derniers mois"...): the component must
		// never read the wall clock itself, or its boundaries stop being testable at a pinned date.
		todayIso: new Date().toISOString().slice(0, 10),
		pagination: {
			page: safePage,
			pageSize,
			totalTransactions,
			totalPages,
			hasPrevious: safePage > 1,
			hasNext: safePage < totalPages
		},
		uncategorizedCount,
		// Always exposed (not gated by `type === 'classify'` like `selectedSuggestion`): the
		// "Mode focus" button lives in the banner shown on every tab, so it needs the full stack
		// to jump to the first uncategorized id regardless of the tab the user is currently on.
		classifyStackIds
	};
};

/** What a bulk tag answers its page, on a filter's results or on the ticked rows. */
function bulkTagAnswer(result: BulkTagResult) {
	if (result.outcome === 'over-tag-cap')
		return fail(400, {
			bulkTagError: m.tags_bulk_error_over_tag_cap({
				count: result.overCapCount,
				max: MAX_TAGS_PER_TRANSACTION
			})
		});
	if (result.outcome === 'too-many')
		return fail(400, {
			bulkTagError: m.tags_bulk_error_too_many({
				count: result.matched,
				limit: MAX_BULK_TAG_TRANSACTIONS
			})
		});

	// No payload for an action that changed nothing. The empty case carries no tag id, so an undo
	// control rendered from it would submit '' and come back as "cannot undo" for an action that
	// did nothing wrong.
	if (result.linkedTransactionIds.length === 0) return { bulkTagEmpty: true };

	return {
		bulkTagResult: {
			tagId: result.tagId,
			tagName: result.tagName,
			// The count APPLIED, never the count the dialog predicted: the set can change between
			// the confirm and the submit, and a banner that reports the stale number is a false
			// claim about what just happened.
			appliedCount: result.linkedTransactionIds.length,
			transactionIds: result.linkedTransactionIds
		}
	};
}

function buildCategoryOptions(categories: Array<{ name: string }>): string[] {
	return categories.map((c) => c.name).sort((left, right) => left.localeCompare(right, 'fr'));
}

/**
 * What a part may be filed under (OD-5). The sentinel is REMOVED FROM THE LIST rather than offered
 * and refused: `replaceSplits` refuses it server-side, and design 1c asks the selector to « exclure
 * la sentinelle de sa liste plutôt que de l'offrir pour la refuser ». Offering an option whose only
 * outcome is a refusal is a control that cannot state its reason.
 *
 * Excluded by ID, not by name. `uncategorizedCategoryId` is resolved through `nameKey`, so a
 * category the user renamed to a different spelling of "uncategorized" is still the sentinel and is
 * still excluded — which a name comparison here would miss.
 */
function buildSplitCategoryOptions(
	categories: Array<{ id: string; name: string }>,
	uncategorizedCategoryId: string | null
): Array<{ value: string; label: string }> {
	return categories
		.filter((category) => category.id !== uncategorizedCategoryId)
		.map((category) => ({ value: category.id, label: category.name }))
		.sort((left, right) => left.label.localeCompare(right.label, 'fr'));
}

/**
 * The category part 1 inherits when a répartition is created (1j-A), resolved to an id.
 *
 * It is the EFFECTIVE category, not `Transaction.categoryId`, and that is the whole content of this
 * function. The parent selector sitting directly above the entry row shows the manual override when
 * one is set; inheriting the imported column underneath it would hand part 1 a category the user is
 * not looking at, on the one gesture whose promise is « zéro risque, une frappe de moins ».
 *
 * Returns null when the effective name matches none of the user's categories — `manualCategory` is a
 * free-text column, so that is reachable rather than theoretical. Part 1 then starts empty, Save is
 * off, and the reason line says why: a legible state rather than a guess.
 */
function resolveInheritedCategoryId(
	effectiveCategoryName: string,
	categories: Array<{ id: string; name: string }>
): string | null {
	const key = computeNameKey(effectiveCategoryName);
	return categories.find((category) => computeNameKey(category.name) === key)?.id ?? null;
}

/** Enough for the receipts of a month of purchases; `/receipts` has them all. */
const WAITING_SHOWN = 100;

const refusal = (reason: ReceiptRefusal) =>
	receiptRefusalLabel(reason, receiptMaxBytes() / 1_000_000);

async function receiveReceipt(userId: string, request: Request) {
	const formData = await request.formData();
	const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
	const file = await readReceiptFile(formData);
	if (!transactionId || 'reason' in file) {
		return fail(400, { receiptError: refusal('reason' in file ? file.reason : 'damaged') });
	}
	const result = await attachReceipt(userId, transactionId, file);
	if (!result.ok) {
		const receiptError = refusal(result.reason);
		if (result.reason === 'transaction') {
			logReferenceRefused(userId, 'transaction');
			return fail(404, { receiptError });
		}
		return fail(400, { receiptError });
	}
	logSensitiveCreate(userId, 'attach_receipt');
	return { receiptAttached: result.id };
}

export const actions: Actions = {
	createTransaction,

	/**
	 * Applies one tag to every transaction the CURRENT FILTERS match.
	 *
	 * The set is rebuilt here from `url.searchParams`, through the same `resolveTransactionScope`
	 * the load uses, and the form's own fields are never consulted for it. A client-supplied id list
	 * would make the count the user confirmed and the set actually written two different things,
	 * which is exactly the gap a forged payload would widen.
	 *
	 * The SQL where is not always the whole set, though. See the `scan` branch below: a regular
	 * expression runs in JS, so reproducing the user's view means reproducing that step too — see `scope.ts`'s
	 * own docstring for why the union shape is what prevents this from silently regressing again.
	 */
	bulkTag: async ({ locals, request, url }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		const tagName = normalizeTagName(getFormValue(formData, 'tagName'));
		if (!tagName) return fail(400, { bulkTagError: m.tags_bulk_error_empty_name() });

		const scope = await resolveTransactionScope(user.id, url);
		if (scope.kind === 'invalid')
			return fail(400, {
				bulkTagError: scope.reasons.range
					? m.tags_bulk_error_invalid_range()
					: m.transactions_error_invalid_regex_query()
			});

		let where: Prisma.TransactionWhereInput;
		if (scope.kind === 'sql') {
			where = scope.where;
		} else {
			const matching = await scope.collect({ id: true, label: true });
			// Refused here rather than inside applyTagToFilteredSet, because that function counts in
			// SQL and this set does not exist in SQL. Same limit, same refusal, one message.
			if (matching.length > MAX_BULK_TAG_TRANSACTIONS)
				return fail(400, {
					bulkTagError: m.tags_bulk_error_too_many({
						count: matching.length,
						limit: MAX_BULK_TAG_TRANSACTIONS
					})
				});
			// Narrowing, never widening: `matching` was collected THROUGH the scope's predicate, so it
			// is already the intersection with every other active filter, `?ids=` included.
			where = { ...scope.whereBeforeQuery, id: { in: matching.map((row) => row.id) } };
		}

		return bulkTagAnswer(await applyTagToFilteredSet(user.id, where, tagName));
	},

	/** The same tag on the rows the member ticked, and on no other. */
	tagSelected: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const tagName = normalizeTagName(getFormValue(formData, 'tagName'));
		if (!tagName) return fail(400, { bulkTagError: m.tags_bulk_error_empty_name() });
		const ids = parseSelectedIds(getFormValue(formData, 'transactionIds'));
		if (!ids) return fail(400, { bulkTagError: m.transactions_error_invalid_transaction() });
		// An id that is not the member's matches no row, as in `?ids=`.
		return bulkTagAnswer(
			await applyTagToFilteredSet(user.id, { userId: user.id, id: { in: ids } }, tagName)
		);
	},

	fileSelected: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const ids = parseSelectedIds(getFormValue(formData, 'transactionIds'));
		if (!ids) return fail(400, { filingError: m.transactions_error_invalid_transaction() });
		const categoryId = normalizeId(getFormValue(formData, 'categoryId'));
		const filing = categoryId ? await fileSelected(user.id, ids, categoryId) : null;
		// authz-exempt: logged by fileSelected, whose userId-scoped lookup refused it
		if (!filing) return fail(400, { filingError: m.categories_error_invalid() });
		// Nothing to undo, nothing to post back.
		const undo = filing.undo.rows.length > 0 ? JSON.stringify(filing.undo) : '';
		return { filing: { ...filing, undo } };
	},

	undoFiling: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const record = parseFilingRecord(getFormValue(await request.formData(), 'undo'));
		if (!record) return fail(400, { filingError: m.tags_bulk_error_undo_failed() });
		return { filingUndone: await undoFiling(user.id, record) };
	},

	undoBulkTag: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		const tagId = normalizeId(getFormValue(formData, 'tagId'));
		if (!tagId) return fail(400, { bulkTagError: m.tags_bulk_error_undo_failed() });

		// Same parser `?ids=` goes through, so a malformed segment is dropped rather than rejecting
		// the whole undo: a partial undo is better than none. Absent and empty both mean "nothing to
		// undo" here, which undoBulkTag treats as a no-op rather than an empty-IN delete.
		const transactionIds = normalizeIdList(getFormValue(formData, 'transactionIds')) ?? [];

		await undoBulkTag(user.id, tagId, transactionIds);
		return { undoBulkTagSuccess: true };
	},

	saveTags: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		if (!transactionId) return fail(400, { tagsError: m.transactions_error_invalid_transaction() });

		// Newline separated, not comma. A tag name may legitimately contain a comma ("Lisbonne,
		// Porto"), while normalizeTagName collapses every whitespace run, so a newline cannot
		// survive inside a stored name and is unambiguous as a separator.
		//
		// An empty field is a legal input meaning "remove every tag", not a validation failure. That
		// is why this filters to a possibly-empty array rather than rejecting one.
		const names = getFormValue(formData, 'tags')
			.split('\n')
			.map((entry) => entry.trim())
			.filter(Boolean);

		// Ownership is the service's job, not this action's: setTransactionTags reads the
		// transaction under (id, userId) before writing anything, and returns 'not-found' for a
		// forged id indistinguishably from one that never existed.
		const outcome = await setTransactionTags(user.id, transactionId, names);
		if (outcome === 'not-found') {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { tagsError: m.transactions_error_transaction_not_found() });
		}
		if (outcome === 'too-many')
			return fail(400, { tagsError: m.tags_error_too_many({ max: MAX_TAGS_PER_TRANSACTION }) });
		return { tagsSuccess: true };
	},

	/**
	 * The editor's single write path (design 1j). Two intents on one action, because "remove the
	 * split" and "replace the parts" are the same gesture from the user's side — both are decided by
	 * pressing Enregistrer, and 1j-C's removal is an INTENTION until then.
	 *
	 * The client sends MAGNITUDES, never signed amounts: MoneyInput refuses a minus by default and
	 * the user types « 60,00 » on an 80,00 € expense. The parent's sign is read here, server-side,
	 * for the same reason the parsing is — the field is a free-text control and the server is the
	 * authority. A stale read cannot produce a bad write: `replaceSplits` re-reads the parent inside
	 * its own transaction and refuses on `sum` or `amount` if the sign it computed disagrees.
	 */
	saveSplits: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		if (!transactionId)
			return fail(400, { splitsError: m.transactions_error_invalid_transaction() });

		if (getFormValue(formData, 'splitIntent') === 'clear') {
			const cleared = await clearSplits(user.id, transactionId);
			if (!cleared.ok) {
				logReferenceRefused(user.id, 'transaction');
				return fail(404, { splitsError: m.transactions_error_transaction_not_found() });
			}
			return { splitsRemoved: true };
		}

		const parent = await prisma.transaction.findFirst({
			where: { id: transactionId, userId: user.id },
			select: { amountCents: true, currency: true, exponent: true }
		});
		if (!parent) {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { splitsError: m.transactions_error_transaction_not_found() });
		}

		const categoryIds = formData.getAll('splitCategoryId').map(String);
		const rawAmounts = formData.getAll('splitAmount').map(String);
		const notes = formData.getAll('splitNote').map(String);
		// Three parallel lists whose alignment IS the part identity. A mismatch means the form was
		// hand-built or a row rendered without one of its three fields, and guessing which part a
		// stray amount belongs to would silently file money under the wrong category.
		if (categoryIds.length !== rawAmounts.length || categoryIds.length !== notes.length)
			return fail(400, { splitsError: m.splits_error_generic() });

		const sign = parent.amountCents < 0 ? -1 : 1;
		const invalidAmountPositions: number[] = [];
		const parts = categoryIds.map((categoryId, index) => {
			const magnitude = parseDraftAmountCents(rawAmounts[index], parent);
			if (magnitude === null || magnitude === 0) invalidAmountPositions.push(index);
			return {
				categoryId,
				amountCents: sign * (magnitude ?? 0),
				note: notes[index] ?? ''
			};
		});
		if (invalidAmountPositions.length > 0)
			return fail(400, {
				splitsError: m.splits_error_invalid_amounts(),
				splitsPositions: invalidAmountPositions
			});

		const outcome = await replaceSplits(user.id, transactionId, parts);
		if (outcome.ok) return { splitsSaved: true, splitsCount: parts.length };

		// Every refusal that names parts carries them through to the panel, 0-based, ALL of them.
		// This is what settles design 1r's own open question — « le refus d'écriture sur catégorie
		// disparue suppose une réponse de conflit identifiant la ou les parts fautives » — so the
		// panel can say « Choisissez une catégorie pour la part 2 » rather than degrade to a generic
		// message, which 1r calls a real degradation.
		switch (outcome.reason) {
			case 'not-found':
				logReferenceRefused(user.id, 'transaction');
				return fail(404, { splitsError: m.transactions_error_transaction_not_found() });
			case 'count':
				return fail(400, { splitsError: m.splits_error_count() });
			case 'sum':
				return fail(400, { splitsError: m.splits_error_sum() });
			case 'amount':
				return fail(400, {
					splitsError: m.splits_error_invalid_amounts(),
					splitsPositions: outcome.positions
				});
			case 'note':
				return fail(400, {
					splitsError: m.splits_error_note(),
					splitsPositions: outcome.positions
				});
			case 'category':
				// `splitsCategoryConflict` is what tells the panel these positions mean « choose a
				// category » rather than « fix this amount ». Every branch here carries positions, so
				// without a discriminator the panel would have to guess the sentence from the count —
				// and 1r's whole point is that the refusal names the part AND says what is wrong with
				// it. A deleted, a foreign and a nonexistent category all land here identically, which
				// is deliberate: the user's remedy is the same in all three.
				return fail(400, {
					splitsCategoryConflict: true,
					splitsError: m.splits_error_category(),
					splitsPositions: outcome.positions
				});
		}
	},

	saveManualCategory: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const categoryResult = parseManualCategory(getFormValue(formData, 'manualCategory'));

		if (!transactionId)
			return fail(400, { manualCategoryError: m.transactions_error_invalid_transaction() });
		if (!categoryResult.ok) return fail(400, { manualCategoryError: categoryResult.error });

		if (categoryResult.value) {
			const cat = await prisma.category.findFirst({
				where: { userId: user.id, nameKey: computeNameKey(categoryResult.value) }
			});
			if (!cat) {
				logReferenceRefused(user.id, 'category');
				return fail(400, { manualCategoryError: m.categories_error_invalid() });
			}
		}

		// `splits: { none: {} }` is the protection, not the check below it: the parent's category is
		// frozen while the transaction is répartie (D1), and an aria-disabled selector is a statement
		// about a DOM node, not about a request. Atomic, so a split landing between the two queries
		// cannot slip through.
		const result = await prisma.transaction.updateMany({
			where: { id: transactionId, userId: user.id, splits: { none: {} } },
			data: manualCategoryUpdate(categoryResult.value, 'member')
		});

		if (result.count === 0) {
			if (await isSplitTransaction(user.id, transactionId))
				return fail(400, { manualCategoryError: m.transactions_error_category_locked_by_split() });
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { manualCategoryError: m.transactions_error_transaction_not_found() });
		}
		// #1521: a member's correction offers a rule, re-derived from the stored row.
		const ruleOffer = categoryResult.value ? await findRuleOffer(user.id, transactionId) : null;
		return { manualCategorySuccess: true, ...(ruleOffer ? { ruleOffer } : {}) };
	},

	createRuleFromCorrection: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		if (!transactionId)
			return fail(400, { ruleOfferError: m.transactions_error_invalid_transaction() });
		const created = await createRuleFromCorrection(user.id, transactionId);
		if (!created) {
			// Only a row that is not the member's is an authorization event; an owned row whose offer
			// lapsed (recategorised, or a rule now files it) is a conflict.
			const owned = await prisma.transaction.count({
				where: { id: transactionId, userId: user.id }
			});
			if (owned) return fail(409, { ruleOfferError: m.transactions_rule_offer_lapsed() });
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { ruleOfferError: m.transactions_error_transaction_not_found() });
		}
		logSensitiveCreate(user.id, 'create_rule');
		return { ruleOfferCreated: true, ...created };
	},

	applyRuleToPast: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const ruleId = normalizeId(getFormValue(formData, 'ruleId'));
		if (!ruleId) return fail(400, { ruleOfferError: m.rules_error_invalid() });
		const appliedCount = await applyRuleToPast(user.id, ruleId);
		if (appliedCount === null) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { ruleOfferError: m.rules_error_invalid() });
		}
		return { ruleOfferApplied: true, appliedCount };
	},

	saveManualNature: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const natureResult = parseManualNature(getFormValue(formData, 'manualNature'));

		if (!transactionId)
			return fail(400, { manualNatureError: m.transactions_error_invalid_transaction() });
		if (!natureResult.ok) return fail(400, { manualNatureError: natureResult.error });

		const result = await prisma.transaction.updateMany({
			where: { id: transactionId, userId: user.id },
			data: { natureManual: natureResult.value }
		});
		if (result.count === 0) {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { manualNatureError: m.transactions_error_transaction_not_found() });
		}
		return { manualNatureSuccess: true };
	},

	/** The last one sent wins, and the same one sent twice changes nothing. */
	saveNote: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const note = normalizeNote(getFormValue(formData, 'note'));

		if (!transactionId) return fail(400, { noteError: m.transactions_error_invalid_transaction() });
		if (note.length > MAX_NOTE_LENGTH)
			return fail(400, { noteError: m.transactions_error_note({ max: MAX_NOTE_LENGTH }) });

		if (!(await saveNote(user.id, transactionId, note))) {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { noteError: m.transactions_error_transaction_not_found() });
		}
		return { noteSuccess: true };
	},

	acceptSuggestion: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const rawCategory = getFormValue(formData, 'category');
		const rawNature = getFormValue(formData, 'nature');

		if (!transactionId)
			return fail(400, { acceptError: m.transactions_error_invalid_transaction() });

		const categoryResult = parseManualCategory(rawCategory);
		if (!categoryResult.ok) return fail(400, { acceptError: categoryResult.error });
		if (!categoryResult.value)
			return fail(400, { acceptError: m.transactions_error_category_required() });

		const cat = await prisma.category.findFirst({
			where: { userId: user.id, nameKey: computeNameKey(categoryResult.value) }
		});
		if (!cat) {
			logReferenceRefused(user.id, 'category');
			return fail(400, { acceptError: m.categories_error_invalid() });
		}

		const natureResult = rawNature.trim()
			? parseManualNature(rawNature)
			: { ok: true as const, value: null };
		if (!natureResult.ok) return fail(400, { acceptError: natureResult.error });

		// `proposed` is the category the page showed as a proposal, empty when it showed none (#1014).
		// It decides two things and can only narrow either one: the author (the proposal accepted as
		// shown, or the member's own pick after editing the card, which their history then learns), and
		// whether the row must still carry no pin, so a proposal computed before the member filed the
		// row by hand never overwrites that choice. With no proposal posted the card is a category
		// editor, as before.
		const proposedResult = parseManualCategory(getFormValue(formData, 'proposed'));
		if (!proposedResult.ok) return fail(400, { acceptError: proposedResult.error });
		const proposed = proposedResult.value;
		const asProposed =
			proposed !== null && computeNameKey(proposed) === computeNameKey(categoryResult.value);

		// The row as the page loaded it (#1231, #1233), compared in the same where as the write, so a
		// pin or a nature set in another tab since is refused rather than overwritten, proposal or not.
		// A proposal is only ever shown on an unpinned row (computeSuggestion), so the pair is no page.
		const seen = parseSeenRow(getFormValue(formData, 'seen'));
		if (!seen || (proposed !== null && seen.category !== null))
			return fail(400, { acceptError: m.transactions_error_invalid_transaction() });

		// Same split guard, same reason as saveManualCategory. Reachable even though the suggestion is
		// only offered inside the classify pile — which no longer contains répartie rows — because a
		// focus session holds its stack for its whole lifetime while another tab can split a row inside it.
		// The key rather than the name: the same comparison on every engine's collation.
		const by = asProposed ? 'acceptedSuggestion' : 'member';
		const result = await prisma.transaction.updateMany({
			where: {
				id: transactionId,
				userId: user.id,
				splits: { none: {} },
				manualCategoryKey: computeNullableNameKey(seen.category),
				natureManual: seen.nature
			},
			data: {
				...manualCategoryUpdate(categoryResult.value, by),
				natureManual: natureResult.value
			}
		});
		if (result.count === 0) {
			if (await isSplitTransaction(user.id, transactionId))
				return fail(400, { acceptError: m.transactions_error_category_locked_by_split() });
			// The member's own row, changed since the page loaded it: their stale page, not a refused
			// reference, so no authz line. `userId` in the same where keeps another member's row on the
			// not-found branch below.
			if ((await prisma.transaction.count({ where: { id: transactionId, userId: user.id } })) > 0)
				return fail(409, { acceptError: m.transactions_error_changed_since() });
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { acceptError: m.transactions_error_transaction_not_found() });
		}
		// No undo without a proposal: the card was then a category editor, as saveManualCategory.
		if (proposed === null) return { acceptSuccess: true };
		const accepted: AcceptedRow = {
			id: transactionId,
			category: categoryResult.value,
			by,
			nature: natureResult.value,
			// What the where above matched, so exactly what this click replaced (#1230).
			previousNature: seen.nature
		};
		return {
			acceptSuccess: true,
			proposalsAccepted: { accepted: 1, changedSince: 0, undo: JSON.stringify([accepted]) }
		};
	},

	// #1230. The page posts the rows it showed with a proposal; what is written is the server's own
	// proposal for each, and only where it is still the one shown (acceptShownProposals).
	acceptAllProposals: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const shown = parseShownProposals(getFormValue(formData, 'proposals'));
		if (!shown) return fail(400, { acceptAllError: m.transactions_accept_all_error() });
		const result = await acceptShownProposals(user.id, shown);
		if (!result.ok) {
			// authz-exempt: logged by acceptShownProposals, the function that ran the userId-scoped lookup
			return fail(404, { acceptAllError: m.transactions_error_transaction_not_found() });
		}
		return {
			proposalsAccepted: {
				accepted: result.accepted.length,
				changedSince: result.changedSince,
				undo: result.accepted.length > 0 ? JSON.stringify(result.accepted) : ''
			}
		};
	},

	undoAcceptedProposals: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const record = parseUndoRecord(getFormValue(formData, 'undo'));
		if (!record) return fail(400, { acceptAllError: m.transactions_accept_all_undo_error() });
		const result = await undoAcceptedRows(user.id, record);
		if (!result.ok) {
			// authz-exempt: logged by undoAcceptedRows, the function that ran the userId-scoped lookup
			return fail(404, { acceptAllError: m.transactions_error_transaction_not_found() });
		}
		return { proposalsUndone: { undone: result.undone, changedSince: result.changedSince } };
	},

	...transferPairActions,

	deleteTransaction: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));

		if (!transactionId)
			return fail(400, { deleteError: m.transactions_error_invalid_transaction() });

		const row = await prisma.transaction.findFirst({
			where: { id: transactionId, userId: user.id },
			select: { date: true, account: { select: LOCK_SELECT } }
		});
		const deleteLocked = row && lockedBy(row);
		if (deleteLocked && getFormValue(formData, 'unlock') !== '1')
			return fail(409, { deleteLocked });

		const count = await prisma.$transaction((tx) =>
			deleteTransactionWithin(tx, user.id, transactionId)
		);

		if (count === 0) {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { deleteError: m.transactions_error_transaction_not_found() });
		}
		await flushReceiptRemovals();
		logSensitiveDelete(user.id, count, 'delete_transaction');
		if (deleteLocked) logSensitiveUpdate(user.id, 'unlock_reconciled');
		return { deleteSuccess: true };
	},

	/** One file per request: the page sends several one after the other, each with its own answer. */
	attachReceipt: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const answer = await throughUploadGate(user.id, request, () =>
			receiveReceipt(user.id, request)
		);
		return answer ?? fail(429, { receiptError: m.receipts_error_busy() });
	},

	/** One or several, in turn: the first refused ends it, and those already linked stay so. */
	linkReceipts: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const ids = [...new Set(formData.getAll('receiptId'))].map((id) =>
			typeof id === 'string' ? normalizeId(id) : null
		);
		if (ids.length > MAX_RECEIPTS_PER_TRANSACTION) {
			return fail(400, { receiptError: refusal('too-many') });
		}
		if (!transactionId) {
			logReferenceRefused(user.id, 'transaction');
			return fail(404, { receiptError: refusal('transaction') });
		}
		for (const id of ids.length > 0 ? ids : [null]) {
			const result = id
				? await linkReceipt(user.id, id, transactionId)
				: ({ ok: false, reason: 'gone' } as const);
			if (result.ok) {
				logSensitiveUpdate(user.id, 'link_receipt');
				continue;
			}
			const receiptError = refusal(result.reason);
			// Both references are the member's own: nothing to report.
			if (result.reason === 'too-many' || result.reason === 'duplicate') {
				return fail(400, { receiptError });
			}
			logReferenceRefused(user.id, result.reason === 'transaction' ? 'transaction' : 'receipt');
			return fail(404, { receiptError });
		}
		return { receiptsLinked: true };
	},

	/** Back among the receipts that wait, for one linked by mistake. */
	unlinkReceipt: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const receiptId = normalizeId(getFormValue(formData, 'receiptId'));
		const transactionId = normalizeId(getFormValue(formData, 'transactionId'));
		const result =
			receiptId && transactionId && (await unlinkReceipt(user.id, receiptId, transactionId));
		if (!result || !result.ok) {
			logReferenceRefused(user.id, 'receipt');
			return fail(404, { receiptError: m.receipts_error_moved() });
		}
		logSensitiveUpdate(user.id, 'unlink_receipt');
		return { receiptUnlinked: true };
	},

	deleteReceipt: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const receiptId = normalizeId(getFormValue(await request.formData(), 'receiptId'));
		if (!receiptId || !(await deleteReceipt(user.id, receiptId))) {
			logReferenceRefused(user.id, 'receipt');
			return fail(404, { receiptError: m.receipts_error_gone() });
		}
		logSensitiveDelete(user.id, 'delete_receipt');
		return { receiptDeleted: true };
	},

	createRule: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const parsed = parseCategoryRuleInput({
			name: getFormValue(formData, 'name'),
			matchText: getFormValue(formData, 'matchText'),
			targetCategory: getFormValue(formData, 'targetCategory'),
			targetNature: getFormValue(formData, 'targetNature'),
			enabled: true
		});

		if (!parsed.ok) return fail(400, { createRuleError: parsed.error });

		const createdRule = await prisma.categoryRule.create({
			data: { userId: user.id, ...parsed.value }
		});
		logSensitiveCreate(user.id, 'create_rule');

		// Focus mode (optional, see createRuleInFocusMode in +page.svelte): as soon as a rule is
		// created, it automatically classifies ALL REMAINING items in the current session's frozen
		// pile that match it — wherever they are in the pile, not just the next consecutive ones
		// (two non-contiguous matches, e.g. positions 5 and 30 out of 43, are both applied; the
		// counter can therefore jump non-contiguously). ONLY against the rule that was just created —
		// never other already-active rules (those only apply on import or via « Apply » on /rules,
		// which remains the only mechanism touching the full history). Reuses
		// findMatchingCategoryRule as-is, no new matching logic.
		// No authz_fail for an id dropped below (L4a design point 6): the page built this list from the
		// user's own pile, so a drop is a row changed since, not a refused reference.
		const focusRemainingIds = formData
			.getAll('focusRemainingIds')
			.map((value) => normalizeId(String(value)))
			.filter((id): id is string => id.length > 0);

		if (focusRemainingIds.length === 0) return { createRuleSuccess: true };

		const candidates = await prisma.transaction.findMany({
			// `splits: { none: {} }` here and on the write below. The stack was frozen when focus mode
			// opened, so a row in it may have been répartie since — and a rule silently overwriting the
			// parent's category would contradict D1 on a transaction the user never named.
			where: {
				userId: user.id,
				id: { in: focusRemainingIds },
				manualCategory: null,
				splits: { none: {} }
			},
			select: ROW_MATCH_SELECT
		});
		const candidateById = new Map(candidates.map((t) => [t.id, t]));

		const autoAppliedIds: string[] = [];
		for (const id of focusRemainingIds) {
			const candidate = candidateById.get(id);
			if (!candidate) continue;
			if (!findMatchingCategoryRule(candidate, [createdRule])) continue;
			autoAppliedIds.push(id);
		}

		if (autoAppliedIds.length > 0) {
			await prisma.transaction.updateMany({
				where: {
					id: { in: autoAppliedIds },
					userId: user.id,
					manualCategory: null,
					splits: { none: {} }
				},
				data: {
					...manualCategoryUpdate(createdRule.targetCategory, 'rule'),
					...(createdRule.targetNature ? { natureManual: createdRule.targetNature } : {})
				}
			});
		}

		return { createRuleSuccess: true, autoAppliedIds };
	}
};

function mapTransactionListItem(
	transaction: {
		id: string;
		accountId: string;
		date: Date;
		label: string;
		amountCents: number;
		currency: string;
		exponent: number;
		type: string | null;
		source: string;
		manualCategory: string | null;
		natureManual: TransactionNature | null;
		transferPairId: string | null;
		category: { name: string };
		splits: SplitRow[];
		tags: TagLinkRow[];
		_count: { receipts: number };
		transferPair: { account: NameableAccount } | null;
	},
	mappingMap: Map<string, TransactionNature>,
	rules: ProposalRule[],
	history: MemberHistory,
	/** The active `?category=` filter, folded once by the caller — `null` when no category filter
	 *  is active. See `matchedCategoryAllocation` below. */
	categoryFilterNameKey: string | null
) {
	const kind = resolveTransactionType(transaction);
	const category = getEffectiveCategory(transaction);
	const nature = getEffectiveTransactionNature(
		{
			amountCents: transaction.amountCents,
			type: kind,
			category,
			natureManual: transaction.natureManual
		},
		mappingMap
	);
	const suggestion = computeSuggestion(transaction, nature.nature, rules, history, mappingMap);

	// Through mapTransactionAllocations, which is the one supported way to read money out of a row —
	// so the indicator resolves each part's nature exactly the way every per-category figure does
	// (OD-4), and a répartition whose parts no longer sum shows its remainder rather than hiding it.
	// Deriving the badge from `transaction.splits` here instead would be a second copy of the rule.
	const allocations = mapTransactionAllocations(transaction, mappingMap);
	const splitIndicator = splitIndicatorOf(allocations);

	/**
	 * PR5: under a category filter, the row's primary amount and displayed category are the
	 * MATCHED allocation's, not the dominant one — a row showing "17,99 €, Abonnements" under
	 * `?category=Loisirs` lied about both what the filter found and how much of it there was (the
	 * band read 7,99 €). `pickMatchedAllocation` is the same function `sumFilteredTotals` calls for
	 * the band's own per-row contribution, so the two cannot drift apart.
	 *
	 * `null` ONLY when no category filter is active.
	 *
	 * A ROW THAT MATCHED BY IDENTITY AND CARRIES NO MATCHING MONEY GETS A ZERO, NOT A `null`, AND THE
	 * DIFFERENCE IS A FALSE FIGURE. `buildTransactionWhere` widens the filter to rows whose PARENT
	 * category matches (OD-1), so a répartition filed under « Revenus » and split entirely into
	 * Salaire and Épargne matches `?category=Revenus` while none of its money went there — the
	 * remainder is zero, so `allocateByCategory` drops it and `pickMatchedAllocation` finds nothing.
	 *
	 * Returning `null` there sent the row back to the pre-filter display: the DOMINANT part's
	 * category and the FULL parent amount. Measured on the fixture — `?category=Revenus` showed one
	 * row reading « Salaire · 2 500,00 € » under a band reading « 0,00 € », and an export containing
	 * no lines at all. Three surfaces, three different answers, and the row's was the only one that
	 * was false: no money in this transaction is Revenus, and « Salaire » is not what the user asked
	 * to see.
	 *
	 * Zero is the truthful figure and it is also the one that keeps Σ rows ≡ band exact, since that
	 * is precisely what this row contributes to the band. The category shown is the PARENT's own —
	 * which is the thing that matched, by identity — and the secondary « sur … » line still names the
	 * parent total, so the row reads "filed here, none of the money is".
	 */
	const matched = categoryFilterNameKey
		? pickMatchedAllocation(allocations, categoryFilterNameKey)
		: null;
	const matchedCategoryAllocation = categoryFilterNameKey
		? {
				// Same rule as `rowNature`/`rowCategory` in +page.svelte always applied together: the
				// nature line must describe the SAME part the category name does. On the identity-match
				// branch that part is the parent itself.
				category: matched ? matched.entry.category : category,
				nature: matched ? matched.entry.nature : nature.nature,
				// Signed, to match `amountCents` below's own convention (income positive, expense
				// negative). `pickMatchedAllocation` returns an unsigned magnitude because
				// `sumFilteredTotals` buckets income and expense separately; the row's own KIND decides
				// the sign here, never a raw part's stored sign — see the doc comment on
				// `MatchedAllocation` for why summing signed values instead would risk a forged pair of
				// opposite-sign parts silently cancelling.
				amountCents: matched
					? kind === 'income'
						? matched.amountCentsAbs
						: -matched.amountCentsAbs
					: 0
			}
		: null;

	const shownLabel = truncateText(transaction.label, 64);
	return {
		id: transaction.id,
		accountId: transaction.accountId,
		date: transaction.date.toISOString().slice(0, 10),
		label: shownLabel,
		payee: payeeName(transaction.label, shownLabel),
		category,
		importedCategory: transaction.category.name,
		manualCategory: transaction.manualCategory,
		isManualCategory: transaction.manualCategory !== null,
		nature: nature.nature,
		natureSource: nature.source,
		manualNature: transaction.natureManual,
		// SIGNED BY DIRECTION, not by whatever the column happens to hold. `import/persist.ts` stores
		// `Math.abs(...)`, so a CSV-imported expense is a POSITIVE row: rendered raw, it read
		// « 90,00 € » beside a seeded expense reading « -80,00 € », with only the rose text colour
		// saying they were the same thing. Applied here rather than in the view so every surface
		// reading this loader — the two list layouts, the delete confirmation, the detail header —
		// gets one answer, and so the rule is not scattered through the template.
		//
		// Through the `kind` already bound above rather than by resolving the type a second time:
		// the two expressions are the same call, and binding it once is what stops them drifting.
		// This line is the merge point of two branches that both rewrote it — the filtered-row work
		// and the signing fix — and neither survives alone.
		amountCents: applyKindSign(transaction.amountCents, kind),
		// The pair the amount is in (#1451): the row is formatted in it, never in a default.
		currency: transaction.currency,
		exponent: transaction.exponent,
		type: kind,
		source: transaction.source,
		tags: flattenTagLinks(transaction.tags),
		// #1189: the paired leg's account, or null. A link, not a nature (CONTEXT.md).
		linkedAccount: transaction.transferPair
			? displayAccountName(transaction.transferPair.account)
			: null,
		receiptCount: transaction._count.receipts,
		// `null` on an unsplit row, and the view renders nothing at all for it. The three fields the
		// desktop cell reads — dominant category, its nature, the count — travel together so the two
		// lines of that cell cannot end up describing different parts.
		splitIndicator,
		// `null` outside a category filter, or when nothing on this row matched one that is (see
		// above). Present, the view reads it in PLACE of splitIndicator's dominant fields (1l keeps
		// deciding the badge's "+N"/"×N" count; only WHICH category/amount is named changes).
		matchedCategoryAllocation,
		suggestion
	};
}

/**
 * Unwraps the join rows Prisma returns for the `tags` relation.
 *
 * The select yields `{ tag: {...} }` wrappers because TransactionTag is an explicit model. Handing
 * that shape to the view would put the join table in the template, where a later `t.tag.name` is
 * one refactor away from a runtime error the load/view boundary hides from the type checker.
 */
function flattenTagLinks(links: TagLinkRow[]): Array<{
	id: string;
	name: string;
	colorToken: string;
}> {
	return links.map((link) => link.tag);
}

function mapTransactionDetail(
	transaction: {
		id: string;
		date: Date;
		label: string;
		amountCents: number;
		currency: string;
		exponent: number;
		type: string | null;
		source: string;
		notes: string | null;
		memberNote: string | null;
		bankOperationType: string | null;
		manualCategory: string | null;
		natureManual: TransactionNature | null;
		dedupeKey: string | null;
		metadataJson: string | null;
		createdAt: Date;
		updatedAt: Date;
		category: { name: string };
		account: {
			name: string;
			nameKey: string | null;
			institution: string | null;
			source: string;
			netWorthAccount: { name: string } | null;
			openingDate: Date | null;
			statementDate: Date | null;
		} | null;
		importBatch: {
			fileName: string | null;
			source: string;
			id: string;
			rowCount: number;
			createdAt: Date;
		} | null;
		tags: TagLinkRow[];
		splits: Array<{
			categoryId: string;
			amountCents: number;
			note: string | null;
			position: number;
		}>;
		apiCreation: { tokenName: string } | null;
	},
	mappingMap: Map<string, TransactionNature>,
	/** The user's categories, id and name, so the effective category can be resolved to an id and
	 *  the sentinel recognised. See `resolveInheritedCategoryId` and `buildSplitCategoryOptions`. */
	splitCategories: Array<{ id: string; name: string }>,
	uncategorizedCategoryId: string | null
) {
	const metadata = parseMetadata(transaction.metadataJson);
	const category = getEffectiveCategory(transaction);
	const splitInheritCategoryId = resolveInheritedCategoryId(category, splitCategories);
	const nature = getEffectiveTransactionNature(
		{
			amountCents: transaction.amountCents,
			type: resolveTransactionType(transaction),
			category,
			natureManual: transaction.natureManual
		},
		mappingMap
	);

	const shownLabel = anonymizeDetailText(transaction.label);
	const note = noteTexts(transaction);
	return {
		id: transaction.id,
		date: transaction.date.toISOString().slice(0, 10),
		// The day of the checked statement that covers it (#187): deleting it then asks to unlock.
		lockedBy: lockedBy(transaction),
		apiToken: transaction.apiCreation?.tokenName || null,
		label: shownLabel,
		payee: payeeName(transaction.label, shownLabel),
		// Signed by direction, for the same reason as in `mapTransactionListItem` above. The split
		// editor reads this too, and is unaffected: `resolveRemainder` normalises by the parent's
		// direction and every other split helper takes `Math.abs`, so the sign changes what the
		// header prints and nothing about what the parts are allowed to be. The server-side write
		// path re-reads the parent row from the database and never trusts this value.
		amountCents: applyKindSign(transaction.amountCents, resolveTransactionType(transaction)),
		// The pair the amount is in (#1451): the detail and the split editor read it, never a default.
		currency: transaction.currency,
		exponent: transaction.exponent,
		type: resolveTransactionType(transaction),
		category,
		importedCategory: transaction.category.name,
		manualCategory: transaction.manualCategory,
		isManualCategory: transaction.manualCategory !== null,
		nature: nature.nature,
		natureSource: nature.source,
		manualNature: transaction.natureManual,
		source: transaction.source,
		// The member's own words, whole: the field beside them saves what it shows.
		notes: note.own,
		reference: metadata.reference ? anonymizeReference(metadata.reference) : null,
		dedupeKey: transaction.dedupeKey ? anonymizeReference(transaction.dedupeKey) : null,
		createdAt: transaction.createdAt.toISOString(),
		updatedAt: transaction.updatedAt.toISOString(),
		account: transaction.account
			? {
					name: transaction.account.name,
					source: transaction.account.source,
					// The pair the panel renders. Both breakpoints read these rather than the two raw
					// fields above, so they cannot drift apart.
					...projectAccountForDetail(transaction.account),
					netWorthAccountName: transaction.account.netWorthAccount?.name ?? null
				}
			: null,
		importBatch: transaction.importBatch
			? {
					id: transaction.importBatch.id,
					fileName: transaction.importBatch.fileName,
					source: transaction.importBatch.source,
					rowCount: transaction.importBatch.rowCount,
					createdAt: transaction.importBatch.createdAt.toISOString()
				}
			: null,
		bankFields: [
			...getAllowedBankFields(metadata.csvFields),
			...(note.bank ? [{ label: m.transactions_bank_text_label(), value: note.bank }] : [])
		],
		bankOperationType: transaction.bankOperationType,
		subcategory: metadata.subcategory,
		// Not run through anonymizeDetailText, unlike the label and the bank's text above. Those hold
		// bank-supplied text this app never authored; a tag name is the user's own word, and folding
		// it would make the editor round-trip a different string than the one they typed.
		tags: flattenTagLinks(transaction.tags),
		// Same reasoning for the note, which is the user's own word too — and it is display-only by
		// §3.2, so nothing downstream searches or groups on it.
		splits: transaction.splits.map((part) => ({
			categoryId: part.categoryId,
			amountCents: part.amountCents,
			note: part.note ?? ''
		})),
		splitInheritCategoryId,
		/**
		 * 1b: the entry row exists only where a répartition could actually begin.
		 *
		 * Two refusals, not one. On the sentinel, because no part may carry it (OD-5) so the first
		 * part would have nowhere to go. And on a transaction that is already répartie, because the
		 * editor itself is what renders there — an entry point beside an open editor is a second door
		 * into a room you are standing in.
		 */
		splitEntryAvailable:
			transaction.splits.length === 0 &&
			splitInheritCategoryId !== null &&
			splitInheritCategoryId !== uncategorizedCategoryId
	};
}

function parseMetadata(value: string | null): {
	reference: string;
	subcategory: string;
	csvFields: Record<string, string>;
} {
	if (!value) return { reference: '', subcategory: '', csvFields: {} };

	try {
		const parsed = JSON.parse(value) as {
			reference?: unknown;
			subcategory?: unknown;
			csvFields?: unknown;
		};

		return {
			reference: typeof parsed.reference === 'string' ? parsed.reference : '',
			subcategory: typeof parsed.subcategory === 'string' ? parsed.subcategory : '',
			csvFields:
				parsed.csvFields && typeof parsed.csvFields === 'object'
					? Object.fromEntries(
							Object.entries(parsed.csvFields).filter(
								(entry): entry is [string, string] => typeof entry[1] === 'string'
							)
						)
					: {}
		};
	} catch {
		return { reference: '', subcategory: '', csvFields: {} };
	}
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function parseManualCategory(
	value: string
): { ok: true; value: string | null } | { ok: false; error: string } {
	const normalized = value.trim().replace(/\s+/g, ' ');
	if (!normalized) return { ok: true, value: null };
	if (/[<>\p{Cc}]/u.test(normalized)) return { ok: false, error: m.categories_error_invalid() };
	if (normalized.length > MAX_MANUAL_CATEGORY_LENGTH) {
		return { ok: false, error: m.transactions_error_category_too_long() };
	}
	return { ok: true, value: normalized };
}

function parseManualNature(
	value: string
): { ok: true; value: TransactionNature | null } | { ok: false; error: string } {
	const normalized = value.trim().slice(0, MAX_MANUAL_NATURE_LENGTH);
	if (!normalized) return { ok: true, value: null };
	if (!isTransactionNature(normalized))
		return { ok: false, error: m.categories_error_invalid_nature() };
	return { ok: true, value: normalized };
}

function parsePositiveInteger(value: string | null): number | null {
	if (!value || !/^\d+$/.test(value)) return null;
	const parsed = Number(value);
	return parsed > 0 ? parsed : null;
}

function getAllowedBankFields(csvFields: Record<string, string>) {
	const allowedLabels = [
		'Libelle simplifie',
		'Libelle operation',
		'Type operation',
		'Categorie',
		'Sous categorie',
		'Informations complementaires',
		'Date de comptabilisation',
		'Date operation',
		'Date de valeur',
		'Pointage operation'
	];

	return allowedLabels
		.map((label) => ({ label, value: csvFields[label] ?? '' }))
		.filter((field) => field.value !== '')
		.map((field) => ({ label: field.label, value: anonymizeDetailText(field.value) }));
}

/**
 * Best-effort filter counts: the error's class name only, through `loggableError`, never the error.
 * A Prisma error on a transaction query embeds parameter values, which here means labels and
 * amounts. Logged at all because a bare catch made a systematic failure indistinguishable from a
 * transient one.
 */
function logCountsUnavailable(kind: 'tags' | 'splits', error: unknown): void {
	log({
		event: EVENT.transactionsCountsUnavailable,
		attributes: { [ATTRIBUTE.countsKind]: kind, [ATTRIBUTE.errorType]: loggableError(error).name }
	});
}

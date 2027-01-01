import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { GENERIC_BUCKET_STORED_NAME } from '$lib/domain/account';
import type { SplitIndicator } from '$lib/domain/allocation';
import { computeNameKey, computeNullableNameKey } from '$lib/server/naming/nameKey';
import { foldForSearch } from '$lib/server/transactions/searchText';
import { normalizeIdList, transactionKindWhere } from '$lib/server/transactions/where';
import { buildTransactionsExportHref, type TransactionFilters } from './hrefs';
// Compared against the message FUNCTION, never a copied literal: a spec that retypes the sentence
// passes while the catalogue says something else, and this one runs in the base locale (English)
// while the app it guards renders French.
import * as m from '$lib/paraglide/messages';

const db = vi.hoisted(() => {
	interface MockTransaction {
		id: string;
		userId: string;
		date: Date;
		label: string;
		amountCents: number;
		currency?: string;
		exponent?: number;
		type: string;
		source: string;
		manualCategory: string | null;
		natureManual: string | null;
		notes: string | null;
		dedupeKey: string | null;
		metadataJson: string | null;
		createdAt: Date;
		updatedAt: Date;
		categoryId: string;
		category: { name: string };
		account: {
			name: string;
			source: string;
			netWorthAccount?: { name: string } | null;
		} | null;
		importBatch: {
			id: string;
			fileName: string | null;
			source: string;
			rowCount: number;
			createdAt: Date;
		} | null;
		tags: Array<{ tag: { id: string; name: string; colorToken: string } }>;
		_count: { receipts: number };
		/** Parts of a répartition, in the shape the real select returns. See matchesWhere's `splits`
		 *  branch for which predicates are modelled and which throw. `position` and `note` are
		 *  optional here because only the DETAIL select reads them; the list select does not, and a
		 *  fixture forced to carry them everywhere would claim a coverage the list does not have. */
		splits: Array<{
			amountCents: number;
			categoryId: string;
			category: { name: string };
			position?: number;
			note?: string | null;
		}>;
	}

	// Category name -> id, mirrors the Prisma unique (userId, name) index used by
	// resolveUncategorizedCategoryId and the `category: { is: { userId, name } } }` relation filter.
	// Literal 'uncategorized' instead of the UNCLASSIFIED_CATEGORY import: vi.hoisted() factories
	// run before ES module imports are initialized, so the imported binding isn't available here.
	const CATEGORY_IDS: Record<string, string> = {
		Alimentation: 'cat-alimentation',
		Autre: 'cat-autre',
		uncategorized: 'cat-uncategorized'
	};

	const transactions: MockTransaction[] = Array.from({ length: 30 }, (_, index) => ({
		id: `transaction-${index + 1}`,
		userId: 'user-a',
		date: new Date(`2026-06-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`),
		label: index === 0 ? 'AUCHAN COURSES' : `Transaction ${index + 1}`,
		amountCents: index % 2 === 0 ? 3_000 : 15_000,
		currency: 'EUR',
		exponent: 2,
		type: index % 2 === 0 ? 'expense' : 'income',
		source: index === 0 ? 'banque_populaire' : 'csv',
		manualCategory: index === 0 ? 'Loisirs' : null,
		natureManual: index === 0 ? 'fee' : null,
		notes: 'AUCHAN 0065 SC 78MAUREPAS | 210626 CB****2593-30,00EUR',
		dedupeKey: '2026-06-22|auchan courses|3000|expense|80FDBFG|export.csv',
		metadataJson: JSON.stringify({
			reference: '80FDBFG',
			csvFields: {
				'Date de comptabilisation': '22/06/2026',
				'Libelle simplifie': 'AUCHAN',
				'Libelle operation': 'AUCHAN 0065 SC 78MAUREPAS',
				Reference: '80FDBFG',
				'Informations complementaires': '210626 CB****2593-30,00EUR',
				'Type operation': 'Carte bancaire',
				Categorie: 'Alimentation',
				'Sous categorie': 'Hyper/supermarche',
				Debit: '-30,00',
				'Date operation': '22/06/2026'
			}
		}),
		createdAt: new Date('2026-06-24T10:00:00.000Z'),
		updatedAt: new Date('2026-06-24T11:00:00.000Z'),
		categoryId: index === 0 ? CATEGORY_IDS.Alimentation : CATEGORY_IDS.Autre,
		category: { name: index === 0 ? 'Alimentation' : 'Autre' },
		// The join-row shape Prisma returns for the relation, wrapper included, so the mapper's
		// flattening is exercised rather than assumed.
		//
		// TWO tags, on two DIFFERENT rows, and that is the minimum shape in which the tag-count
		// strip is observable at all. With only transaction-1 tagged, a load filtered on
		// `?tag=tag-portugal` and one with no filter both produce `[{tag-portugal, 1}]` whether the
		// tag conjunct is stripped from the count scope or not — so the test guarding the strip
		// passed with the strip deleted. tag-pro on a row that does NOT carry tag-portugal is what
		// makes the tautology visible: unstripped, it disappears from the counts entirely.
		// tag-pro deliberately sits on transaction-3, not transaction-2, so the `?q=transaction-2`
		// case below keeps testing an empty count rather than an incidentally non-empty one.
		tags:
			index === 0
				? [{ tag: { id: 'tag-portugal', name: 'Portugal', colorToken: 'lagoon' } }]
				: index === 2
					? [{ tag: { id: 'tag-pro', name: 'Pro', colorToken: 'ochre' } }]
					: [],
		splits: [],
		_count: { receipts: index === 0 ? 2 : 0 },
		account: { name: 'Compte import CSV', source: 'banque_populaire' },
		importBatch: {
			id: 'batch-123456',
			fileName: 'export.csv',
			source: 'banque_populaire',
			rowCount: 30,
			createdAt: new Date('2026-06-24T09:00:00.000Z')
		}
	}));

	// One row belonging to ANOTHER user, so that a `where` which lost its `userId` conjunct has
	// something to leak instead of quietly still passing. Invisible to every other test in this
	// file: they all go through buildTransactionWhere, which filters by userId: 'user-a'.
	transactions.push({
		...transactions[0],
		id: 'transaction-foreign',
		userId: 'user-b',
		label: 'FOREIGN MERCHANT',
		manualCategory: null,
		natureManual: null,
		categoryId: CATEGORY_IDS.Autre,
		category: { name: 'Autre' },
		splits: [],
		_count: { receipts: 0 }
	});

	// A RÉPARTIE row that is otherwise a perfect classify-pile candidate: user-a, no manual
	// category, linked to the sentinel category. Everything about it says "classify me" except the
	// parts, so it is invisible only if the `splits: { none: {} }` conjuncts are actually there —
	// which is what makes every pile-size and classifiable-count assertion in this file a standing
	// guard for them, rather than numbers that would move together and be adjusted.
	//
	// The label deliberately shares no token with any `?q=` or rule fixture in this file ("AUCHAN",
	// "Transaction N", "Loyer", "Mystery"): this row exists to be counted, or not counted, by the
	// pile predicates — not to change what the search tests match.
	transactions.push({
		...transactions[0],
		id: 'transaction-split',
		userId: 'user-a',
		label: 'Achat meuble réparti',
		manualCategory: null,
		natureManual: null,
		categoryId: CATEGORY_IDS.uncategorized,
		category: { name: 'uncategorized' },
		tags: [],
		// `position` and `note` are here because the DETAIL select reads them — the list select does
		// not. Out of order on purpose: the editor must render part 1 first whatever order the rows
		// arrive in, and a fixture already sorted by position cannot tell a working `orderBy` from a
		// missing one.
		splits: [
			{
				amountCents: 1_000,
				position: 1,
				note: 'Anniversaire Léa',
				categoryId: CATEGORY_IDS.Autre,
				category: { name: 'Autre' }
			},
			{
				amountCents: 2_000,
				position: 0,
				note: null,
				categoryId: CATEGORY_IDS.Alimentation,
				category: { name: 'Alimentation' }
			}
		]
	});

	// Faithfully evaluates the subset of Prisma `where` shapes actually used by the app code:
	// scalar equality (userId, type, manualCategory, categoryId, importBatchId...), `id: { in }`,
	// `date: { gte, lt }`, nested `category: { is: { userId, name } } }`, and recursive `OR`/`AND`.
	function matchesWhere(t: MockTransaction, where: Record<string, unknown> | undefined): boolean {
		if (!where) return true;
		for (const [key, value] of Object.entries(where)) {
			if (key === 'OR') {
				if (!(value as Array<Record<string, unknown>>).some((cond) => matchesWhere(t, cond)))
					return false;
				continue;
			}
			if (key === 'AND') {
				if (!(value as Array<Record<string, unknown>>).every((cond) => matchesWhere(t, cond)))
					return false;
				continue;
			}
			// #1453: the foreign half of the totals band reads `NOT: { currency, exponent }`. Falling
			// through would match every row and add the set twice.
			if (key === 'NOT') {
				if (matchesWhere(t, value as Record<string, unknown>)) return false;
				continue;
			}
			if (key === 'category') {
				const is = (value as { is: { userId?: string; nameKey: string } }).is;
				if (computeNameKey(t.category.name) !== is.nameKey) return false;
				if (is.userId && t.userId !== is.userId) return false;
				continue;
			}
			if (key === 'date') {
				const range = value as { gte?: Date; lt?: Date };
				const time = t.date.getTime();
				if (range.gte && time < range.gte.getTime()) return false;
				if (range.lt && time >= range.lt.getTime()) return false;
				continue;
			}
			if (key === 'id') {
				if (typeof value === 'string') {
					if (t.id !== value) return false;
				} else if (value && typeof value === 'object' && 'in' in value) {
					if (!(value as { in: string[] }).in.includes(t.id)) return false;
				}
				continue;
			}
			if (key === 'tags') {
				// The `some` relation filter `?tag=` produces. Handled explicitly because the generic
				// operator branch below would find none of `in`/`notIn`/`gte`/... on it and fall
				// through reporting a match, so every tag-filtered assertion would pass vacuously
				// whether or not the filter worked.
				const some = (value as { some?: { tagId?: string } }).some;
				if (!some) return false;
				if (!t.tags.some((link) => link.tag.id === some.tagId)) return false;
				continue;
			}
			if (key === 'splits') {
				// Same reason the `tags` branch above is explicit: the generic operator branch would
				// find none of `in`/`notIn`/`gte`/... on `{ none: {} }` and fall through reporting a
				// match, so every assertion about répartie rows being excluded would pass whether or
				// not the conjunct was there. Only the predicates the app actually issues are
				// modelled; anything else THROWS rather than being approximated, because a fake that
				// silently widens is one that certifies a broken guard.
				const relation = value as Record<string, unknown>;
				const [operator, ...rest] = Object.keys(relation);
				const filter = (relation[operator] ?? {}) as Record<string, unknown>;
				if (rest.length > 0) {
					throw new Error(
						`page.server.spec mock: unsupported splits filter ${JSON.stringify(value)}`
					);
				}
				if (operator === 'none') {
					if (Object.keys(filter).length > 0) {
						throw new Error(
							`page.server.spec mock: unsupported splits filter ${JSON.stringify(value)}`
						);
					}
					if (t.splits.length > 0) return false;
					continue;
				}
				if (operator !== 'some') {
					throw new Error(
						`page.server.spec mock: unsupported splits filter ${JSON.stringify(value)}`
					);
				}
				if (Object.keys(filter).length === 0) {
					if (t.splits.length === 0) return false;
					continue;
				}
				// The one filtered shape OD-1 issues: `some: { category: { is: { userId, nameKey } } }`.
				// The userId conjunct is evaluated, not skipped — it is the whole reason a part cannot
				// reach another account's category, so a mock that ignored it would report an unscoped
				// predicate as correctly scoped.
				const categoryIs = (filter.category as { is?: { userId?: string; nameKey?: string } })?.is;
				if (!categoryIs || Object.keys(filter).length > 1) {
					throw new Error(
						`page.server.spec mock: unsupported splits filter ${JSON.stringify(value)}`
					);
				}
				if (categoryIs.userId && t.userId !== categoryIs.userId) return false;
				if (!t.splits.some((part) => computeNameKey(part.category.name) === categoryIs.nameKey)) {
					return false;
				}
				continue;
			}
			if (key === 'labelFolded') {
				// Derived like the key below: the column is a pure function of the label.
				if (!foldForSearch(t.label).includes((value as { contains: string }).contains))
					return false;
				continue;
			}
			if (key === 'manualCategoryKey') {
				// Derived, not stored on the fixture: the key is a pure function of the name.
				if (computeNullableNameKey(t.manualCategory) !== value) return false;
				continue;
			}
			// Operator objects on a plain scalar field, e.g. `type: { notIn: [...] }` or
			// `amountCents: { gte: 0 }` — the shapes transactionKindWhere emits (totals.ts).
			if (value && typeof value === 'object' && !(value instanceof Date)) {
				const actual = (t as unknown as Record<string, unknown>)[key];
				const cond = value as {
					in?: unknown[];
					notIn?: unknown[];
					gte?: number;
					gt?: number;
					lte?: number;
					lt?: number;
				};
				if (cond.in && !cond.in.includes(actual)) return false;
				if (cond.notIn && cond.notIn.includes(actual)) return false;
				if (cond.gte !== undefined && !((actual as number) >= cond.gte)) return false;
				if (cond.gt !== undefined && !((actual as number) > cond.gt)) return false;
				if (cond.lte !== undefined && !((actual as number) <= cond.lte)) return false;
				if (cond.lt !== undefined && !((actual as number) < cond.lt)) return false;
				continue;
			}
			// Scalar fields: userId, type, importBatchId, manualCategory, natureManual, categoryId...
			if ((t as unknown as Record<string, unknown>)[key] !== value) return false;
		}
		return true;
	}

	function filterTransactions(where: Record<string, unknown> | undefined): MockTransaction[] {
		// The columns' own defaults (EUR at 2), as the database fills them: a fixture that omits the
		// pair is a EUR row, not a row in no currency (#1453 converts any other pair).
		for (const t of transactions) {
			t.currency ??= 'EUR';
			t.exponent ??= 2;
		}
		return transactions.filter((t) => matchesWhere(t, where));
	}

	/**
	 * The nested `splits.orderBy` is MODELLED, and an unmodelled one THROWS.
	 *
	 * Position order is user-visible on BOTH reads, which is why this is one function rather than a
	 * copy in each. The detail select numbers every field's accessible name from it and decides
	 * which part carries the rounding cent (1e); the list select's indicator breaks a dominant-part
	 * tie on it and lists the parts in it. A fake handing back insertion order would let a select
	 * that forgot `orderBy` pass on any fixture that happened to be sorted — and the répartie
	 * fixture in this file is deliberately NOT sorted, so the two halves only pay off together.
	 */
	function orderSplits(
		row: MockTransaction,
		select: { splits?: { orderBy?: Record<string, string> } } | undefined
	): MockTransaction {
		const splitOrder = select?.splits?.orderBy;
		if (!splitOrder) return row;
		if (JSON.stringify(splitOrder) !== JSON.stringify({ position: 'asc' })) {
			throw new Error(
				`transaction mock does not model splits orderBy ${JSON.stringify(splitOrder)}`
			);
		}
		return {
			...row,
			splits: [...row.splits].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
		};
	}

	return {
		transactions,
		CATEGORY_IDS,
		prisma: {
			// #1451: the base currency is read per member; none stored reads as EUR.
			user: { findUnique: vi.fn(async () => null) },
			transaction: {
				// By stored type, as `tallyTransactions` asks. Any other grouping has nothing here.
				groupBy: vi.fn(async ({ by, where }: { by: string[]; where?: Record<string, unknown> }) => {
					if (by.join() !== 'type') return [];
					const rows = filterTransactions(where);
					return [...new Set(rows.map((row) => row.type))].map((type) => {
						const group = rows.filter((row) => row.type === type);
						return {
							type,
							_count: { _all: group.length },
							_sum: { amountCents: group.reduce((sum, row) => sum + row.amountCents, 0) }
						};
					});
				}),
				// Faithfully applies `where` (see matchesWhere) plus cursor/skip/take pagination —
				// real sorting is delegated to SQLite in production, so this mock trusts the fixture's
				// insertion order as the "already sorted" order instead of re-sorting by `orderBy`
				// (several tests assert on that stable insertion order directly, see the
				// "classifyStackIds (mode focus)" describe block below).
				findMany: vi.fn(
					async ({
						where,
						select,
						skip,
						take,
						cursor
					}: {
						where?: Record<string, unknown>;
						select?: { splits?: { orderBy?: Record<string, string> } };
						skip?: number;
						take?: number;
						cursor?: { id: string };
					} = {}) => {
						let result = filterTransactions(where);
						if (cursor?.id) {
							const idx = result.findIndex((t) => t.id === cursor.id);
							result = idx === -1 ? [] : result.slice(idx + (skip ?? 0));
						} else if (typeof skip === 'number') {
							result = result.slice(skip);
						}
						if (typeof take === 'number') result = result.slice(0, take);
						// Every link has both the tag and its id, which the fixtures leave out.
						return result.map((row) => {
							const tags = row.tags.map((link) => ({ ...link, tagId: link.tag.id }));
							return orderSplits({ ...row, tags }, select);
						});
					}
				),
				count: vi.fn(
					async ({ where }: { where?: Record<string, unknown> } = {}) =>
						filterTransactions(where).length
				),
				aggregate: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
					const matched = filterTransactions(where);
					const sum = matched.reduce((total, t) => total + t.amountCents, 0);
					return { _sum: { amountCents: matched.length > 0 ? sum : null } };
				}),
				// Through `matchesWhere` like every other read, rather than matching on `id` alone: the
				// detail select's `userId` conjunct is the only thing standing between a guessed id and
				// another tenant's transaction, and a fake that ignored it would report a green suite
				// for a load that had lost it.
				//
				// The nested `splits.orderBy` is MODELLED, and an unmodelled one THROWS. Position order
				// is user-visible — it decides which part carries the rounding cent (1e) and numbers
				// every field's accessible name — so a fake quietly handing back insertion order would
				// let a select that forgot `orderBy` pass on a fixture that happened to be sorted.
				findFirst: vi.fn(async ({ where, select }) => {
					const found = transactions.find((item) => matchesWhere(item, where)) ?? null;
					return found === null ? null : orderSplits(found, select);
				}),
				// Delegates to matchesWhere rather than re-implementing a subset of it. The hand-rolled
				// version it replaces honoured `userId`, `id` and `manualCategory` and IGNORED every
				// other conjunct, so a guard added to a write path — `splits: { none: {} }` is the
				// live example — was silently dropped by the very mock the guard's test asserts
				// against, and the test passed with the product broken.
				updateMany: vi.fn(async ({ where, data }) => {
					let count = 0;
					for (const transaction of transactions) {
						if (!matchesWhere(transaction, where)) continue;
						if ('manualCategory' in data) transaction.manualCategory = data.manualCategory;
						// manualCategoryKey rides along with manualCategory in the real write path.
						if ('natureManual' in data) transaction.natureManual = data.natureManual;
						count++;
					}
					return { count };
				}),
				deleteMany: vi.fn(async ({ where }) => {
					// The row's OWN userId against the conjunct, so a foreign id is refused as the real
					// engine refuses it. It compared the conjunct with a constant, which deleted
					// `transaction-foreign` for user-a (found writing the L4a block below).
					const index = transactions.findIndex(
						(item) => item.id === where.id && item.userId === where.userId
					);
					if (index === -1) return { count: 0 };
					transactions.splice(index, 1);
					return { count: 1 };
				})
			},
			categoryNatureMapping: {
				// Alimentation is mapped so that the répartie fixture's dominant PART resolves to a
				// nature its PARENT does not — without it both come out `spending` and the OD-4
				// assertion below compares a value with itself. No list row's EFFECTIVE category is
				// Alimentation (the one row on that category carries a manual « Loisirs »), so this
				// moves nothing except the part.
				findMany: vi.fn(async () => [
					{ categoryName: 'Loisirs', nature: 'investment' },
					{ categoryName: 'Alimentation', nature: 'transfer' }
				])
			},
			// Tallies the fixture's own `tags` links over `filterTransactions(where.transaction)`, so
			// it exercises the SAME `where` semantics as `transaction.findMany`/`count` above rather
			// than a second, divergent notion of what matches. `where.tag` (the userId conjunct
			// countTagsInScope always sends) is read but not enforced here: every linked tag in this
			// fixture already belongs to user-a, and that conjunct's presence is asserted directly in
			// counts.spec.ts against a fake built for exactly that purpose.
			transactionTag: {
				groupBy: vi.fn(async ({ where }: { where: { transaction?: Record<string, unknown> } }) => {
					const tally = new Map<string, number>();
					for (const t of filterTransactions(where.transaction)) {
						for (const link of t.tags) {
							tally.set(link.tag.id, (tally.get(link.tag.id) ?? 0) + 1);
						}
					}
					return [...tally.entries()].map(([tagId, count]) => ({
						tagId,
						_count: { _all: count }
					}));
				})
			},
			tag: {
				findMany: vi.fn(async () => [
					{ id: 'tag-portugal', name: 'Portugal', colorToken: 'lagoon' },
					{ id: 'tag-pro', name: 'Pro', colorToken: 'ochre' }
				])
			},
			transactionSplit: {
				// Counted off the parent fixtures' own `splits` arrays rather than from a second list,
				// so this can never disagree with what matchesWhere's `splits` branch sees. Honours the
				// userId conjunct: isSplitTransaction is a read on a client-supplied id, and a mock that
				// ignored the scope would let its test pass on an unscoped implementation.
				count: vi.fn(
					async ({
						where
					}: {
						where: { transactionId: string; transaction?: { userId?: string } };
					}) => {
						const parent = transactions.find((t) => t.id === where.transactionId);
						if (!parent) return 0;
						if (where.transaction?.userId && parent.userId !== where.transaction.userId) return 0;
						return parent.splits.length;
					}
				),
				// Answers `userHasAnySplit`, off the parent fixtures' own arrays so it cannot disagree
				// with matchesWhere. Honours the tenancy reach: TransactionSplit has no userId column,
				// and `transaction: { userId }` is the entire scope.
				findFirst: vi.fn(async ({ where }: { where: { transaction?: { userId?: string } } }) => {
					const owner = where.transaction?.userId;
					const parent = transactions.find(
						(t) => t.splits.length > 0 && (!owner || t.userId === owner)
					);
					return parent ? { id: `${parent.id}-split-0` } : null;
				}),
				// The parts side of computeFilteredTotals' category branch. Reaches the parent through
				// the SAME matchesWhere the transaction table uses, so the predicate the route builds is
				// evaluated rather than approximated, and evaluates the part's own category scope for
				// the reason the `splits` branch above spells out.
				aggregate: vi.fn(
					async ({
						where
					}: {
						where: {
							category?: { is?: { userId?: string; nameKey?: string } };
							transaction?: Record<string, unknown>;
						};
					}) => {
						let sum = 0;
						let matched = 0;
						for (const parent of transactions) {
							if (!matchesWhere(parent, where.transaction)) continue;
							for (const part of parent.splits) {
								const is = where.category?.is;
								if (is?.userId && parent.userId !== is.userId) continue;
								if (is?.nameKey && computeNameKey(part.category.name) !== is.nameKey) continue;
								sum += part.amountCents;
								matched += 1;
							}
						}
						return { _sum: { amountCents: matched > 0 ? sum : null } };
					}
				)
			},
			category: {
				// `id` is part of this row now: the split editor files a part under a category ID, so a
				// fixture returning names only would let `splitCategoryOptions` ship `value: undefined`
				// and every option would still LOOK right, labels and all.
				findMany: vi.fn(async () => [
					{ id: CATEGORY_IDS.Alimentation, name: 'Alimentation' },
					{ id: CATEGORY_IDS.Autre, name: 'Autre' },
					{ id: CATEGORY_IDS.uncategorized, name: 'uncategorized' }
				]),
				findFirst: vi.fn(async ({ where }: { where: { userId: string; nameKey: string } }) => {
					const found = Object.entries(CATEGORY_IDS).find(
						([name]) => computeNameKey(name) === where.nameKey
					);
					return found ? { id: found[1], name: found[0] } : null;
				})
			},
			categoryRule: {
				findMany: vi.fn(async () => [...categoryRules]),
				create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
					const rule = {
						id: `rule-${categoryRules.length + 1}`,
						isRegex: false,
						enabled: true,
						targetNature: null,
						// The columns' database default, as a real create returns them (#1457).
						accountId: null,
						direction: null,
						amountMinMinor: null,
						amountMaxMinor: null,
						amountCurrency: null,
						amountExponent: null,
						...data
					};
					categoryRules.push(rule as (typeof categoryRules)[number]);
					return rule;
				})
			}
		}
	};
});

// Separate from `db` (vi.hoisted) to stay mutable/resettable per test — categoryRule.create
// pushes rules created in the session here, categoryRule.findMany reads them back (to test
// applyCategoryRules in the same test as the creation, see describe createRule below).
const categoryRules: Array<{
	id: string;
	name: string;
	matchText: string;
	targetCategory: string;
	targetNature: string | null;
	isRegex: boolean;
	enabled: boolean;
	accountId: string | null;
	direction: string | null;
	amountMinMinor: number | null;
	amountMaxMinor: number | null;
	amountCurrency: string | null;
	amountExponent: number | null;
}> = [];

const receiptService = vi.hoisted(() => ({
	attachReceipt: vi.fn(),
	deleteReceipt: vi.fn(),
	linkReceipt: vi.fn(),
	unlinkReceipt: vi.fn(),
	listReceipts: vi.fn(async () => []),
	listWaitingReceipts: vi.fn(async () => ({ total: 0, receipts: [] }))
}));
vi.mock('$lib/server/receipts/service', () => receiptService);
// Before its first entry, a member has no manual account.
vi.mock('$lib/server/budget/dashboard', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/budget/dashboard')>()),
	findManualAccount: vi.fn(async () => null)
}));
/** The files a deletion leaves behind are `receipts.db-smoke.ts`'s subject, on a real engine. */
vi.mock('$lib/server/receipts/removals', () => ({
	queueReceiptFiles: vi.fn(),
	flushReceiptRemovals: vi.fn()
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

// The L4a block at the foot of this file reads the authorization lines, so every line this module
// writes lands here rather than on stdout; nothing else in the file reads it.
vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		logged.push(event);
	}
}));

// The service is mocked rather than exercised: it has its own spec and its own real-engine suite.
// What is under test here is the ACTION's contract with it — how the form field is split, and how
// each outcome maps to a status. Running the real service against the fake prisma would test the
// fake.
const setTransactionTagsMock = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/tags/service', () => ({ setTransactionTags: setTransactionTagsMock }));

// Its own real-engine suite: accountOptions.db-smoke.ts.
const transactionAccountsMock = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/transactions/accountOptions', () => ({
	transactionAccounts: transactionAccountsMock.mockResolvedValue([
		{ id: 'account-1', name: 'Compte joint' }
	])
}));

// Its own real-engine suite too: listNotes.db-smoke.ts.
vi.mock('$lib/server/transactions/listNotes', () => ({
	listNotes: vi.fn(async () => new Map([['transaction-3', 'Avec Marc']]))
}));

// #1189: the proposals are their own read, measured against a real engine in
// transferPairs.db-smoke.ts. Kept out of this fake so `findMany.mock.calls.at(-1)` stays the list.
vi.mock('$lib/server/transactions/transferPairs', () => ({
	loadProposalsWithPage: vi.fn(async () => ({ pairs: [], total: 0, ambiguousCount: 0 })),
	loadTransferPartner: vi.fn(async () => null),
	confirmTransferPairs: vi.fn(),
	undoTransferPairs: vi.fn()
}));

const { applyTagToFilteredSetMock, undoBulkTagMock } = vi.hoisted(() => ({
	applyTagToFilteredSetMock: vi.fn(),
	undoBulkTagMock: vi.fn()
}));
// Passed through by default so the other search assertions run the real JS matcher against the
// fixture; only the over-the-cap case overrides it, because 251 matching rows cannot be seeded.
const collectTransactionsMatchingQueryMock = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/transactions/search', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/transactions/search')>();
	collectTransactionsMatchingQueryMock.mockImplementation(actual.collectTransactionsMatchingQuery);
	return { ...actual, collectTransactionsMatchingQuery: collectTransactionsMatchingQueryMock };
});

vi.mock('$lib/server/tags/bulk', async (importOriginal) => {
	// The cap constant is passed through rather than stubbed: the error message asserts against the
	// real number, so a stub would let the message and the enforcement drift apart.
	const actual = await importOriginal<typeof import('$lib/server/tags/bulk')>();
	return {
		...actual,
		applyTagToFilteredSet: applyTagToFilteredSetMock,
		undoBulkTag: undoBulkTagMock
	};
});

// An interactive transaction hands its callback the same fake, as the single accept reads and
// writes through `tx` (#1230). The fake models no rollback; the all-or-none claim is db-smoke's.
(db.prisma as unknown as { $transaction: unknown }).$transaction = vi.fn(
	async (run: (tx: typeof db.prisma) => unknown) => run(db.prisma)
);

const { applyKindSign } = await import('$lib/domain/transaction');
const { ATTRIBUTE: A, EVENT: E } = await import('$lib/server/logging/names');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
const { actions, load } = await import('./+page.server');
// Imported from its own module rather than from `+page.server`, and the move is the point: a page
// server module may export only load/actions/prerender/csr/ssr/trailingSlash/config/entries, so
// exporting a helper there broke `npm run build` while check, the unit suite and lint stayed green.
const { projectAccountForDetail } = await import('$lib/server/transactions/accountProjection');
const { MAX_BULK_TAG_TRANSACTIONS } = await import('$lib/server/tags/bulk');
const testUser = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };

interface TestTransactionPageData {
	hasNoTransactions: boolean;
	columns: string[];
	transactions: Array<{
		id: string;
		suggestion: { category: string; source: string } | null;
		category: string;
		isManualCategory: boolean;
		// Read by the sign block at the foot of this file. Narrow on purpose, like the rest of this
		// interface: a field is added here when an assertion needs it, so the type says what the
		// suite actually reads rather than mirroring the whole payload.
		type: string;
		amountCents: number;
		payee: string;
		note: string | null;
	}>;
	uncategorizedCount: number;
	selectedTransaction: {
		type: string;
		label: string;
		payee: string;
		amountCents: number;
		category: string;
		importedCategory: string;
		manualCategory: string | null;
		manualNature: string | null;
		nature: string;
		natureSource: string;
		isManualCategory: boolean;
		reference: string | null;
		dedupeKey: string | null;
		notes?: string | null;
		bankFields: Array<{ label: string; value: string }>;
		account: {
			name: string;
			source: string;
			netWorthAccountName: string | null;
		} | null;
	} | null;
	pagination: {
		pageSize: number;
		hasNext: boolean;
		totalTransactions: number;
	};
	queryError: boolean;
	classifyStackIds: string[];
	filters: TransactionFilters;
	filteredTotals: { incomeCents: number; expenseCents: number };
	accounts: { id: string; name: string }[];
}

describe('/transactions load', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("offers this member's accounts to the filter", async () => {
		const data = await runLoad('/transactions');
		expect(data.accounts).toEqual([{ id: 'account-1', name: 'Compte joint' }]);
		expect(transactionAccountsMock).toHaveBeenCalledWith('user-a');
	});

	it('displays a paginated list of 25 transactions by default', async () => {
		expect.assertions(4);

		const data = await runLoad('/transactions');

		expect(data.transactions).toHaveLength(25);
		expect(data.pagination.pageSize).toBe(25);
		expect(data.pagination.hasNext).toBe(true);
		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ skip: 0, take: 25 })
		);
	});

	it('totals the whole filtered set, not the current page', async () => {
		expect.assertions(1);

		// 31 rows for user-a (30 base + transaction-split), PAGE_SIZE is 25: a page-scoped total
		// would report only the expense rows on page 1, not all 16 expense rows' worth (48000).
		// transaction-split is one of them and is COUNTED here on purpose — a répartie transaction
		// is excluded from the classify pile, never from the money the list is summing.
		const data = await runLoad('/transactions');

		expect(data.filteredTotals.expenseCents).toBe(48_000);
	});

	it('reports zero totals when the filter is in error', async () => {
		expect.assertions(1);

		const data = await runLoad('/transactions?qMode=regex&q=%28unclosed');

		expect(data.filteredTotals).toEqual({ incomeCents: 0, expenseCents: 0 });
	});

	it('applies the label search, case- and accent-insensitive', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions?q=auchan');

		expect(data.transactions).toHaveLength(1);
		expect(data.transactions[0].id).toBe('transaction-1');
	});

	it('rejects an invalid regex in the filter (qMode=regex) without crashing', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions?q=%28unclosed&qMode=regex');

		expect(data.transactions).toHaveLength(0);
		expect(data.queryError).toBe(true);
	});

	// `?ids=` is the "Voir les transactions liées" link from /upcoming-bills: raw client input
	// naming rows directly, so these cover the ownership scope, the shape validation and the bound.
	describe('filtre ?ids=', () => {
		it('ne retourne que les transactions demandées', async () => {
			expect.assertions(2);

			const data = await runLoad('/transactions?ids=transaction-3,transaction-7');

			expect(data.transactions.map((t) => t.id)).toEqual(['transaction-3', 'transaction-7']);
			expect(data.filters.ids).toBe('transaction-3,transaction-7');
		});

		it('ne retourne JAMAIS la transaction d’un autre utilisateur, même nommée explicitement', async () => {
			expect.assertions(2);

			const data = await runLoad('/transactions?ids=transaction-foreign,transaction-3');

			expect(data.transactions.map((t) => t.id)).toEqual(['transaction-3']);
			expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						userId: 'user-a',
						id: { in: ['transaction-foreign', 'transaction-3'] }
					})
				})
			);
		});

		it('ne retourne rien quand seule une transaction étrangère est demandée', async () => {
			expect.assertions(1);

			const data = await runLoad('/transactions?ids=transaction-foreign');

			expect(data.transactions).toEqual([]);
		});

		it('ne matche rien (et n’élargit pas à tout l’historique) quand tous les ids sont malformés', async () => {
			expect.assertions(3);

			const data = await runLoad('/transactions?ids=short,%27%3B%20DROP%20TABLE');

			expect(data.transactions).toEqual([]);
			// Carried by the export's address, which has no zero-row page to hide behind.
			const rows = new URLSearchParams(buildTransactionsExportHref(data.filters).split('?')[1]);
			expect(normalizeIdList(rows.get('ids'))).toEqual([]);
			expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({ userId: 'user-a', id: { in: [] } })
				})
			);
		});

		it('s’INTERSECTE avec les autres filtres au lieu de les remplacer', async () => {
			expect.assertions(2);

			// transaction-3 is an expense, transaction-4 an income (index parity, see the fixture).
			const data = await runLoad('/transactions?type=income&ids=transaction-3,transaction-4');

			expect(data.transactions.map((t) => t.id)).toEqual(['transaction-4']);
			expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
				expect.objectContaining({
					where: expect.objectContaining({
						userId: 'user-a',
						OR: transactionKindWhere('income').OR,
						id: { in: ['transaction-3', 'transaction-4'] }
					})
				})
			);
		});

		// The stated reason buildPageHref carries `ids`: 250 ids over 25 per page is 10 pages, so a
		// filtered view that lost the param on page 2 would silently show the whole history instead.
		//
		// The id list is a STRICT SUBSET (26 of the fixture's 30 owned transactions), not the whole
		// fixture: with all 30 ids, dropping the `ids` filter entirely produces identical totals and
		// page contents, so the test could not fail. 26 ids over 25 per page still exercises two
		// pages (25 then 1) while keeping the filtered totals genuinely different from the
		// unfiltered 30.
		it('reste paginé DANS la liste d’ids, page 2 comprise', async () => {
			expect.assertions(3);

			const twentySix = Array.from({ length: 26 }, (_, i) => `transaction-${i + 1}`).join(',');
			const first = await runLoad(`/transactions?ids=${twentySix}`);
			const second = await runLoad(`/transactions?ids=${twentySix}&page=2`);

			expect(first.pagination.totalTransactions).toBe(26);
			expect(first.transactions).toHaveLength(25);
			// 26 owned ids, not the fixture's full 30-row history: the filter survived the second load.
			expect(second.transactions).toHaveLength(1);
		});

		it('borne la liste avant de la passer à Prisma', async () => {
			expect.assertions(1);

			const overLong = Array.from({ length: 2_000 }, (_, index) => `transaction-${index}`).join(
				','
			);
			await runLoad(`/transactions?ids=${overLong}`);

			// The list's own read, found by its shape rather than its position: the totals band's
			// foreign half (#1453) reads after it.
			const call = db.prisma.transaction.findMany.mock.calls
				.map(([args]) => args as { where?: { id?: { in?: string[] } } })
				.find((args) => args.where?.id?.in) as { where: { id: { in: string[] } } };

			expect(call.where.id.in.length).toBeLessThanOrEqual(250);
		});
	});

	it('applique le filtre income/expense', async () => {
		expect.assertions(1);

		await runLoad('/transactions?type=income');

		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				// #1343: the kind predicate, so a row with no stored type is listed by its sign.
				where: expect.objectContaining({ OR: transactionKindWhere('income').OR })
			})
		);
	});

	it('applies the category filter', async () => {
		expect.assertions(1);

		await runLoad('/transactions?category=Alimentation');

		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({
					// Filtered on the folded key on every branch, so "alimentation" and
					// "Alimentation" select the same rows on every database engine.
					OR: [
						{ manualCategoryKey: computeNameKey('Alimentation') },
						{
							AND: [
								{ manualCategory: null },
								{
									category: {
										is: { userId: testUser.id, nameKey: computeNameKey('Alimentation') }
									}
								}
							]
						},
						// OD-1. The parent branches above are kept, not replaced: a répartie row filed
						// under Alimentation still matches on identity even when no part went there.
						{
							splits: {
								some: {
									category: {
										is: { userId: testUser.id, nameKey: computeNameKey('Alimentation') }
									}
								}
							}
						}
					]
				})
			})
		);
	});

	it('filtre les transactions d’un import batch', async () => {
		expect.assertions(1);

		await runLoad('/transactions?importBatch=batch-123456');

		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: expect.objectContaining({ importBatchId: 'batch-123456' })
			})
		);
	});

	it('loads the selected detail with the Banque Populaire metadata', async () => {
		expect.assertions(10);

		const data = await runLoad('/transactions?selected=transaction-1');

		expect(db.prisma.transaction.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: 'transaction-1', userId: testUser.id } })
		);
		expect(data.selectedTransaction?.reference).not.toContain('80FDBFG');
		expect(data.selectedTransaction?.category).toBe('Loisirs');
		expect(data.selectedTransaction?.importedCategory).toBe('Alimentation');
		expect(data.selectedTransaction?.manualCategory).toBe('Loisirs');
		expect(data.selectedTransaction?.manualNature).toBe('fee');
		expect(data.selectedTransaction?.isManualCategory).toBe(true);
		expect(data.selectedTransaction?.bankFields).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ label: 'Libelle operation' }),
				expect.objectContaining({
					label: 'Informations complementaires',
					value: expect.stringContaining('CB****')
				})
			])
		);
		expect(
			data.selectedTransaction?.bankFields.map((field) => field.value).join(' ')
		).not.toContain('2593');
		expect(data.selectedTransaction?.dedupeKey).not.toContain('80FDBFG');
	});

	// #1939. Were the bank's text given as the note, saving the field would store it as the member's.
	it('gives the note of the member whole, and the text of the bank apart and masked', async () => {
		const row = db.transactions[0] as { source: string; notes: string; memberNote?: string | null };
		const before = { ...row };
		const long = `Contrat 1234567890123456, ${'mot '.repeat(40)}fin`;
		const read = async () => {
			const { selectedTransaction } = await runLoad('/transactions?selected=transaction-1');
			const bank = selectedTransaction?.bankFields.find(({ value }) => value.includes('CARTE'));
			return { note: selectedTransaction?.notes, bank: bank?.value };
		};
		try {
			Object.assign(row, { notes: 'CARTE 4242 4242 4242 4242', memberNote: null });
			const masked = await read();
			expect(masked).toEqual({ note: null, bank: expect.not.stringContaining('4242 4242') });
			row.memberNote = long;
			expect(await read()).toEqual({ note: long, bank: masked.bank });
			Object.assign(row, { source: 'manual', notes: long, memberNote: null });
			expect(await read()).toEqual({ note: long, bank: undefined });
		} finally {
			Object.assign(row, before);
		}
	});

	// #1520. The list label is only truncated while the detail label is masked first, and masking
	// glues a card mask onto the merchant: cleaning the SHOWN label would name one row twice.
	it('names the payee from the raw label, the same in the list and in the detail', async () => {
		expect.assertions(2);
		const original = db.transactions[0].label;
		db.transactions[0].label = 'CARTE CB*1234 MONOPRIX 12/03';
		try {
			const list = await runLoad('/transactions');
			const detail = await runLoad('/transactions?selected=transaction-1');
			expect(list.transactions.find((row) => row.id === 'transaction-1')?.payee).toBe('Monoprix');
			expect(detail.selectedTransaction?.payee).toBe('Monoprix');
		} finally {
			db.transactions[0].label = original;
		}
	});

	it('falls back to the masked label when nothing survives cleaning', async () => {
		expect.assertions(1);
		const original = db.transactions[0].label;
		db.transactions[0].label = 'CB*12345678 03/12';
		try {
			const detail = await runLoad('/transactions?selected=transaction-1');
			expect(detail.selectedTransaction?.payee).toBe(detail.selectedTransaction?.label);
		} finally {
			db.transactions[0].label = original;
		}
	});

	it('displays the manual nature with priority in the detail', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions?selected=transaction-1');

		expect(data.selectedTransaction?.nature).toBe('fee');
		expect(data.selectedTransaction?.natureSource).toBe('manual');
	});

	it('exposes the linked NetWorthAccount name on account.netWorthAccountName when the technical Account is linked', async () => {
		expect.assertions(3);

		db.transactions.push({
			id: 'transaction-linked-account',
			userId: 'user-a',
			date: new Date('2026-06-10T00:00:00.000Z'),
			label: 'Loyer',
			amountCents: -80_000,
			type: 'expense',
			source: 'csv',
			manualCategory: null,
			natureManual: null,
			notes: null,
			dedupeKey: 'linked-account-dedupe-key',
			metadataJson: null,
			createdAt: new Date('2026-06-10T10:00:00.000Z'),
			updatedAt: new Date('2026-06-10T10:00:00.000Z'),
			category: { name: 'Alimentation' },
			categoryId: db.CATEGORY_IDS.Alimentation,
			account: {
				name: 'Compte courant',
				source: 'csv',
				netWorthAccount: { name: 'Compte courant Boursorama' }
			},
			importBatch: null,
			tags: [],
			splits: [],
			_count: { receipts: 0 }
		});

		const data = await runLoad('/transactions?selected=transaction-linked-account');

		expect(data.selectedTransaction?.account?.name).toBe('Compte courant');
		expect(data.selectedTransaction?.account?.source).toBe('csv');
		expect(data.selectedTransaction?.account?.netWorthAccountName).toBe(
			'Compte courant Boursorama'
		);

		db.transactions.splice(
			db.transactions.findIndex((t) => t.id === 'transaction-linked-account'),
			1
		);
	});

	it('returns account.netWorthAccountName: null when the technical Account has no NetWorthAccount link', async () => {
		expect.assertions(3);

		db.transactions.push({
			id: 'transaction-unlinked-account',
			userId: 'user-a',
			date: new Date('2026-06-10T00:00:00.000Z'),
			label: 'Loyer',
			amountCents: -80_000,
			type: 'expense',
			source: 'csv',
			manualCategory: null,
			natureManual: null,
			notes: null,
			dedupeKey: 'unlinked-account-dedupe-key',
			metadataJson: null,
			createdAt: new Date('2026-06-10T10:00:00.000Z'),
			updatedAt: new Date('2026-06-10T10:00:00.000Z'),
			category: { name: 'Alimentation' },
			categoryId: db.CATEGORY_IDS.Alimentation,
			account: { name: 'Compte courant', source: 'csv', netWorthAccount: null },
			importBatch: null,
			tags: [],
			splits: [],
			_count: { receipts: 0 }
		});

		const data = await runLoad('/transactions?selected=transaction-unlinked-account');

		expect(data.selectedTransaction?.account?.name).toBe('Compte courant');
		expect(data.selectedTransaction?.account?.source).toBe('csv');
		expect(data.selectedTransaction?.account?.netWorthAccountName).toBeNull();

		db.transactions.splice(
			db.transactions.findIndex((t) => t.id === 'transaction-unlinked-account'),
			1
		);
	});

	it('leaves the whole account field null (no crash) when the transaction has no technical Account at all', async () => {
		expect.assertions(3);

		db.transactions.push({
			id: 'transaction-no-account',
			userId: 'user-a',
			date: new Date('2026-06-10T00:00:00.000Z'),
			label: 'Loyer',
			amountCents: -80_000,
			type: 'expense',
			source: 'csv',
			manualCategory: null,
			natureManual: null,
			notes: null,
			dedupeKey: 'no-account-dedupe-key',
			metadataJson: null,
			createdAt: new Date('2026-06-10T10:00:00.000Z'),
			updatedAt: new Date('2026-06-10T10:00:00.000Z'),
			category: { name: 'Alimentation' },
			categoryId: db.CATEGORY_IDS.Alimentation,
			account: null,
			importBatch: null,
			tags: [],
			splits: [],
			_count: { receipts: 0 }
		});

		const data = await runLoad('/transactions?selected=transaction-no-account');

		expect(data.selectedTransaction).not.toBeNull();
		expect(data.selectedTransaction?.account).toBeNull();
		expect(data.selectedTransaction?.category).toBe('Alimentation');

		db.transactions.splice(
			db.transactions.findIndex((t) => t.id === 'transaction-no-account'),
			1
		);
	});

	it('displays the manual category with priority in the list', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions');

		expect(data.transactions[0].category).toBe('Loisirs');
		expect(data.transactions[0].isManualCategory).toBe(true);
	});

	it("updates the manual category only for the current user's transaction", async () => {
		expect.assertions(3);

		const result = await runSaveManualCategory({
			transactionId: 'transaction-1',
			manualCategory: '  Alimentation  '
		});

		expect(result).toEqual({ manualCategorySuccess: true });
		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith({
			where: { id: 'transaction-1', userId: testUser.id, splits: { none: {} } },
			data: {
				manualCategory: 'Alimentation',
				manualCategoryKey: computeNameKey('Alimentation'),
				manualCategorySource: 'member',
				manualCategorySourceKey: computeNameKey('Alimentation')
			}
		});
		expect(db.transactions[0].manualCategory).toBe('Alimentation');
	});

	it('refuse de modifier une transaction d’un autre user', async () => {
		expect.assertions(2);

		const result = await runSaveManualCategory({
			transactionId: 'other-user-transaction',
			manualCategory: 'Alimentation'
		});

		expect(result.status).toBe(404);
		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith({
			where: { id: 'other-user-transaction', userId: testUser.id, splits: { none: {} } },
			data: {
				manualCategory: 'Alimentation',
				manualCategoryKey: computeNameKey('Alimentation'),
				manualCategorySource: 'member',
				manualCategorySourceKey: computeNameKey('Alimentation')
			}
		});
	});

	it('always creates a rule with isRegex: false via the quick "create a rule from a transaction" flow', async () => {
		expect.assertions(1);

		await runCreateRule({
			name: 'Depuis transaction',
			matchText: 'AUCHAN',
			targetCategory: 'Alimentation'
		});

		expect(db.prisma.categoryRule.create).toHaveBeenCalledWith(
			expect.objectContaining({ data: expect.objectContaining({ isRegex: false }) })
		);
	});

	it('removes the override when the category is empty', async () => {
		expect.assertions(1);

		await runSaveManualCategory({
			transactionId: 'transaction-1',
			manualCategory: '   '
		});

		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith(
			expect.objectContaining({
				data: {
					manualCategory: null,
					manualCategoryKey: null,
					manualCategorySource: null,
					manualCategorySourceKey: null
				}
			})
		);
	});

	// THE PARENT'S CATEGORY IS FROZEN WHILE THE TRANSACTION IS RÉPARTIE, and the protection has to
	// live on the server. The editor's selector is aria-disabled, which is a statement about a DOM
	// node: a second tab that split the row after this form was rendered, a replayed POST, or any
	// scripted request reaches the action with the control's opinion nowhere in the payload.
	//
	// The refusal is a NAMED one rather than a silent no-op. A guard expressed only as a `where`
	// conjunct produces `count === 0`, which this action already reports as "transaction not found"
	// — a false sentence about a row the user is looking at.
	it('refuses to change the manual category of a répartie transaction, by name', async () => {
		expect.assertions(3);

		const result = await runSaveManualCategory({
			transactionId: 'transaction-split',
			manualCategory: 'Alimentation'
		});

		expect(result.status).toBe(400);
		expect((result as { data?: { manualCategoryError?: string } }).data?.manualCategoryError).toBe(
			m.transactions_error_category_locked_by_split()
		);
		expect(db.transactions.find((t) => t.id === 'transaction-split')?.manualCategory).toBeNull();
	});

	it('refuses to accept a suggestion on a répartie transaction, by name', async () => {
		expect.assertions(3);

		const result = await runAcceptSuggestion({
			transactionId: 'transaction-split',
			category: 'alimentation'
		});

		expect(result.status).toBe(400);
		expect((result as { data?: { acceptError?: string } }).data?.acceptError).toBe(
			m.transactions_error_category_locked_by_split()
		);
		expect(db.transactions.find((t) => t.id === 'transaction-split')?.manualCategory).toBeNull();
	});

	it('rejects a manual category that is too long', async () => {
		expect.assertions(2);

		const result = await runSaveManualCategory({
			transactionId: 'transaction-1',
			manualCategory: 'x'.repeat(61)
		});

		expect(result.status).toBe(400);
		expect(db.prisma.transaction.updateMany).not.toHaveBeenCalled();
	});

	it('rejects control characters in the manual category', async () => {
		expect.assertions(2);

		const result = await runSaveManualCategory({
			transactionId: 'transaction-1',
			manualCategory: 'Santé\u0000'
		});

		expect(result.status).toBe(400);
		expect(db.prisma.transaction.updateMany).not.toHaveBeenCalled();
	});

	it('modifie la nature manuelle uniquement pour la transaction du user courant', async () => {
		expect.assertions(3);

		const result = await runSaveManualNature({
			transactionId: 'transaction-1',
			manualNature: 'investment'
		});

		expect(result).toEqual({ manualNatureSuccess: true });
		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith({
			where: { id: 'transaction-1', userId: testUser.id },
			data: { natureManual: 'investment' }
		});
		expect(db.transactions[0].natureManual).toBe('investment');
	});

	it('resets the manual nature', async () => {
		expect.assertions(1);

		await runSaveManualNature({
			transactionId: 'transaction-1',
			manualNature: ''
		});

		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith(
			expect.objectContaining({ data: { natureManual: null } })
		);
	});

	it('refuse une nature invalide', async () => {
		expect.assertions(2);

		const result = await runSaveManualNature({
			transactionId: 'transaction-1',
			manualNature: 'weird'
		});

		expect(result.status).toBe(400);
		expect(db.prisma.transaction.updateMany).not.toHaveBeenCalled();
	});

	it('permanently deletes a transaction of the current user', async () => {
		expect.assertions(3);

		const result = await runDeleteTransaction({ transactionId: 'transaction-2' });

		expect(result).toEqual({ deleteSuccess: true });
		expect(db.prisma.transaction.deleteMany).toHaveBeenCalledWith({
			where: { id: 'transaction-2', userId: testUser.id }
		});
		expect(db.transactions.find((t) => t.id === 'transaction-2')).toBeUndefined();
	});

	it('refuse de supprimer avec un identifiant de transaction invalide', async () => {
		expect.assertions(2);

		const result = await runDeleteTransaction({ transactionId: '' });

		expect(result.status).toBe(400);
		expect(db.prisma.transaction.deleteMany).not.toHaveBeenCalled();
	});

	it('refuse de supprimer une transaction d’un autre user', async () => {
		expect.assertions(3);
		const before = db.transactions.length;

		const result = await runDeleteTransaction({ transactionId: 'other-user-transaction' });

		expect(result.status).toBe(404);
		expect(db.prisma.transaction.deleteMany).toHaveBeenCalledWith({
			where: { id: 'other-user-transaction', userId: testUser.id }
		});
		expect(db.transactions.length).toBe(before);
	});
});

describe('/transactions load — "to classify" pile', () => {
	afterEach(() => {
		const index = db.transactions.findIndex((t) => t.id === 'transaction-unclassified');
		if (index !== -1) db.transactions.splice(index, 1);
	});

	it('counts a transaction as "to classify" when its effective category is the UNCLASSIFIED_CATEGORY sentinel (not a translated name)', async () => {
		expect.assertions(2);

		const baseline = await runLoad('/transactions');

		db.transactions.push({
			id: 'transaction-unclassified',
			_count: { receipts: 0 },
			userId: 'user-a',
			date: new Date('2026-06-15T00:00:00.000Z'),
			label: 'Mystery payment',
			amountCents: -2_000,
			type: 'expense',
			source: 'csv',
			manualCategory: null,
			natureManual: null,
			notes: null,
			dedupeKey: 'mystery-dedupe-key',
			metadataJson: null,
			createdAt: new Date('2026-06-15T10:00:00.000Z'),
			updatedAt: new Date('2026-06-15T10:00:00.000Z'),
			category: { name: UNCLASSIFIED_CATEGORY },
			categoryId: db.CATEGORY_IDS[UNCLASSIFIED_CATEGORY],
			account: { name: 'Compte import CSV', source: 'csv' },
			importBatch: null,
			tags: [],
			splits: []
		});
		// Targets a category the fixture actually carries. Since #161 a rule whose target no longer
		// resolves to a Category is paused and proposes nothing, so a target of
		// "Loisirs" here would have made this test assert 0 for a reason that has nothing to do
		// with its subject, which is that the UNCLASSIFIED_CATEGORY sentinel counts as classifiable.
		db.prisma.categoryRule.findMany.mockResolvedValueOnce([
			{
				id: 'r1',
				name: 'Regle mystery',
				matchText: 'mystery',
				targetCategory: 'Alimentation',
				targetNature: null,
				isRegex: false,
				enabled: true,
				accountId: null,
				direction: null,
				amountMinMinor: null,
				amountMaxMinor: null,
				amountCurrency: null,
				amountExponent: null
			}
		]);

		// The pile tab, where this row is listed: the default tab's first page is the 25 generated rows.
		const withUnclassified = await runLoad('/transactions?type=classify');

		expect(withUnclassified.uncategorizedCount).toBe(baseline.uncategorizedCount + 1);
		expect(
			withUnclassified.transactions.find((t) => t.id === 'transaction-unclassified')?.suggestion
		).toMatchObject({ category: 'Alimentation', source: 'rule' });
	});
});

describe('/transactions load — classifyStackIds (mode focus)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		const index = db.transactions.findIndex((t) => t.id === 'transaction-focus-unclassified');
		if (index !== -1) db.transactions.splice(index, 1);
	});

	it('computes uncategorizedCount in pure SQL (count) and classifyStackIds via a single capped findMany, never an unbounded full-history scan', async () => {
		const data = await runLoad('/transactions');

		// Every transaction.findMany call issued while loading the page must be bounded — either
		// by an explicit `take` (capped pile / paginated list / batched rule-matching scan) or by
		// an `id: { in }` scope — never a plain "everything for this user" fetch (see CLAUDE.md
		// technical debt: rawForClassify without take, now removed).
		const findManyCalls = db.prisma.transaction.findMany.mock.calls as Array<
			[{ where?: { id?: { in?: string[] } }; take?: number }]
		>;
		expect(findManyCalls.length).toBeGreaterThan(0);
		for (const [args] of findManyCalls) {
			expect(typeof args.take === 'number' || Boolean(args.where?.id?.in)).toBe(true);
		}

		// The capped findMany feeding classifyStackIds is scoped to the current user and ordered by
		// (date desc, id desc) for a stable cursor — see forEachTransactionBatch/classifyStackRows.
		const classifyStackCall = findManyCalls.find(
			(call) => (call[0] as { take?: number }).take === 5000
		);
		expect(classifyStackCall?.[0]).toMatchObject({ where: { userId: testUser.id } });

		// classifyStackIds must be an exact subset of the "Non catégorisé" transactions counted by
		// uncategorizedCount (both derived from the same `classify` where clause), never a
		// disjoint/incomplete pile.
		expect(data.classifyStackIds).toHaveLength(data.uncategorizedCount);
	});

	it('classifyStackIds respects the order returned by rawForClassify (date desc on the Prisma side)', async () => {
		expect.assertions(1);

		db.transactions.push({
			id: 'transaction-focus-unclassified',
			userId: 'user-a',
			date: new Date('2026-06-01T00:00:00.000Z'),
			label: 'Still to classify',
			amountCents: -1_500,
			type: 'expense',
			source: 'csv',
			manualCategory: null,
			natureManual: null,
			notes: null,
			dedupeKey: 'focus-dedupe-key',
			metadataJson: null,
			createdAt: new Date('2026-06-01T09:00:00.000Z'),
			updatedAt: new Date('2026-06-01T09:00:00.000Z'),
			category: { name: UNCLASSIFIED_CATEGORY },
			categoryId: db.CATEGORY_IDS[UNCLASSIFIED_CATEGORY],
			account: { name: 'Compte import CSV', source: 'csv' },
			importBatch: null,
			tags: [],
			splits: [],
			_count: { receipts: 0 }
		});

		const data = await runLoad('/transactions');

		// The findMany mock returns rows in insertion order (real sorting is delegated to
		// SQLite): classifyStackIds must faithfully preserve this order, with no JS-side re-sort.
		// `splits.length === 0` is part of the pile's definition, not a convenience: transaction-split
		// satisfies every other clause here, so without it this oracle would expect a répartie row in
		// the focus stack — which is exactly the state the guard exists to prevent.
		const expectedOrder = db.transactions
			.filter(
				(t) =>
					t.manualCategory === null &&
					t.category.name === UNCLASSIFIED_CATEGORY &&
					t.splits.length === 0
			)
			.map((t) => t.id);
		expect(data.classifyStackIds).toEqual(expectedOrder);
	});
});

describe('createRule — application automatique en mode focus (focusRemainingIds)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		categoryRules.length = 0;
	});

	afterEach(() => {
		const touchedIds = new Set([
			'transaction-5',
			'transaction-6',
			'transaction-10',
			'transaction-15'
		]);
		for (const t of db.transactions) {
			if (touchedIds.has(t.id)) {
				t.manualCategory = null;
				t.natureManual = null;
			}
		}
	});

	it('automatically classifies, among the provided focusRemainingIds, transactions matching the rule that was just created', async () => {
		expect.assertions(3);

		const result = await runCreateRule(
			{ name: 'Regle test', matchText: 'Transaction 5', targetCategory: 'Alimentation' },
			['transaction-5', 'transaction-6']
		);

		expect(result.autoAppliedIds).toEqual(['transaction-5']);
		expect(db.transactions.find((t) => t.id === 'transaction-5')?.manualCategory).toBe(
			'Alimentation'
		);
		expect(db.transactions.find((t) => t.id === 'transaction-6')?.manualCategory).toBeNull();
	});

	it('NEVER touches a transaction outside focusRemainingIds, even if it also matches the rule (no retroactive application to history)', async () => {
		expect.assertions(1);

		// "Transaction" matches almost all uncategorized transactions in the history, but only
		// transaction-5 was passed in focusRemainingIds — the scope must stay strict.
		await runCreateRule(
			{ name: 'Regle large', matchText: 'Transaction', targetCategory: 'Alimentation' },
			['transaction-5']
		);

		expect(db.transactions.find((t) => t.id === 'transaction-6')?.manualCategory).toBeNull();
	});

	// The focus stack is built from the pile, which now excludes répartie rows — so this id can only
	// arrive from a stack frozen before the split existed. That is a real sequence, not a forged
	// request: focus mode holds its stack for the whole session while a second tab can split a row
	// in it. The rule must skip it silently here, unlike the two explicit actions above: the user
	// asked to create a RULE, not to recategorise this particular transaction, so there is no claim
	// to correct — only a row that must not be touched.
	it('never auto-applies a freshly created rule to a répartie transaction still in the frozen stack', async () => {
		expect.assertions(2);

		const result = await runCreateRule(
			{ name: 'Regle meuble', matchText: 'Achat meuble', targetCategory: 'Alimentation' },
			['transaction-split']
		);

		expect(result.autoAppliedIds).toEqual([]);
		expect(db.transactions.find((t) => t.id === 'transaction-split')?.manualCategory).toBeNull();
	});

	it('makes no extra transaction-side calls when focusRemainingIds is absent (existing modal flow unchanged)', async () => {
		expect.assertions(2);

		const result = await runCreateRule({
			name: 'Regle simple',
			matchText: 'AUCHAN',
			targetCategory: 'Alimentation'
		});

		expect(result.autoAppliedIds).toBeUndefined();
		expect(db.prisma.transaction.findMany).not.toHaveBeenCalled();
	});

	it('scans the ENTIRE remaining stack and applies the rule to non-consecutive matches (no stopping at the first non-match)', async () => {
		expect.assertions(4);

		// matchText "5" matche "Transaction 5" et "Transaction 15" (contient le chiffre 5), mais pas
		// "Transaction 10" placed between the two in focusRemainingIds — a scan that stopped at
		// the first non-matching item (transaction-10) would miss transaction-15; the expected
		// behavior is to scan the whole list and apply everywhere it matches.
		const result = await runCreateRule(
			{ name: 'Regle test', matchText: '5', targetCategory: 'Alimentation' },
			['transaction-5', 'transaction-10', 'transaction-15']
		);

		expect(result.autoAppliedIds).toEqual(['transaction-5', 'transaction-15']);
		expect(db.transactions.find((t) => t.id === 'transaction-5')?.manualCategory).toBe(
			'Alimentation'
		);
		expect(db.transactions.find((t) => t.id === 'transaction-10')?.manualCategory).toBeNull();
		expect(db.transactions.find((t) => t.id === 'transaction-15')?.manualCategory).toBe(
			'Alimentation'
		);
	});

	it('only matches against the rule that was just created, never other already-active rules', async () => {
		expect.assertions(2);

		// Pre-existing rule that would match transaction-6 ("Transaction 6"), but the rule that
		// was just created ("Transaction 5") does not match transaction-6: it should not be classified.
		categoryRules.push({
			id: 'existing-rule',
			name: 'Pre-existing rule',
			matchText: 'Transaction 6',
			targetCategory: 'Autre',
			targetNature: null,
			isRegex: false,
			enabled: true,
			accountId: null,
			direction: null,
			amountMinMinor: null,
			amountMaxMinor: null,
			amountCurrency: null,
			amountExponent: null
		});

		const result = await runCreateRule(
			{ name: 'Regle test', matchText: 'Transaction 5', targetCategory: 'Alimentation' },
			['transaction-5', 'transaction-6']
		);

		expect(result.autoAppliedIds).toEqual(['transaction-5']);
		expect(db.transactions.find((t) => t.id === 'transaction-6')?.manualCategory).toBeNull();
	});

	it('writes the manual category key alongside the name', async () => {
		expect.assertions(1);

		// The key column is what every query matches on, so a write that sets the name alone
		// would leave the transaction invisible to the very category it was just pinned to.
		await runCreateRule(
			{ name: 'Regle test', matchText: 'Transaction 5', targetCategory: 'Alimentation' },
			['transaction-5']
		);

		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith(
			expect.objectContaining({
				data: expect.objectContaining({
					manualCategory: 'Alimentation',
					manualCategoryKey: computeNameKey('Alimentation')
				})
			})
		);
	});
});

describe('acceptSuggestion', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		const transaction = db.transactions.find((t) => t.id === 'transaction-5');
		if (transaction) {
			transaction.manualCategory = null;
			transaction.natureManual = null;
		}
	});

	it('writes the manual category key alongside the name', async () => {
		expect.assertions(2);

		const result = await runAcceptSuggestion({
			transactionId: 'transaction-5',
			proposed: 'Alimentation',
			category: 'Alimentation'
		});

		expect(result).toMatchObject({ acceptSuccess: true });
		expect(db.prisma.transaction.updateMany).toHaveBeenCalledWith({
			where: {
				id: 'transaction-5',
				userId: testUser.id,
				splits: { none: {} },
				manualCategoryKey: null,
				natureManual: null
			},
			data: {
				manualCategory: 'Alimentation',
				manualCategoryKey: computeNameKey('Alimentation'),
				manualCategorySource: 'acceptedSuggestion',
				manualCategorySourceKey: computeNameKey('Alimentation'),
				natureManual: null
			}
		});
	});

	it('accepts a category spelled with a different case, since names fold', async () => {
		expect.assertions(1);

		// The validation looks the category up by key, exactly like every other write path:
		// "alimentation" is the same category as "Alimentation", not an invalid one.
		const result = await runAcceptSuggestion({
			transactionId: 'transaction-5',
			category: 'alimentation'
		});

		expect(result).toEqual({ acceptSuccess: true });
	});
});

describe('/transactions load — the Répartition dimension', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('reports the filter as available exactly when the user owns at least one part', async () => {
		expect.assertions(2);

		const data = (await runLoad('/transactions')) as unknown as { splitFilterAvailable: boolean };
		expect(data.splitFilterAvailable).toBe(true);

		// The question is USER-WIDE, not scope-wide: a filter narrowing to rows that carry no parts
		// must not make the control disappear mid-use. `?q=` here matches nothing répartie.
		const narrowed = (await runLoad('/transactions?q=Transaction%205')) as unknown as {
			splitFilterAvailable: boolean;
		};
		expect(narrowed.splitFilterAvailable).toBe(true);
	});

	it('counts both options over the split-FREE scope, so neither row describes itself', async () => {
		expect.assertions(2);

		// With ?split=split active, counting inside the dimension's own filter would report the whole
		// set under "Répartie" and 0 under "Non répartie" — the tautology countTagsInScope documents.
		const data = (await runLoad('/transactions?split=split')) as unknown as {
			splitCounts: { splitCount: number; unsplitCount: number } | null;
		};

		expect(data.splitCounts?.splitCount).toBe(1);
		expect(data.splitCounts?.unsplitCount).toBeGreaterThan(1);
	});

	it('DROPS an active répartition filter when the last part is gone, rather than leaving it stuck', async () => {
		expect.assertions(3);

		const parts = db.transactions.find((t) => t.id === 'transaction-split')?.splits ?? [];
		const saved = [...parts];
		parts.length = 0;
		try {
			const data = (await runLoad('/transactions?split=split')) as unknown as {
				splitFilterAvailable: boolean;
				filters: { split: string };
				pagination: { totalTransactions: number };
			};

			// The control is gone AND the filter is gone with it. Leaving the filter active would
			// strand the user with an invisible narrowing they cannot clear except by editing the URL
			// — and here it narrows to nothing, so the list would simply be empty with no explanation.
			expect(data.splitFilterAvailable).toBe(false);
			expect(data.filters.split).toBe('all');
			expect(data.pagination.totalTransactions).toBeGreaterThan(0);
		} finally {
			parts.push(...saved);
		}
	});
});

/**
 * What the EDITOR needs out of the load (design 1b, 1j-A, OD-5). Three things, and each one is a
 * decision rather than a column: which categories a part may carry, which category part 1 inherits,
 * and whether the entry point exists at all.
 */
describe('/transactions load — what the split editor is handed', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('hands the parts back ordered by position, with the note as a string', async () => {
		expect.assertions(3);

		const data = (await runLoad('/transactions?selected=transaction-split')) as unknown as {
			selectedTransaction: {
				splits: Array<{ categoryId: string; amountCents: number; note: string }>;
			};
		};

		// The fixture stores them position 1 then position 0. Order is user-visible — it decides
		// which part carries the rounding cent — so arriving order is never the answer.
		expect(data.selectedTransaction.splits.map((part) => part.categoryId)).toEqual([
			'cat-alimentation',
			'cat-autre'
		]);
		expect(data.selectedTransaction.splits.map((part) => part.amountCents)).toEqual([2_000, 1_000]);
		// `null` is the column's absence; the editor binds a string field to it. Converting here
		// rather than in the component keeps `''` from meaning two different things downstream.
		expect(data.selectedTransaction.splits.map((part) => part.note)).toEqual([
			'',
			'Anniversaire Léa'
		]);
	});

	it('offers category IDS, and never the sentinel — OD-5, at the only place the UI can obey it', async () => {
		expect.assertions(3);

		const data = (await runLoad('/transactions?selected=transaction-1')) as unknown as {
			splitCategoryOptions: Array<{ value: string; label: string }>;
		};

		// Ids, not names: a part references its category by id, and `replaceSplits` re-resolves that
		// id under the session. Offering names would put a translation step between the two.
		expect(data.splitCategoryOptions).toContainEqual({
			value: 'cat-alimentation',
			label: 'Alimentation'
		});
		expect(data.splitCategoryOptions.some((option) => option.value === 'cat-uncategorized')).toBe(
			false
		);
		// And the list is not empty for the wrong reason — an empty list would satisfy the line above.
		expect(data.splitCategoryOptions.length).toBeGreaterThan(1);
	});

	it('inherits the EFFECTIVE category for part 1, so a manual override wins over the stored one', async () => {
		expect.assertions(2);

		// transaction-4 rather than the more obvious transaction-2: an earlier test in this file
		// deletes transaction-2 through the `delete` mock and does not put it back, so every fixture
		// lookup after it is inherited state rather than the declared one.
		const row = db.transactions.find((t) => t.id === 'transaction-4');
		if (!row) throw new Error('fixture transaction-4 is missing');
		const saved = row.manualCategory;
		try {
			const stored = (await runLoad('/transactions?selected=transaction-4')) as unknown as {
				selectedTransaction: { splitInheritCategoryId: string | null };
			};
			expect(stored.selectedTransaction.splitInheritCategoryId).toBe('cat-autre');

			// 1j-A: « la part 1 hérite de la catégorie du parent », and the parent's category is the
			// one the user is looking at in the selector directly above — the manual one when it is
			// set, never the imported column underneath it.
			row.manualCategory = 'Alimentation';
			const overridden = (await runLoad('/transactions?selected=transaction-4')) as unknown as {
				selectedTransaction: { splitInheritCategoryId: string | null };
			};
			expect(overridden.selectedTransaction.splitInheritCategoryId).toBe('cat-alimentation');
		} finally {
			row.manualCategory = saved;
		}
	});

	it('withholds the entry point on the sentinel, and once the transaction is already split', async () => {
		expect.assertions(4);

		// 1b: « Elle n'apparaît pas sur une transaction dont la catégorie est Non catégorisé : une
		// part ne peut pas porter la sentinelle, une répartition partant de là n'aurait aucune part
		// valide. »
		const row = db.transactions.find((t) => t.id === 'transaction-4');
		if (!row) throw new Error('fixture transaction-4 is missing');
		const saved = row.manualCategory;
		try {
			const ordinary = (await runLoad('/transactions?selected=transaction-4')) as unknown as {
				selectedTransaction: { splitEntryAvailable: boolean };
			};
			expect(ordinary.selectedTransaction.splitEntryAvailable).toBe(true);

			row.manualCategory = UNCLASSIFIED_CATEGORY;
			const sentinel = (await runLoad('/transactions?selected=transaction-4')) as unknown as {
				selectedTransaction: { splitEntryAvailable: boolean };
			};
			expect(sentinel.selectedTransaction.splitEntryAvailable).toBe(false);
		} finally {
			row.manualCategory = saved;
		}

		// Already répartie: the editor is what shows, so an entry point beside it would be a second
		// way in to the panel that is already open.
		//
		// The manual category is set for the length of this assertion, and it is what makes the
		// assertion mean anything. `transaction-split`'s parent category is the SENTINEL, so as it
		// stands the row is refused by the OD-5 clause and the "already split" clause is never
		// reached — deleting that clause left this test green, which is how the substitution was
		// found. Giving it a real effective category is what puts the clause under load, and it is
		// also the ordinary shape of a répartie transaction: §2.3 keeps the parent's category.
		const splitRow = db.transactions.find((t) => t.id === 'transaction-split');
		if (!splitRow) throw new Error('fixture transaction-split is missing');
		const savedSplitCategory = splitRow.manualCategory;
		try {
			splitRow.manualCategory = 'Alimentation';
			const split = (await runLoad('/transactions?selected=transaction-split')) as unknown as {
				selectedTransaction: { splitEntryAvailable: boolean; splitInheritCategoryId: string };
			};
			// Stated so the refusal cannot silently revert to the OD-5 one: this row's effective
			// category is a real, non-sentinel category, and the entry point is still withheld.
			expect(split.selectedTransaction.splitInheritCategoryId).toBe('cat-alimentation');
			expect(split.selectedTransaction.splitEntryAvailable).toBe(false);
		} finally {
			splitRow.manualCategory = savedSplitCategory;
		}
	});
});

/**
 * What the LIST ROW gets (design 1l–1o). The load's whole job here is to hand over a decision it
 * has already made — which category the row prints in place of the parent's, and how many others
 * there are — so the view never re-derives it from parts. Choosing between « +N » and « ×N » is the
 * badge's, and is proven there; the rule itself is proven in domain/allocation.spec.ts.
 */
describe('/transactions load — the row indicator', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('hands a répartie row its dominant category and the count of the OTHERS', async () => {
		expect.assertions(3);
		const data = await runLoad('/transactions?split=split');
		const row = data.transactions.find((t) => t.id === 'transaction-split');
		const indicator = (row as unknown as { splitIndicator: SplitIndicator | null }).splitIndicator;

		// 20,00 € Alimentation against 10,00 € Autre: the cell prints the heavier one, not the
		// parent's category, which on this row is the sentinel and would be false twice over.
		expect(indicator?.dominantCategory).toBe('Alimentation');
		expect(indicator?.otherCategoryCount).toBe(1);
		expect(indicator?.partCount).toBe(2);
	});

	it('lists the parts in POSITION order, which is the order the select asks for', async () => {
		expect.assertions(1);
		const data = await runLoad('/transactions?split=split');
		const row = data.transactions.find((t) => t.id === 'transaction-split');
		const indicator = (row as unknown as { splitIndicator: SplitIndicator | null }).splitIndicator;

		// The fixture stores these the other way round on purpose. A list select that dropped
		// `orderBy: { position: 'asc' }` — or a mock that ignored it — reverses this array, and the
		// tooltip would list the parts in whatever order the rows happened to arrive in.
		expect(indicator?.parts).toEqual([
			{ category: 'Alimentation', amountCents: 2_000 },
			{ category: 'Autre', amountCents: 1_000 }
		]);
	});

	it('leaves every unsplit row without an indicator, so no badge is rendered at all', async () => {
		expect.assertions(2);
		const data = await runLoad('/transactions');
		const unsplit = data.transactions.filter((t) => t.id !== 'transaction-split');
		// Asserted over the whole page rather than one named row: ids come and go in this file (an
		// earlier describe deletes one and never restores it), and a `find` that returns undefined
		// makes the assertion below pass on nothing at all.
		expect(unsplit.length).toBeGreaterThan(0);
		expect(
			unsplit.every(
				(t) => (t as unknown as { splitIndicator: SplitIndicator | null }).splitIndicator === null
			)
		).toBe(true);
	});

	it('takes the nature from the dominant part, not from the parent (OD-4)', async () => {
		expect.assertions(2);
		// This row's PARENT sits on the sentinel category with no mapping, so it falls back to the
		// sign and resolves `spending`; its dominant part sits on Alimentation, which IS mapped, and
		// resolves `transfer`. The two disagreeing is the whole of OD-4 — line 2 of the desktop cell
		// describes the same part line 1 names, never the parent it was restored from.
		const data = await runLoad('/transactions?split=split');
		const row = data.transactions.find((t) => t.id === 'transaction-split');
		const indicator = (row as unknown as { splitIndicator: SplitIndicator | null }).splitIndicator;

		expect((row as unknown as { nature: string }).nature).toBe('spending');
		expect(indicator?.dominantNature).toBe('transfer');
	});
});

describe('/transactions load — matchedCategoryAllocation (PR5)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	interface RowWithMatch {
		id: string;
		amountCents: number;
		matchedCategoryAllocation: { category: string; nature: string; amountCents: number } | null;
	}

	it('is null on every row when no category filter is active', async () => {
		expect.assertions(2);
		const data = await runLoad('/transactions?split=split');
		const rows = data.transactions as unknown as RowWithMatch[];

		expect(rows.length).toBeGreaterThan(0);
		expect(rows.every((row) => row.matchedCategoryAllocation === null)).toBe(true);
	});

	// The defect this whole PR exists for: `?category=Autre` matches transaction-split through its
	// NON-dominant part (10,00 € Autre, against 20,00 € Alimentation), and the row must show the
	// 10,00 € the filter actually found, not the 20,00 € the badge would otherwise lead with.
	it('carries the MATCHED part, not the dominant one, when the filter names the smaller part', async () => {
		expect.assertions(1);
		const data = await runLoad('/transactions?category=Autre&split=split');
		const row = data.transactions.find((t) => t.id === 'transaction-split') as unknown as
			RowWithMatch | undefined;

		// Expense: the row's own kind decides the sign, so the matched fragment reads negative
		// exactly like the row's own total does everywhere else in this file.
		expect(row?.matchedCategoryAllocation).toEqual({
			category: 'Autre',
			nature: 'spending',
			amountCents: -1_000
		});
	});

	it('carries the nature of the MATCHED part too, not the dominant one (OD-4, filtered)', async () => {
		expect.assertions(1);
		// Alimentation is mapped to 'transfer' and is ALSO this row's dominant part — Autre is
		// unmapped and falls back to 'spending'. Filtering on Autre must report 'spending', proving
		// the nature line would follow the matched category rather than repeating the dominant one.
		const data = await runLoad('/transactions?category=Autre&split=split');
		const row = data.transactions.find((t) => t.id === 'transaction-split') as unknown as
			RowWithMatch | undefined;

		expect(row?.matchedCategoryAllocation?.nature).toBe('spending');
	});

	it('equals the parent total for an UNSPLIT row, so no row lies about a transaction it never split', async () => {
		expect.assertions(1);
		// transaction-2 is unsplit and carries category 'Autre' by construction (see the fixture).
		const data = await runLoad('/transactions?category=Autre');
		const row = data.transactions.find((t) => t.id === 'transaction-2') as unknown as
			RowWithMatch | undefined;

		expect(row?.matchedCategoryAllocation?.amountCents).toBe(row?.amountCents);
	});
});

describe('/transactions load — tags', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('exposes the user own tags for the picker and the filter control', async () => {
		expect.assertions(2);

		const data = (await runLoad('/transactions')) as unknown as {
			allTags: Array<{ id: string; name: string; colorToken: string }>;
		};

		expect(data.allTags).toHaveLength(2);
		// The userId conjunct is the whole tenancy guarantee for this list: it feeds the picker and
		// the filter control, so an unscoped read would surface another account's tag names.
		const findMany = db.prisma.tag.findMany as unknown as {
			mock: { calls: Array<[{ where: unknown }]> };
		};
		expect(findMany.mock.calls[0][0].where).toEqual({ userId: 'user-a' });
	});

	it('narrows the list to the tagged transactions when ?tag= is present', async () => {
		expect.assertions(2);

		const data = (await runLoad('/transactions?tag=tag-portugal')) as unknown as {
			transactions: Array<{ id: string }>;
		};

		// Exactly one fixture row carries that tag, out of thirty.
		expect(data.transactions.map((t) => t.id)).toEqual(['transaction-1']);
		expect(data.transactions.length).toBeLessThan(db.transactions.length);
	});

	it('flattens the join rows so the view never reaches through the relation', async () => {
		expect.assertions(1);

		const data = (await runLoad('/transactions')) as unknown as {
			transactions: Array<{ tags: Array<{ id: string; name: string; colorToken: string }> }>;
		};

		// The select returns `{ tag: {...} }` wrappers. Leaving that shape in the payload would put
		// the join table in the view layer, where a later `t.tag.name` is one refactor away from a
		// runtime error no type would catch across the boundary.
		expect(data.transactions[0].tags).toEqual([
			{ id: 'tag-portugal', name: 'Portugal', colorToken: 'lagoon' }
		]);
	});

	// #1917. Each of these reads goes through every row of the member: 1,000,000 of them took 0.2 s
	// apiece on SQLite. Pinned as a number of reads, which no machine makes slower.
	it('reads the whole scope three times, with no other sum or count beside them', async () => {
		const { groupBy, aggregate, count } = db.prisma.transaction;
		for (const read of [groupBy, aggregate, count]) read.mockClear();

		await runLoad('/transactions');

		expect(groupBy.mock.calls.filter(([{ by }]) => by.join() === 'type')).toHaveLength(2);
		expect(aggregate).not.toHaveBeenCalled();
		// The rows in another currency, then two that ask an index for a few rows: the pile to
		// classify, and the rows with parts.
		expect(count).toHaveBeenCalledTimes(3);
	});

	// `lastResortErrors` stops the server on a rejection nobody handles, for every member.
	it('answers a failed currency read as one error, under a search too', async () => {
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		const { user, categoryRule } = db.prisma;
		const down = new Error('database unreachable');
		const currency = vi.mocked(user.findUnique).mockRejectedValue(down);
		const slower = vi.mocked(categoryRule.findMany).mockImplementation(async () => {
			await new Promise((done) => setTimeout(done, 20));
			return [];
		});
		try {
			await expect(runLoad('/transactions?q=carrefour')).rejects.toThrow(down);
			await new Promise((done) => setTimeout(done, 20));
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			process.off('unhandledRejection', unhandled);
			currency.mockReset();
			slower.mockReset();
		}
	});

	it('offers the kind that fits under the cap, with its count, without a search', async () => {
		const own = db.transactions.filter((row) => row.userId === 'user-a');
		const sample = own.find((row) => row.type === 'expense')!;
		const added = Array.from({ length: MAX_BULK_TAG_TRANSACTIONS }, (_, index) => ({
			...sample,
			id: `transaction-more-${index}`
		}));
		db.transactions.push(...added);
		try {
			const data = (await runLoad('/transactions')) as unknown as {
				bulkFallback: { kind: string; count: number } | null;
			};
			const incomes = own.filter((row) => row.type === 'income').length;
			expect(incomes).toBeGreaterThan(0);
			expect(data.bulkFallback).toEqual({ kind: 'income', count: incomes });
		} finally {
			db.transactions.splice(-added.length);
		}
	});

	it('offers no bulk fallback while the whole filtered set already fits under the cap', async () => {
		expect.assertions(1);

		// 29 rows, cap 250. Computing and offering a narrowing here would ask the user to give
		// something up for no reason at all.
		const data = (await runLoad('/transactions')) as unknown as {
			bulkFallback: { kind: string; count: number } | null;
		};

		expect(data.bulkFallback).toBeNull();
	});

	it('a search AND a tag filter narrow together, not just the counts', async () => {
		expect.assertions(3);

		// The scan of a regular expression runs on the TAG-FREE scope now, and the tag filter is applied to its result
		// in JS. Nothing else asserts that second step: `tagCounts` is derived from the tag-free set
		// by design, so the neighbouring cases stay green with the JS filter deleted while
		// `?q=a&tag=…` quietly lists every untagged transaction — and the bulk dialog then quotes
		// that count back to the user. This asserts the LIST and the total, which is what regresses.
		const data = (await runLoad('/transactions?q=a&qMode=regex&tag=tag-portugal')) as unknown as {
			transactions: Array<{ id: string }>;
			pagination: { totalTransactions: number };
		};

		// `?q=a` alone matches 30 of this user's rows (29 base rows plus transaction-split, whose
		// label contains an "a" like every other); exactly one of them carries tag-portugal.
		expect(data.transactions.map((t) => t.id)).toEqual(['transaction-1']);
		expect(data.pagination.totalTransactions).toBe(1);
		const withoutTag = (await runLoad('/transactions?q=a&qMode=regex')) as unknown as {
			pagination: { totalTransactions: number };
		};
		expect(withoutTag.pagination.totalTransactions).toBe(30);
	});

	it('the tag counts ignore the selected tag, so the other tags stay comparable', async () => {
		expect.assertions(2);

		// transaction-1 carries tag-portugal and transaction-3 carries tag-pro, on purpose: the two
		// tags share no transaction. If the tag conjunct leaked into the count scope, selecting
		// tag-portugal would narrow the counted set to that one row and tag-pro would vanish from
		// the counts — and the filter panel makes a zero-count option unselectable, so the count
		// added to prevent "a filter that returns nothing" would instead forbid a filter returning
		// plenty. With the dimension correctly removed, the two loads agree exactly.
		const withoutFilter = (await runLoad('/transactions')) as unknown as {
			tagCounts: Array<{ tagId: string; count: number }> | null;
		};
		const withTagFilter = (await runLoad('/transactions?tag=tag-portugal')) as unknown as {
			tagCounts: Array<{ tagId: string; count: number }> | null;
		};

		expect(withoutFilter.tagCounts).toEqual([
			{ tagId: 'tag-portugal', count: 1 },
			{ tagId: 'tag-pro', count: 1 }
		]);
		expect(withTagFilter.tagCounts).toEqual(withoutFilter.tagCounts);
	});

	it('a search does not put the tag dimension back through the id list', async () => {
		expect.assertions(2);

		// The strip is done on the SQL `where`, but a regular expression is matched in JS afterwards and the ids it
		// admitted are handed to the count query as `id: { in: … }`. Taking those ids from the
		// tag-FILTERED match re-imposed the conjunct the strip had just removed — the same
		// tautology, reached through the most ordinary filter on the page rather than through a
		// refactor. `?q=a` matches every fixture label — "AUCHAN COURSES" and every "Transaction N"
		// alike — so both tags must survive both loads.
		const withoutTag = (await runLoad('/transactions?q=a&qMode=regex')) as unknown as {
			tagCounts: Array<{ tagId: string; count: number }> | null;
		};
		const withTag = (await runLoad(
			'/transactions?q=a&qMode=regex&tag=tag-portugal'
		)) as unknown as {
			tagCounts: Array<{ tagId: string; count: number }> | null;
		};

		expect(withoutTag.tagCounts).toEqual([
			{ tagId: 'tag-portugal', count: 1 },
			{ tagId: 'tag-pro', count: 1 }
		]);
		expect(withTag.tagCounts).toEqual(withoutTag.tagCounts);
	});

	it('the "Toutes" total describes the scope without the tag, not the tag-filtered list', async () => {
		expect.assertions(3);

		// `tagScopeTotal` is what the dropdown's return row reports. It used to be
		// `pagination.totalTransactions`, which is the tag-FILTERED total — so with a tag active the
		// row read "Toutes 1" beside "Portugal 1", telling the user that clearing the filter would
		// change nothing, on the one row whose whole job is to say how much waits outside the tag.
		const withTag = (await runLoad('/transactions?tag=tag-portugal')) as unknown as {
			tagScopeTotal: number;
			pagination: { totalTransactions: number };
		};
		const withoutTag = (await runLoad('/transactions')) as unknown as { tagScopeTotal: number };

		expect(withTag.pagination.totalTransactions).toBe(1);
		expect(withTag.tagScopeTotal).toBe(withoutTag.tagScopeTotal);
		// And it is the real whole-set figure, not merely "some other number". The absolute value
		// depends on the fixture: one row belongs to another user and never enters any scope, an
		// earlier describe's deleteTransaction test removes one for real, and transaction-split is
		// counted like any other row — a répartition changes which PILE a transaction is in, never
		// whether the transaction exists.
		expect(withTag.tagScopeTotal).toBe(30);
	});

	it('with a regular expression the counts describe the JS-matched rows, not the SQL superset', async () => {
		expect.assertions(1);

		// "transaction-2" as a label search matches only transaction-2's label. The SQL `where`
		// (which never sees `q`) still admits transaction-1 — the row that actually carries
		// tag-portugal — so a consumer that counted over the raw `where` would report tag-portugal: 1
		// regardless of the search. Counting the JS-matched set instead must exclude it entirely: this
		// is the exact shape bulkTag once shipped wrong.
		const data = (await runLoad('/transactions?q=transaction-2&qMode=regex')) as unknown as {
			tagCounts: Array<{ tagId: string; count: number }> | null;
		};

		expect(data.tagCounts).toEqual([]);
	});
});

describe('bulkTag', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		applyTagToFilteredSetMock.mockResolvedValue({
			outcome: 'ok',
			tagId: 'tag-portugal',
			tagName: 'Portugal',
			linkedTransactionIds: ['transaction-1', 'transaction-2']
		});
		undoBulkTagMock.mockResolvedValue(2);
	});

	it('rebuilds the set from the URL filters and never from a client id list', async () => {
		expect.assertions(2);

		// The forged field is the attack this guards: a client that could name its own rows would
		// make the count the user confirmed and the set actually written two different things.
		await runBulkTag('/transactions?type=expense', {
			tagName: 'Portugal',
			transactionIds: 'transaction-9,transaction-10'
		});

		const passedWhere = applyTagToFilteredSetMock.mock.calls[0][1] as Record<string, unknown>;
		expect(passedWhere).toMatchObject({
			userId: 'user-a',
			OR: transactionKindWhere('expense').OR
		});
		expect(JSON.stringify(passedWhere)).not.toContain('transaction-9');
	});

	it('narrows to the matches of a regular expression, never the whole SQL set', async () => {
		expect.assertions(2);

		// A regular expression is applied in JS, AFTER the SQL where. An action that builds only the
		// SQL where therefore writes to a STRICT SUPERSET of what the user was looking at. Only one
		// fixture row has the label AUCHAN COURSES.
		await runBulkTag('/transactions?q=auchan&qMode=regex', { tagName: 'Portugal' });

		const passedWhere = applyTagToFilteredSetMock.mock.calls[0][1] as {
			id?: { in: string[] };
		};
		expect(passedWhere.id?.in).toEqual(['transaction-1']);
		expect(passedWhere.id?.in).not.toHaveLength(db.transactions.length);
	});

	it('hands a plain search on as part of the predicate', async () => {
		await runBulkTag('/transactions?q=Auchan', { tagName: 'Portugal' });

		expect(applyTagToFilteredSetMock.mock.calls[0][1]).toEqual({
			userId: 'user-a',
			labelFolded: { contains: 'auchan' }
		});
	});

	it('refuses rather than tagging everything when the regex search is invalid', async () => {
		expect.assertions(2);

		// The list renders zero rows and a blocking error for this input. Tagging the whole
		// unfiltered set instead would be the widest possible disagreement with what is on screen.
		const result = await runBulkTag('/transactions?q=%5Bunclosed&qMode=regex', {
			tagName: 'Portugal'
		});

		expect(result.status).toBe(400);
		expect(applyTagToFilteredSetMock).not.toHaveBeenCalled();
	});

	it('refuses when the search matches more rows than one action may tag', async () => {
		expect.assertions(3);

		// The fixture holds 30 rows, far under the cap, so the match count is forced here rather
		// than seeded. Without this the assertion would pass against code that never checks at all.
		// Once, not permanently: vi.clearAllMocks() clears calls but NOT implementations, so a
		// persistent override here would silently leak into every later test in this file.
		collectTransactionsMatchingQueryMock.mockResolvedValueOnce(
			Array.from({ length: MAX_BULK_TAG_TRANSACTIONS + 1 }, (_, i) => ({
				id: `tx-${i}`,
				label: 'AUCHAN'
			}))
		);

		// Above the cap the search branch must refuse the same way the SQL branch does, rather than
		// tagging a prefix or handing an oversized IN list to the query planner.
		const result = await runBulkTag('/transactions?q=auchan&qMode=regex', { tagName: 'Portugal' });

		expect(result.status).toBe(400);
		expect(result.data?.bulkTagError).toContain(String(MAX_BULK_TAG_TRANSACTIONS + 1));
		expect(applyTagToFilteredSetMock).not.toHaveBeenCalled();
	});

	it('omits the undo payload entirely when nothing was applied', async () => {
		expect.assertions(1);

		applyTagToFilteredSetMock.mockResolvedValue({
			outcome: 'ok',
			tagId: '',
			tagName: 'Portugal',
			linkedTransactionIds: []
		});

		const result = (await runBulkTag('/transactions', { tagName: 'Portugal' })) as unknown as {
			bulkTagResult?: unknown;
		};

		// An empty result carries no tag id, so an undo control rendered from it would submit '' and
		// come back as "cannot undo" for an action that did nothing wrong.
		expect(result.bulkTagResult).toBeUndefined();
	});

	it('carries the tag filter into the set it applies to', async () => {
		expect.assertions(1);

		// Bulk-tagging within a tag-filtered view is a real workflow, so the conjunct has to survive
		// into the action's own where rather than only the load's.
		await runBulkTag('/transactions?tag=tag-portugal', { tagName: 'Pro' });

		expect(applyTagToFilteredSetMock.mock.calls[0][1]).toMatchObject({
			tags: { some: { tagId: 'tag-portugal' } }
		});
	});

	it('rejects an empty tag name before touching the database', async () => {
		expect.assertions(2);

		const result = await runBulkTag('/transactions', { tagName: '   ' });

		expect(result.status).toBe(400);
		expect(applyTagToFilteredSetMock).not.toHaveBeenCalled();
	});

	it('names the count, the limit and the way forward when the set is too large', async () => {
		expect.assertions(4);

		applyTagToFilteredSetMock.mockResolvedValue({ outcome: 'too-many', matched: 412 });

		const result = await runBulkTag('/transactions', { tagName: 'Portugal' });

		expect(result.status).toBe(400);
		// A refusal that only says "too many" is a wall. Naming the count, the limit and the fact
		// that re-applying is a no-op is what makes it a path the user can act on.
		expect(result.data?.bulkTagError).toContain('412');
		expect(result.data?.bulkTagError).toContain(String(MAX_BULK_TAG_TRANSACTIONS));
		expect(result.data?.bulkTagError?.length).toBeGreaterThan(40);
	});

	it('reports the count actually applied, not the count the dialog showed', async () => {
		expect.assertions(2);

		const result = (await runBulkTag('/transactions', { tagName: 'Portugal' })) as unknown as {
			bulkTagResult: { appliedCount: number; transactionIds: string[]; tagName: string };
		};

		// The set can change between the confirm and the submit, so the banner must report what the
		// service did rather than echo what the dialog predicted.
		expect(result.bulkTagResult.appliedCount).toBe(2);
		expect(result.bulkTagResult.transactionIds).toEqual(['transaction-1', 'transaction-2']);
	});

	it('parses the undo id list through the shared validator', async () => {
		expect.assertions(2);

		await runUndoBulkTag({
			tagId: 'tag-portugal',
			transactionIds: 'transaction-1,!!,transaction-2'
		});

		// The malformed segment is dropped rather than rejecting the whole undo: a partial undo is
		// better than none, and normalizeIdList is the same parser `?ids=` already goes through.
		expect(undoBulkTagMock).toHaveBeenCalledWith('user-a', 'tag-portugal', [
			'transaction-1',
			'transaction-2'
		]);
		expect(undoBulkTagMock.mock.calls[0][2]).not.toContain('!!');
	});

	it('rejects an undo whose tag id fails the shape check', async () => {
		expect.assertions(2);

		const result = await runUndoBulkTag({ tagId: '!!', transactionIds: 'transaction-1' });

		expect(result.status).toBe(400);
		expect(undoBulkTagMock).not.toHaveBeenCalled();
	});
});

describe('saveNote', () => {
	const run = (fields: Record<string, string>) => {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		return (actions.saveNote as (event: unknown) => Promise<unknown>)({
			locals: { user: { id: 'user-a' } },
			request: new Request('http://localhost/transactions?/saveNote', { method: 'POST', body })
		});
	};

	// The writes themselves are in transactions/note.db-smoke.ts, on a real database.
	it.each([
		['an id that is none', { transactionId: '!!', note: 'a' }, 'Transaction invalide.'],
		[
			'a note one character too long',
			{ transactionId: 'transaction-5', note: 'x'.repeat(501) },
			'Note trop longue (500 caractères au plus).'
		]
	])('refuses %s, and says why', async (_name, fields, noteError) => {
		expect(await run(fields)).toMatchObject({ status: 400, data: { noteError } });
	});
});

describe('saveTags', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		setTransactionTagsMock.mockResolvedValue('ok');
	});

	it('rejects a transaction id that fails the shape check', async () => {
		expect.assertions(2);

		const result = await runSaveTags({ transactionId: '!!', tags: 'Portugal' });

		expect(result.status).toBe(400);
		// Rejected before the service is reached, so a malformed id never becomes a query.
		expect(setTransactionTagsMock).not.toHaveBeenCalled();
	});

	it('reports not-found for a transaction belonging to another user', async () => {
		expect.assertions(1);

		setTransactionTagsMock.mockResolvedValue('not-found');

		expect((await runSaveTags({ transactionId: 'someone-elses', tags: 'Portugal' })).status).toBe(
			404
		);
	});

	it('splits the field on newlines and drops empty entries', async () => {
		expect.assertions(1);

		await runSaveTags({ transactionId: 'transaction-5', tags: 'Portugal\n\n  Pro  ' });

		expect(setTransactionTagsMock).toHaveBeenCalledWith('user-a', 'transaction-5', [
			'Portugal',
			'Pro'
		]);
	});

	it('keeps a comma inside a name rather than treating it as a separator', async () => {
		expect.assertions(1);

		// The separator is a newline precisely so this stays ONE tag. A comma-separated field would
		// silently split it into two, and normalizeTagName's whitespace collapse means a newline can
		// never survive inside a name, so it is the unambiguous choice.
		await runSaveTags({ transactionId: 'transaction-5', tags: 'Lisbonne, Porto' });

		expect(setTransactionTagsMock).toHaveBeenCalledWith('user-a', 'transaction-5', [
			'Lisbonne, Porto'
		]);
	});

	it('accepts an empty field as remove every tag', async () => {
		expect.assertions(1);

		await runSaveTags({ transactionId: 'transaction-5', tags: '' });

		expect(setTransactionTagsMock).toHaveBeenCalledWith('user-a', 'transaction-5', []);
	});

	it('reports the cap with a specific message rather than a generic failure', async () => {
		expect.assertions(2);

		setTransactionTagsMock.mockResolvedValue('too-many');

		const result = await runSaveTags({ transactionId: 'transaction-5', tags: 'a\nb' });

		expect(result.status).toBe(400);
		expect(result.data?.tagsError).toBeTruthy();
	});
});

/**
 * Critique before 1.6: a member with no transaction at all was told « no transactions for these
 * criteria » and offered to clear filters nobody set.
 */
describe('/transactions tells « none yet » from « none for this filter »', () => {
	it('is true for a member with no transaction, whatever the address asks', async () => {
		const none = { id: 'user-none', email: 'none@example.test', role: 'USER' as const };
		expect((await runLoad('/transactions', none)).hasNoTransactions).toBe(true);
		expect((await runLoad('/transactions?q=paul', none)).hasNoTransactions).toBe(true);
	});

	// user-b's row exists beside them: the flag reads the member's own rows.
	it('is false when a filter hides the member’s rows', async () => {
		const loaded = await runLoad('/transactions?q=zzz-introuvable');
		expect(loaded.pagination.totalTransactions).toBe(0);
		expect(loaded.hasNoTransactions).toBe(false);
	});

	it('is false when rows are listed', async () => {
		expect((await runLoad('/transactions')).hasNoTransactions).toBe(false);
	});
});

describe('the columns of the list (#1879)', () => {
	it('are the ones the browser keeps, and the usual ones for a cookie nobody wrote', async () => {
		const columns = async (kept?: string) =>
			(await runLoad('/transactions', testUser, kept ? { 'bp-columns-transactions': kept } : {}))
				.columns;
		const resting = ['date', 'label', 'category', 'tags', 'amount'];
		expect(await columns()).toEqual(resting);
		expect(await columns('<script>.__proto__')).toEqual(resting);
		expect(await columns('amount.note.label')).toEqual(['amount', 'note', 'label']);
	});

	it('asks for the notes of the page shown, for its member, and puts each on its row', async () => {
		const { listNotes } = await import('$lib/server/transactions/listNotes');
		const { transactions } = await runLoad('/transactions');
		const [userId, ids] = vi.mocked(listNotes).mock.lastCall!;
		expect(userId).toBe(testUser.id);
		expect(ids).toEqual(transactions.map((tx) => tx.id));
		expect(transactions.find((tx) => tx.id === 'transaction-3')?.note).toBe('Avec Marc');
		expect(transactions.filter((tx) => tx.note === null)).toHaveLength(transactions.length - 1);
	});
});

async function runLoad(
	path: string,
	user: typeof testUser = testUser,
	cookies: Record<string, string> = {}
) {
	return (await load({
		locals: { user },
		cookies: { get: (name: string) => cookies[name] },
		url: new URL(path, 'http://localhost')
	} as unknown as Parameters<typeof load>[0])) as TestTransactionPageData;
}

async function runSaveManualCategory(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.saveManualCategory as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', {
			method: 'POST',
			body: formData
		})
	})) as { status?: number; manualCategorySuccess?: boolean };
}

async function runBulkTag(path: string, input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.bulkTag as (event: {
			locals: { user: typeof testUser };
			request: Request;
			url: URL;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		url: new URL(path, 'http://localhost'),
		request: new Request('http://localhost/transactions', { method: 'POST', body: formData })
	})) as { status?: number; data?: { bulkTagError?: string } };
}

async function runUndoBulkTag(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.undoBulkTag as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', { method: 'POST', body: formData })
	})) as { status?: number; data?: { bulkTagError?: string } };
}

async function runSaveTags(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.saveTags as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', { method: 'POST', body: formData })
	})) as { status?: number; data?: { tagsError?: string } };
}

async function runSaveManualNature(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.saveManualNature as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', {
			method: 'POST',
			body: formData
		})
	})) as { status?: number; manualNatureSuccess?: boolean };
}

// The page always posts what it saw (#1231); these rows are unpinned with no manual nature.
async function runAcceptSuggestion(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries({
		seen: '{"category":null,"nature":null}',
		...input
	}))
		formData.set(key, value);

	return (await (
		actions.acceptSuggestion as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', {
			method: 'POST',
			body: formData
		})
	})) as { status?: number; acceptSuccess?: boolean };
}

async function runCreateRule(input: Record<string, string>, focusRemainingIds: string[] = []) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);
	for (const id of focusRemainingIds) formData.append('focusRemainingIds', id);

	return (await (
		actions.createRule as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', {
			method: 'POST',
			body: formData
		})
	})) as { status?: number; createRuleSuccess?: boolean; autoAppliedIds?: string[] };
}

async function runDeleteTransaction(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.deleteTransaction as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/transactions', {
			method: 'POST',
			body: formData
		})
	})) as { status?: number; deleteSuccess?: boolean };
}

/**
 * CSV-imported expenses used to render WITHOUT a minus sign.
 *
 * `import/persist.ts` stores `Math.abs(amountCents)` and puts the direction in `type`, so an
 * imported expense sits in the database as a POSITIVE number. The list rendered
 * `formatCents(tx.amountCents)` raw and took only its COLOUR from `type`.
 *
 * Measured before the fix, in one list on a seeded instance: two CSV-imported July rows read
 * « 90,00 € » and « 60,00 € » while seeded August rows read « -16,00 € » and « -80,00 € ». All of
 * them are expenses. So an imported expense showed as a POSITIVE amount, told apart from an income
 * by nothing but being rose rather than emerald — a false figure, and colour as the sole encoding
 * of the difference.
 *
 * The fixture's own expense rows are stored the same way (`amountCents: 3_000, type: 'expense'`),
 * which is why nothing in this file went red when the sign was applied: no assertion had ever read
 * the list's amount at all.
 */
describe('/transactions load — the sign a row is rendered with', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	// The fixture stores 3 000, not the 9 000 the docstring's real-world measurement used: the title
	// names THIS test's numbers so a reader is not sent looking for a row that is not here.
	it('signs a positive-stored expense negative: 30,00 € becomes -30,00 €', async () => {
		expect.assertions(3);

		const data = await runLoad('/transactions');
		const row = data.transactions.find((transaction) => transaction.type === 'expense');

		// The stored magnitude, unchanged in the database — this is what the raw render printed.
		expect(row?.type).toBe('expense');
		expect(row?.amountCents).toBeLessThan(0);
		expect(row?.amountCents).toBe(-3_000);
	});

	it('leaves an income positive, so the sign carries direction rather than a blanket minus', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions');
		const row = data.transactions.find((transaction) => transaction.type === 'income');

		expect(row?.type).toBe('income');
		expect(row?.amountCents).toBe(15_000);
	});

	it('signs the detail panel too, which shares the header amount with the list', async () => {
		expect.assertions(2);

		const data = await runLoad('/transactions?selected=transaction-1');

		expect(data.selectedTransaction?.type).toBe('expense');
		expect(data.selectedTransaction?.amountCents).toBe(-3_000);
	});

	it('agrees with the CSV export, which has signed by direction all along', async () => {
		expect.assertions(1);

		const data = await runLoad('/transactions');
		const row = data.transactions.find((transaction) => transaction.type === 'expense');

		// Not a restatement of the rule: `applyKindSign` is the function the export calls, so this
		// asserts the two surfaces go through one definition rather than agreeing by coincidence.
		expect(row?.amountCents).toBe(applyKindSign(3_000, 'expense'));
	});
});

describe('projectAccountForDetail', () => {
	it('names the manual bucket by a message rather than by its stored name and raw source', () => {
		// Measured before this change: the detail panel rendered « Compte manuel · manual », which is
		// the stored bucket name doing duty as a key plus the raw enum beside it. That is the defect
		// importProfileLabel closed for the sibling column.
		const projected = projectAccountForDetail({
			name: 'Compte manuel',
			nameKey: computeNameKey('Compte manuel'),
			institution: null,
			source: 'manual'
		});
		expect(projected.displayName).toBe(m.accounts_manual_entry());
		expect(projected.showSource).toBe(false);
	});

	it('leaves a statement account showing its own name', () => {
		const projected = projectAccountForDetail({
			name: 'Banque Populaire',
			nameKey: computeNameKey('Banque Populaire'),
			institution: 'Banque Populaire',
			source: 'banque_populaire'
		});
		expect(projected.displayName).toBe('Banque Populaire');
		expect(projected.showSource).toBe(true);
	});

	it('names the generic bucket the same way the Comptes screen does', () => {
		// SEPARATES: « one naming rule, asked on both screens » FROM « each screen has its own ».
		// This panel read `account.name` for every statement account, so the day the Comptes screen
		// started substituting a message the two would have named ONE row two ways: « Compte import
		// CSV » here and « Import CSV » there. Neither is false, and a user reading both would have
		// to work out that they are one account.
		expect.assertions(2);
		const projected = projectAccountForDetail({
			name: GENERIC_BUCKET_STORED_NAME,
			nameKey: computeNameKey(GENERIC_BUCKET_STORED_NAME),
			institution: null,
			source: 'csv'
		});
		expect(projected.displayName).toBe(m.accounts_generic_bucket());
		expect(projected.showSource).toBe(true);
	});
});

/**
 * L4a: a client-supplied reference that fails its userId-scoped lookup writes one `authz_fail`
 * line, at the point it fails, and the answer does not move (contract invariant 1). Each refusal
 * test asserts the exact answer the route gave before L4a beside the line, and each kind has its
 * negative: an owned reference writes no `authz_fail`.
 */
describe('L4a: refused references on /transactions write one authz_fail line', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const authzFails = () => (logged as Line[]).filter((line) => line.event === E.authzFail);
	const refused = (reference: string) => [
		{
			event: E.authzFail,
			attributes: {
				[A.userPseudonym]: logUserPseudonym(testUser.id),
				[A.authzReason]: 'not_found_or_not_owned',
				[A.authzReference]: reference
			}
		}
	];

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
	});

	// Separates « a foreign delete is logged as a refused transaction » from « refused silently »
	// (today). The answer is the 404 the route returned before L4a, and user-b's row survives.
	it('deleteTransaction on a foreign id: one authz_fail transaction, the same 404, the row kept', async () => {
		const result = (await runDeleteTransaction({ transactionId: 'transaction-foreign' })) as {
			status?: number;
			data?: unknown;
		};
		expect({
			status: result.status,
			data: result.data,
			foreignKept: db.transactions.some((t) => t.id === 'transaction-foreign'),
			lines: authzFails()
		}).toEqual({
			status: 404,
			data: { deleteError: m.transactions_error_transaction_not_found() },
			foreignKept: true,
			lines: refused('transaction')
		});
	});

	it('deleteTransaction on an id that does not exist: the same line and the same 404', async () => {
		const result = (await runDeleteTransaction({ transactionId: 'transaction-missing' })) as {
			status?: number;
			data?: unknown;
		};
		expect({ status: result.status, data: result.data, lines: authzFails() }).toEqual({
			status: 404,
			data: { deleteError: m.transactions_error_transaction_not_found() },
			lines: refused('transaction')
		});
	});

	// Negative: green today. Red if the call moves above the count check (logs every delete).
	it('deleteTransaction on an owned id writes no authz_fail', async () => {
		const index = db.transactions.findIndex((t) => t.id === 'transaction-7');
		const row = db.transactions[index];
		try {
			const result = await runDeleteTransaction({ transactionId: 'transaction-7' });
			expect({ result, lines: authzFails() }).toEqual({
				result: { deleteSuccess: true },
				lines: []
			});
		} finally {
			// Later describes in this file count the fixture's rows.
			if (!db.transactions.some((t) => t.id === 'transaction-7'))
				db.transactions.splice(index, 0, row);
		}
	});

	// `?selected=` is the panel's own state, not a refusal: the page re-runs this load with the id of
	// the transaction it just deleted after every panel delete, so a line here was written on each
	// ordinary delete (code contradiction pass on L4a). Separates « the panel state writes nothing »
	// from « every stale selection reads as an account trying identifiers it does not hold ».
	it('load with ?selected= a foreign or deleted id writes no authz_fail, and no detail panel', async () => {
		const data = await runLoad('/transactions?selected=transaction-foreign');
		expect({ selected: data.selectedTransaction, lines: authzFails() }).toEqual({
			selected: null,
			lines: []
		});
	});

	// Negatives: green today. Red if the load logs whenever `selected` is present, or always.
	it('load with ?selected= an owned id, or with no selection, writes no authz_fail', async () => {
		const owned = await runLoad('/transactions?selected=transaction-1');
		const ownedLines = authzFails().length;
		await runLoad('/transactions');
		expect({
			ownedOpened: owned.selectedTransaction !== null,
			ownedLines,
			totalLines: authzFails().length
		}).toEqual({ ownedOpened: true, ownedLines: 0, totalLines: 0 });
	});
});

/**
 * L4b-2 (#250, owner ruling 3): one deleted transaction is a deletion too, so it writes
 * `sensitive_delete` with the count the engine answered. Wire names as literals, as in
 * `logging/data.spec.ts`.
 */
describe('L4b-2: deleteTransaction writes sensitive_delete', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const deletes = () => (logged as Line[]).filter((line) => line.event === 'sensitive_delete');

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
	});

	// Separates « the delete is recorded » from « recorded nowhere » (the tree before rev 3).
	it('an owned transaction: one line, scope transaction, bucket 1', async () => {
		const index = db.transactions.findIndex((t) => t.id === 'transaction-7');
		const row = db.transactions[index];
		try {
			await runDeleteTransaction({ transactionId: 'transaction-7' });
			expect(deletes()).toEqual([
				{
					event: 'sensitive_delete',
					attributes: {
						'budgetpilot.user.pseudonym': logUserPseudonym(testUser.id),
						'budgetpilot.data.operation': 'delete_transaction',
						'budgetpilot.data.scope': 'transaction',
						'budgetpilot.data.transactions_deleted': '1'
					}
				}
			]);
		} finally {
			// Later describes in this file count the fixture's rows.
			if (!db.transactions.some((t) => t.id === 'transaction-7'))
				db.transactions.splice(index, 0, row);
		}
	});

	// Green today; red if the line is written before the count is read.
	it('a foreign id deletes nothing and writes none', async () => {
		await runDeleteTransaction({ transactionId: 'transaction-foreign' });
		expect(deletes()).toEqual([]);
	});
});

/** #1459. The files themselves are `receipts.db-smoke.ts`'s subject; here, what the actions answer. */
describe('receipts on /transactions', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const lines = () => (logged as Line[]).map(({ event, attributes }) => [event, attributes['budgetpilot.data.operation'] ?? attributes['budgetpilot.authz.reference']]); // prettier-ignore

	async function post(
		action: 'attachReceipt' | 'linkReceipts' | 'unlinkReceipt' | 'deleteReceipt',
		fields: Record<string, string | string[] | File>
	) {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) {
			for (const one of Array.isArray(value) ? value : [value]) body.append(name, one);
		}
		return actions[action]!({
			locals: { user: testUser },
			request: new Request('http://localhost/transactions', { method: 'POST', body })
		} as never);
	}
	const file = (bytes = 3) => new File([new Uint8Array(bytes)], 'ticket.png');

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
	});

	it('gives each row its number of receipts', async () => {
		const { transactions } = (await runLoad('/transactions')) as unknown as {
			transactions: { id: string; receiptCount: number }[];
		};
		expect(transactions.slice(0, 2).map(({ receiptCount }) => receiptCount)).toEqual([2, 0]);
	});

	it('attaches for the signed-in member, whatever the form says about the member', async () => {
		receiptService.attachReceipt.mockResolvedValue({ ok: true, id: 'receipt-1' });
		const answer = await post('attachReceipt', {
			transactionId: 'transaction-1',
			userId: 'user-b',
			receipt: file()
		});
		expect(answer).toEqual({ receiptAttached: 'receipt-1' });
		expect(receiptService.attachReceipt).toHaveBeenCalledWith(testUser.id, 'transaction-1', {
			name: 'ticket.png',
			bytes: new Uint8Array(3)
		});
		expect(lines()).toEqual([['sensitive_create', 'attach_receipt']]);
	});

	it('refuses a file over the limit without reading it, and a field that is no file', async () => {
		const large = file(10_000_001);
		const answers = [
			await post('attachReceipt', { transactionId: 'transaction-1', receipt: large }),
			await post('attachReceipt', { transactionId: 'transaction-1', receipt: 'text' })
		];
		expect(answers).toMatchObject([
			{ status: 400, data: { receiptError: m.receipts_error_too_large({ max: 10 }) } },
			{ status: 400, data: { receiptError: m.receipts_error_damaged() } }
		]);
		expect(receiptService.attachReceipt).not.toHaveBeenCalled();
	});

	it('refuses a member who sends too much, before reading the form', async () => {
		const form = vi.fn();
		const headers = { get: () => String(3_000_000_000) };
		const send = (request: object) => actions.attachReceipt!({ locals: { user: { id: 'user-loop' } }, request } as never); // prettier-ignore
		receiptService.attachReceipt.mockResolvedValue({ ok: true, id: 'receipt-1' });
		await send({ headers, formData: async () => new FormData() });
		expect(await send({ headers, formData: form })).toMatchObject({
			status: 429,
			data: { receiptError: m.receipts_error_busy() }
		});
		expect(form).not.toHaveBeenCalled();
	});

	it("answers 404 and logs the refusal for another member's transaction or receipt", async () => {
		receiptService.attachReceipt.mockResolvedValue({ ok: false, reason: 'transaction' });
		receiptService.deleteReceipt.mockResolvedValue(false);
		const answers = [
			await post('attachReceipt', { transactionId: 'transaction-foreign', receipt: file() }),
			await post('deleteReceipt', { receiptId: 'receipt-foreign' })
		];
		expect(answers).toMatchObject([{ status: 404 }, { status: 404 }]);
		expect(receiptService.deleteReceipt).toHaveBeenCalledWith(testUser.id, 'receipt-foreign');
		expect(lines()).toEqual([
			['authz_fail', 'transaction'],
			['authz_fail', 'receipt']
		]);
	});

	// #1759
	it('links each receipt once, for the signed-in member, and logs each', async () => {
		receiptService.linkReceipt.mockResolvedValue({ ok: true, id: 'x' });
		const answer = await post('linkReceipts', {
			transactionId: 'transaction-1',
			userId: 'user-b',
			receiptId: ['receipt-1', 'receipt-2', 'receipt-1']
		});
		expect(answer).toEqual({ receiptsLinked: true });
		expect(receiptService.linkReceipt.mock.calls).toEqual([
			[testUser.id, 'receipt-1', 'transaction-1'],
			[testUser.id, 'receipt-2', 'transaction-1']
		]);
		expect(lines()).toEqual([
			['sensitive_update', 'link_receipt'],
			['sensitive_update', 'link_receipt']
		]);
	});

	it('stops at the first receipt it cannot link, and says which kind of reference failed', async () => {
		const first = { ok: true, id: 'receipt-1' };
		for (const [reason, status, logged] of [
			['gone', 404, ['authz_fail', 'receipt']],
			['transaction', 404, ['authz_fail', 'transaction']],
			['too-many', 400, null],
			['duplicate', 400, null]
		] as const) {
			vi.clearAllMocks();
			receiptService.linkReceipt
				.mockResolvedValueOnce(first)
				.mockResolvedValueOnce({ ok: false, reason });
			const before = lines().length;
			const answer = await post('linkReceipts', {
				transactionId: 'transaction-1',
				receiptId: ['receipt-1', 'receipt-2', 'receipt-3']
			});
			expect(answer).toMatchObject({ status });
			expect(receiptService.linkReceipt).toHaveBeenCalledTimes(2);
			expect(lines().slice(before)).toEqual([
				['sensitive_update', 'link_receipt'],
				...(logged ? [logged] : [])
			]);
		}
	});

	it('refuses more receipts than a transaction takes, before reading any', async () => {
		const receiptId = Array.from({ length: 11 }, (_, i) => `receipt-${i}`);
		expect(await post('linkReceipts', { transactionId: 'transaction-1', receiptId })).toMatchObject(
			{
				status: 400,
				data: { receiptError: m.receipts_error_too_many({ max: 10 }) }
			}
		);
		expect(receiptService.linkReceipt).not.toHaveBeenCalled();
	});

	it('lets one go for the signed-in member and logs it, or answers 404 and logs the reference', async () => {
		receiptService.unlinkReceipt
			.mockResolvedValueOnce({ ok: true, id: 'receipt-1' })
			.mockResolvedValueOnce({ ok: false, reason: 'gone' });
		const from = { transactionId: 'transaction-1' };
		expect([
			await post('unlinkReceipt', { ...from, userId: 'user-b', receiptId: 'receipt-1' }),
			await post('unlinkReceipt', { ...from, receiptId: 'receipt-foreign' }),
			await post('unlinkReceipt', { receiptId: 'receipt-1' }),
			await post('unlinkReceipt', from)
		]).toMatchObject([
			{ receiptUnlinked: true },
			{ status: 404 },
			{ status: 404 },
			{ status: 404 }
		]);
		expect(receiptService.unlinkReceipt.mock.calls).toEqual([
			[testUser.id, 'receipt-1', 'transaction-1'],
			[testUser.id, 'receipt-foreign', 'transaction-1']
		]);
		const refused = ['authz_fail', 'receipt'];
		expect(lines()).toEqual([['sensitive_update', 'unlink_receipt'], refused, refused, refused]);
	});

	it('answers a request that names no receipt like one that names a missing one', async () => {
		const answer = await post('linkReceipts', { transactionId: 'transaction-1' });
		expect(answer).toMatchObject({ status: 404 });
		expect(lines()).toEqual([['authz_fail', 'receipt']]);
	});

	it('deletes one and logs it', async () => {
		receiptService.deleteReceipt.mockResolvedValue(true);
		expect(await post('deleteReceipt', { receiptId: 'receipt-1' })).toEqual({
			receiptDeleted: true
		});
		expect(lines()).toEqual([['sensitive_delete', 'delete_receipt']]);
	});
});

/**
 * #1087 piece 2: a rule created from /transactions writes `sensitive_create`, scope rule, once, after
 * the create returns. The focus-mode auto-apply that may follow is not a second create. Wire names as
 * literals.
 */
describe('#1087: createRule writes sensitive_create', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const creates = () => (logged as Line[]).filter((line) => line.event === 'sensitive_create');
	const ruleLine = {
		event: 'sensitive_create',
		attributes: {
			'budgetpilot.user.pseudonym': logUserPseudonym(testUser.id),
			'budgetpilot.data.operation': 'create_rule',
			'budgetpilot.data.scope': 'rule'
		}
	};

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
		categoryRules.length = 0;
	});

	afterEach(() => {
		const row = db.transactions.find((t) => t.id === 'transaction-5');
		if (row) {
			row.manualCategory = null;
			row.natureManual = null;
		}
	});

	// Separates "the route logs a created rule" from "the route writes nothing on createRule".
	it('a rule with no focus pile: one line, operation create_rule', async () => {
		await runCreateRule({
			name: 'Regle',
			matchText: 'Transaction 5',
			targetCategory: 'Alimentation'
		});
		expect(creates()).toEqual([ruleLine]);
	});

	// Separates "one line per created rule" from "a line per auto-applied row" or "a line only on
	// the early return that has no focus pile".
	it('a rule then applied to the focus pile: still exactly one line', async () => {
		const result = await runCreateRule(
			{ name: 'Regle', matchText: 'Transaction 5', targetCategory: 'Alimentation' },
			['transaction-5', 'transaction-6']
		);
		expect(result.autoAppliedIds).toEqual(['transaction-5']);
		expect(creates()).toEqual([ruleLine]);
	});

	// Green today; separates "line after the create" from "line before the input is parsed".
	it('an invalid rule writes none', async () => {
		const result = await runCreateRule({
			name: 'Vide',
			matchText: '',
			targetCategory: 'Alimentation'
		});
		expect({ status: result.status, lines: creates() }).toEqual({ status: 400, lines: [] });
	});
});

/**
 * #1189, pass 1189-code-2/3: the seam between the forms and the unlink action. The banner's Undo
 * and the panel's Unlink post `pairs=a:b,c:d`; the action reads exactly that field and hands the
 * PAIRS to `undoTransferPairs`, and refuses a malformed list whole with a 400.
 */
describe('/transactions unlinkTransferPair', () => {
	async function runUnlink(input: Record<string, string>) {
		const formData = new FormData();
		for (const [key, value] of Object.entries(input)) formData.set(key, value);
		return (await (
			actions.unlinkTransferPair as (event: {
				locals: { user: typeof testUser };
				request: Request;
			}) => Promise<unknown>
		)({
			locals: { user: testUser },
			request: new Request('http://localhost/transactions', { method: 'POST', body: formData })
		})) as {
			status?: number;
			data?: { transferPairError?: string };
			transferPairUnlinked?: number;
		};
	}

	it('hands the posted pairs to undoTransferPairs, as pairs', async () => {
		const { undoTransferPairs } = await import('$lib/server/transactions/transferPairs');
		vi.mocked(undoTransferPairs).mockResolvedValueOnce({ ok: true, unlinked: 2 });
		const result = await runUnlink({ pairs: 'aaaaaaaa1:bbbbbbbb1,aaaaaaaa2:bbbbbbbb2' });
		expect(vi.mocked(undoTransferPairs)).toHaveBeenLastCalledWith(testUser.id, [
			['aaaaaaaa1', 'bbbbbbbb1'],
			['aaaaaaaa2', 'bbbbbbbb2']
		]);
		expect(result).toEqual({ transferPairUnlinked: 2 });
	});

	it('refuses a single id where a pair is expected, without calling the service', async () => {
		const { undoTransferPairs } = await import('$lib/server/transactions/transferPairs');
		vi.mocked(undoTransferPairs).mockClear();
		const result = await runUnlink({ pairs: 'aaaaaaaa1' });
		expect([result.status, result.data?.transferPairError]).toEqual([
			400,
			m.transactions_error_invalid_transaction()
		]);
		expect(vi.mocked(undoTransferPairs)).not.toHaveBeenCalled();
	});
});

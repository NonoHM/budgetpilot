import * as m from '$lib/paraglide/messages';
import { MAX_RULE_FIELD_LENGTH } from '$lib/domain/ruleConditions';
import { prisma } from '$lib/server/db';
import { forEachTransactionBatch } from '$lib/server/transactions/batch';
import { normalizeForMatch } from '$lib/domain/normalize';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { categorySetBy, type CategorySetBy } from '$lib/domain/categorySetBy';
import { isRuleTargetLive, readCategoryNameKeys } from '$lib/server/categories/references';
import {
	isSafeRegexPattern as isSafeRegexPatternShared,
	compileRegex,
	exceedsProgramCeiling,
	regexMatches
} from '$lib/server/matching/regex';
import {
	isRuleDirection,
	isStoredRuleDirection,
	ruleConditionsHold,
	type RuleConditionRow,
	type RuleConditions
} from '$lib/domain/ruleConditions';
import { MAX_TAGS_PER_TRANSACTION, normalizeTagName } from '$lib/domain/tags';
import { resolveTagByName } from '$lib/server/tags/service';
import { computeNameKey } from '$lib/server/naming/nameKey';
import type { Prisma } from '../database/types.ts';
import type { TransactionClient } from '$lib/server/auth';
import { normalizeId } from '$lib/server/transactions/where';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import {
	MAX_MANUAL_AMOUNT_MAJOR,
	maxMinorUnits,
	parseManualAmountCents,
	type Denomination
} from '$lib/domain/money';
import { formatCents } from '$lib/domain/budget';
import {
	type TransactionKind,
	type TransactionNature,
	isTransactionNature
} from '$lib/domain/transaction';

export interface CategorizationRuleInput {
	id?: string;
	pattern: string;
	targetCategory: string;
	targetNature?: TransactionNature | null;
	type?: TransactionKind | 'any' | null;
	active?: boolean;
}

export interface CategorizationInput {
	label: string;
	category: string;
	type: TransactionKind;
}

export interface CategorizationResult {
	category: string;
	type: TransactionKind;
	targetNature?: TransactionNature | null;
	ruleId?: string;
}

export interface CategoryRuleInput {
	name: string;
	matchText: string;
	targetCategory: string;
	targetNature?: string;
	enabled?: boolean;
	isRegex?: boolean;
}

/** Every field required, so a site that forgets one fails to compile instead of matching wider. */
export interface CategoryRuleMatchInput extends RuleConditionRow {
	label: string;
	manualCategory?: string | null;
}

/** What a rule loader selects for the matcher: one list, so preview, proposal and apply agree. */
export const RULE_MATCH_SELECT = {
	id: true,
	name: true,
	matchText: true,
	targetCategory: true,
	targetNature: true,
	isRegex: true,
	enabled: true,
	accountId: true,
	direction: true,
	amountMinMinor: true,
	amountMaxMinor: true,
	amountCurrency: true,
	amountExponent: true
} as const;

/** What a row needs for `findMatchingCategoryRule`. */
export const ROW_MATCH_SELECT = {
	id: true,
	label: true,
	manualCategory: true,
	accountId: true,
	amountCents: true,
	type: true,
	currency: true,
	exponent: true
} as const;

export interface NormalizedCategoryRule {
	name: string;
	matchText: string;
	targetCategory: string;
	targetNature: TransactionNature | null;
	enabled: boolean;
	isRegex: boolean;
}

export interface CategoryRuleValidationResult {
	ok: false;
	error: string;
}

export interface CategoryRulePreviewItem {
	transactionId: string;
	labelPreview: string;
	currentCategory: string;
	targetCategory: string;
	targetNature: TransactionNature | null;
	ruleName: string;
}

export interface CategoryRulePreview {
	count: number;
	examples: CategoryRulePreviewItem[];
}

const PREVIEW_LIMIT = 5;

export function applyCategorizationRules(
	transaction: CategorizationInput,
	rules: CategorizationRuleInput[] = []
): CategorizationResult {
	let result: CategorizationResult = {
		category: transaction.category,
		type: transaction.type
	};

	for (const rule of rules) {
		if (rule.active === false) continue;
		if (!isValidRule(rule)) continue;
		if (rule.type && rule.type !== 'any' && rule.type !== result.type) continue;
		if (!normalizedContains(transaction.label, rule.pattern)) continue;

		result = {
			...result,
			category: rule.targetCategory.trim(),
			targetNature: rule.targetNature ?? null,
			ruleId: rule.id
		};
	}

	return result;
}

export function isValidRule(rule: CategorizationRuleInput): boolean {
	const pattern = rule.pattern.trim();
	const targetCategory = rule.targetCategory.trim();
	const type = rule.type ?? 'any';

	return (
		pattern.length >= 2 &&
		pattern.length <= 80 &&
		targetCategory.length >= 1 &&
		targetCategory.length <= 60 &&
		(type === 'income' || type === 'expense' || type === 'any')
	);
}

export function parseCategoryRuleInput(
	input: CategoryRuleInput
): { ok: true; value: NormalizedCategoryRule } | CategoryRuleValidationResult {
	const name = normalizeRuleField(input.name);
	const matchText = normalizeRuleField(input.matchText);
	const targetCategory = normalizeRuleField(input.targetCategory);
	const rawTargetNature = (input.targetNature ?? '').trim();
	const targetNature = parseRuleTargetNature(rawTargetNature);
	const isRegex = input.isRegex ?? false;

	if (
		!isValidRuleField(name) ||
		!isValidRuleField(matchText) ||
		!isValidRuleField(targetCategory) ||
		(rawTargetNature !== '' && targetNature === null)
	) {
		return {
			ok: false,
			error: m.rules_error_invalid_input()
		};
	}

	if (isRegex && !isSafeRegexPattern(matchText)) {
		return {
			ok: false,
			error: m.rules_error_invalid_regex()
		};
	}

	return {
		ok: true,
		value: {
			name,
			matchText,
			targetCategory,
			targetNature,
			enabled: input.enabled ?? true,
			isRegex
		}
	};
}

export function isSafeRegexPattern(pattern: string): boolean {
	return isSafeRegexPatternShared(pattern, MAX_RULE_FIELD_LENGTH);
}

/** What a pattern costs to run on a label, in instructions. Zero for one that does not compile. */
export function patternCost(pattern: string): number {
	return compileRegex(pattern)?.programSize() ?? 0;
}

/** A stored regex rule a restore must refuse: it compiles past the cost ceiling (#1173). */
export function isCostlyRegexPattern(pattern: string): boolean {
	const compiled = compileRegex(pattern);
	return compiled !== null && exceedsProgramCeiling(compiled, MAX_RULE_FIELD_LENGTH);
}

export function findMatchingCategoryRule<
	TRule extends {
		id?: string;
		name: string;
		matchText: string;
		targetCategory: string;
		targetNature?: TransactionNature | null;
		enabled: boolean;
		isRegex?: boolean;
	} & StoredRuleConditions
>(transaction: CategoryRuleMatchInput, rules: TRule[]): TRule | null {
	if (transaction.manualCategory) return null;

	for (const rule of rules) {
		if (!rule.enabled) continue;
		if (!ruleMatchesLabel(transaction.label, rule)) continue;
		const conditions = readRuleConditions(rule);
		if (conditions && ruleConditionsHold(transaction, conditions)) return rule;
	}

	return null;
}

/** The condition columns as stored: `direction` is a string column, read through a closed list. */
export type StoredRuleConditions = Omit<RuleConditions, 'direction'> & { direction: string | null };

/**
 * Null, so the rule matches NOTHING, for a stored direction outside the closed list (a hand-edited
 * row, a later version's value): reading it as « no condition » would widen the rule.
 */
function readRuleConditions(rule: StoredRuleConditions): RuleConditions | null {
	const { direction } = rule;
	if (!isStoredRuleDirection(direction)) return null;
	return { ...rule, direction };
}

function ruleMatchesLabel(label: string, rule: { matchText: string; isRegex?: boolean }): boolean {
	if (!rule.isRegex) return normalizedContains(label, rule.matchText);
	if (!compiledRules.has(rule)) compiledRules.set(rule, compileRegex(rule.matchText));
	return regexMatches(compiledRules.get(rule) ?? null, label);
}

// Keyed by the rule OBJECT, so a pass over one loaded rule list compiles each rule once and
// nothing outlives that list. Never keyed by pattern text: a cache shared across users would
// let one time whether another's pattern had been compiled.
const compiledRules = new WeakMap<{ matchText: string }, ReturnType<typeof compileRegex>>();

/**
 * One rule applied to the existing rows (#1521, #1619): the rows whose WINNING rule is that one.
 * Every rule still matches in its order, so an older rule keeps the rows it wins.
 *
 * A row a rule pinned is matched as if unpinned, so an edited rule reaches the rows it already
 * filed; a row the member pinned, or whose author is unknown, stays out (« your corrections always
 * win »). On a row a rule already filed only the category and the tags the edit ADDED are written:
 * neither the nature nor a tag link records its author, so the member's own change to either
 * stays. Only a row the write would change counts, so the number shown is the number written.
 */
export interface OneRuleOptions {
	onlyRuleId?: string;
	/** The tags an edit added to the rule; kept only where the rule still carries them. */
	addedTagIds?: string[];
}

type RefileRow = {
	manualCategory: string | null;
	manualCategoryKey: string | null;
	manualCategorySource: CategorySetBy | null;
	manualCategorySourceKey: string | null;
	natureManual: TransactionNature | null;
	tags: { tagId: string }[];
};

const REFILE_ROW_SELECT = {
	manualCategoryKey: true,
	manualCategorySource: true,
	manualCategorySourceKey: true,
	natureManual: true,
	tags: { select: { tagId: true } }
} as const;

/** The scan's where for one rule: unpinned rows, and rows a rule pinned. */
function refileScanWhere(userId: string): Prisma.TransactionWhereInput {
	return {
		userId,
		splits: { none: {} },
		OR: [{ manualCategory: null }, { manualCategorySource: 'rule' }]
	};
}

/** The row as the matcher should see it, or null when the row is not a rule's to change. */
function asRefileCandidate<T extends RefileRow>(row: T): T | null {
	if (row.manualCategory === null) return row;
	return categorySetBy(row) === 'rule' ? { ...row, manualCategory: null } : null;
}

/** The added tags the rule still carries, in the rule's order. */
function addedRuleTags(rule: { tags: { tagId: string }[] }, addedTagIds: string[] = []): string[] {
	return rule.tags.map((link) => link.tagId).filter((id) => addedTagIds.includes(id));
}

/** Whether the write for `rule` would change this row a rule pinned (see `refiledWhere`). */
function refileChanges(
	row: RefileRow,
	rule: { targetCategory: string },
	addedTagIds: string[]
): boolean {
	if (row.manualCategoryKey !== computeNameKey(rule.targetCategory)) return true;
	const linked = new Set(row.tags.map((link) => link.tagId));
	return linked.size < MAX_TAGS_PER_TRANSACTION && addedTagIds.some((id) => !linked.has(id));
}

/** The write's where for an unpinned row: the one every apply uses. */
function unpinnedWhere(
	userId: string,
	targetNature: TransactionNature | null
): Prisma.TransactionWhereInput {
	return {
		userId,
		manualCategory: null,
		splits: { none: {} },
		...(targetNature ? { natureManual: null } : {})
	};
}

/** The write's where for a row a rule pinned, re-checked on the write. */
function refiledWhere(userId: string): Prisma.TransactionWhereInput {
	return { userId, splits: { none: {} }, manualCategorySource: 'rule' };
}

/**
 * Whether an unpinned row would be written: the write skips a row whose nature the member set
 * when the rule sets one (#1457), so no count includes it.
 */
function unpinnedChanges(row: RefileRow, targetNature: TransactionNature | null): boolean {
	return !(targetNature && row.natureManual !== null);
}

export async function previewCategoryRules(
	userId: string,
	options: OneRuleOptions = {}
): Promise<CategoryRulePreview> {
	const refile = options.onlyRuleId !== undefined;
	const [candidateRules, categoryNameKeys] = await Promise.all([
		prisma.categoryRule.findMany({
			where: { userId, enabled: true },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: { ...RULE_MATCH_SELECT, tags: { select: { tagId: true } } }
		}),
		readCategoryNameKeys(prisma, userId)
	]);

	// Paused rules are excluded here for the same reason `splits: { none: {} }` is: this count is
	// shown to the user as "N transactions will be recategorised", and applyCategoryRules refuses
	// these. A preview that counted a rule the apply skips is a false promise, and it is the kind
	// that is never contradicted on screen, since the user reads the number and then sees a smaller
	// effect they have no way to attribute.
	const rules = candidateRules.filter((rule) =>
		isRuleTargetLive(rule.targetCategory, categoryNameKeys)
	);
	if (rules.length === 0) return { count: 0, examples: [] };

	let count = 0;
	const examples: CategoryRulePreviewItem[] = [];
	// Batched scan (see forEachTransactionBatch): matching needs JS (accent-insensitive/regex),
	// so it can't be pushed into SQL, but memory stays bounded to one batch at a time instead of
	// the full "manualCategory: null" history. Batches are processed in date-desc order, so the
	// first PREVIEW_LIMIT matches found are still the most recent ones — same result as before.
	await forEachTransactionBatch(
		// Same `splits: { none: {} }` as applyCategoryRules, and it has to be the same or the preview
		// is a false promise: this number is shown as "N transactions will be recategorised", and
		// applyCategoryRules refuses the répartie ones. The spec named only the two predicates in
		// applyCategoryRules; this third one is the same decision and was reached by asking what else
		// counts what that function does.
		refile ? refileScanWhere(userId) : { userId, manualCategory: null, splits: { none: {} } },
		{ ...ROW_MATCH_SELECT, ...REFILE_ROW_SELECT, category: { select: { name: true } } },
		(rows) => {
			for (const transaction of rows) {
				const candidate = refile ? asRefileCandidate(transaction) : transaction;
				if (!candidate) continue;
				const rule = findMatchingCategoryRule(candidate, rules);
				if (!rule || (refile && rule.id !== options.onlyRuleId)) continue;
				if (!ruleWriteChanges(transaction, rule, options.addedTagIds)) continue;
				count += 1;
				if (examples.length < PREVIEW_LIMIT) {
					examples.push({
						transactionId: transaction.id,
						labelPreview: anonymizeRulePreview(transaction.label),
						currentCategory: transaction.category.name,
						targetCategory: rule.targetCategory,
						targetNature: rule.targetNature ?? null,
						ruleName: rule.name
					});
				}
			}
		}
	);

	return { count, examples };
}

export async function applyCategoryRules(
	userId: string,
	options: { importBatchId?: string } & OneRuleOptions = {}
): Promise<number> {
	return writeRuleMatches(userId, await matchCategoryRules(userId, options), options, (write) =>
		prisma.$transaction(write)
	);
}

/** What an apply will write: each rule that won a row, and its rows. */
export type RuleMatches = Awaited<ReturnType<typeof matchCategoryRules>>;

/** The first half of an apply: reads and matches, and writes nothing. */
export async function matchCategoryRules(
	userId: string,
	options: { importBatchId?: string } & OneRuleOptions = {},
	/** Called before each row. A promise is awaited, so a long run can let others through: the caller
	 *  then checks that the rules did not change before it writes. */
	pace?: () => Promise<void> | undefined
) {
	const refile = options.onlyRuleId !== undefined;
	const [candidateRules, categoryNameKeys] = await Promise.all([
		prisma.categoryRule.findMany({
			where: { userId, enabled: true },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: { ...RULE_MATCH_SELECT, updatedAt: true, tags: { select: { tagId: true } } }
		}),
		readCategoryNameKeys(prisma, userId)
	]);

	// #161: a rule whose target no longer resolves to a Category is PAUSED and must not fire.
	// This is the write the whole issue is about — `manualCategoryUpdate(rule.targetCategory)`
	// in `writeRuleRows` writes the name verbatim, so without this filter deleting a category leaves a
	// mechanism that puts the deleted name back on the next run, over the very transactions the
	// delete had just moved to the fallback.
	//
	// Filtered here rather than in SQL, and that is not a style choice: `targetCategory` has no key
	// column, so an equality on the raw text is decided by the column's collation and answers
	// differently on MariaDB than on SQLite and PostgreSQL (measured, see references.ts). The rule
	// would pause on one engine and go on writing the dead name on the other two.
	const rules = candidateRules.filter((rule) =>
		isRuleTargetLive(rule.targetCategory, categoryNameKeys)
	);
	// Grouped by RULE, not by target: the tags are the rule's own, so two rules sharing a category
	// still link different tags.
	// `refiled` holds the rows a rule already pinned (one-rule apply only), written apart.
	const groups = new Map<
		string,
		{ rule: (typeof rules)[number]; ids: string[]; refiled: string[] }
	>();
	if (rules.length === 0) return [];
	// Batched scan (see forEachTransactionBatch): same rationale as previewCategoryRules — rule
	// matching needs JS, but memory stays bounded to one batch instead of the full candidate set.
	await forEachTransactionBatch(
		{
			// A répartie transaction is out of scope for every rule. Its parts already say where the
			// money went, and its parent category is an identity fact (D1) that a rule must not
			// silently rewrite. Repeated on the write below rather than trusted from here: the
			// scan and the write are two queries, and only the one on the WRITE is a protection.
			...(refile
				? refileScanWhere(userId)
				: { userId, manualCategory: null, splits: { none: {} } }),
			// The batch rather than the ids of its rows: one id per row is one host parameter per row,
			// and SQLite refuses about 1 000 of them (#1784).
			...(options.importBatchId ? { importBatchId: options.importBatchId } : {})
		},
		{ ...ROW_MATCH_SELECT, ...REFILE_ROW_SELECT },
		async (rows) => {
			for (const transaction of rows) {
				const pause = pace?.();
				if (pause) await pause;
				const candidate = refile ? asRefileCandidate(transaction) : transaction;
				if (!candidate) continue;
				const rule = findMatchingCategoryRule(candidate, rules);
				if (!rule || (refile && rule.id !== options.onlyRuleId)) continue;
				if (!ruleWriteChanges(transaction, rule, options.addedTagIds)) continue;
				const group = groups.get(rule.id) ?? { rule, ids: [], refiled: [] };
				groups.set(rule.id, group);
				(transaction.manualCategory === null ? group.ids : group.refiled).push(transaction.id);
			}
		},
		// The write does not read the rules again: a category renamed during a pause would come back
		// under its old name. Only a caller that brings its own pauses checks them before it writes.
		{ pauseBetween: pace !== undefined }
	);

	return [...groups.values()];
}

/**
 * The second half: writes what `matchCategoryRules` found, each write checking its rows again.
 * `inTransaction` runs one bounded chunk, in a transaction of its own or in the caller's.
 */
export async function writeRuleMatches(
	userId: string,
	matches: RuleMatches,
	options: OneRuleOptions,
	inTransaction: InTransaction
): Promise<number> {
	let updated = 0;
	for (const { rule, ids, refiled } of matches) {
		const targetNature = rule.targetNature ?? null;
		updated += await writeRuleRows(
			inTransaction,
			userId,
			ids,
			unpinnedWhere(userId, targetNature),
			{
				targetCategory: rule.targetCategory,
				targetNature,
				tagIds: rule.tags.map((link) => link.tagId)
			}
		);
		updated += await writeRuleRows(inTransaction, userId, refiled, refiledWhere(userId), {
			targetCategory: rule.targetCategory,
			targetNature: null,
			tagIds: addedRuleTags(rule, options.addedTagIds)
		});
	}

	return updated;
}

/**
 * Whether `rule`'s write would change this row: the preview counts and the apply collects through
 * this one predicate (#1614). See OneRuleOptions for the rows a rule already filed.
 */
function ruleWriteChanges(
	row: RefileRow,
	rule: {
		targetCategory: string;
		targetNature?: TransactionNature | null;
		tags: { tagId: string }[];
	},
	addedTagIds: string[] | undefined
): boolean {
	return row.manualCategory === null
		? unpinnedChanges(row, rule.targetNature ?? null)
		: refileChanges(row, rule, addedRuleTags(rule, addedTagIds));
}

type InTransaction = (write: (tx: TransactionClient) => Promise<number>) => Promise<number>;

/** Writes one rule's rows in bounded chunks; returns rows written. */
async function writeRuleRows(
	inTransaction: InTransaction,
	userId: string,
	ids: string[],
	where: Prisma.TransactionWhereInput,
	write: { targetCategory: string; targetNature: TransactionNature | null; tagIds: string[] }
): Promise<number> {
	let updated = 0;
	for (let start = 0; start < ids.length; start += WRITE_CHUNK) {
		const chunk = ids.slice(start, start + WRITE_CHUNK);
		updated += await inTransaction(async (tx) => {
			// The ids the category write is about to use, read with ITS where, so the tags land on
			// exactly the rows that get the category (a row with a member-set nature keeps both).
			// Residual: on PostgreSQL and MySQL a row pinned between this read and the update keeps
			// its pin and may still get the tags (#1457 note, pass 1).
			const eligible = write.tagIds.length
				? (
						await tx.transaction.findMany({
							where: { ...where, id: { in: chunk } },
							select: { id: true }
						})
					).map((row) => row.id)
				: chunk;
			if (eligible.length === 0) return 0;
			const result = await tx.transaction.updateMany({
				where: { ...where, id: { in: eligible } },
				data: {
					...manualCategoryUpdate(write.targetCategory, 'rule'),
					...(write.targetNature ? { natureManual: write.targetNature } : {})
				}
			});
			if (write.tagIds.length) await linkRuleTags(tx, userId, eligible, write.tagIds);
			return result.count;
		});
	}
	return updated;
}

/**
 * Files the existing rows the member's rule wins (#1521, #1619); null when the rule is not theirs.
 * The posted id is a claim: resolved with `userId` in the same where before anything is written.
 */
export async function applyRuleToPast(
	userId: string,
	ruleId: string,
	addedTagIds: string[] = []
): Promise<number | null> {
	const rule = await prisma.categoryRule.findFirst({
		where: { id: ruleId, userId },
		select: { id: true }
	});
	if (!rule) return null;
	return applyCategoryRules(userId, { onlyRuleId: rule.id, addedTagIds });
}

export interface RuleConditionsInput {
	accountId: string;
	direction: string;
	amountMin: string;
	amountMax: string;
	/** Tag NAMES, as the tag picker posts them: an existing one is reused, a new one created. */
	tagNames: string[];
	/**
	 * On an edit, the unit the rule's bounds were stored in: the form shows them in it, so it reads
	 * them back in it, not in today's base currency (which would move them, or refuse a fraction).
	 */
	storedDenomination?: Denomination | null;
}

/** Null for none, undefined for a text that is no bound. */
export function readRuleBound(
	value: string,
	denomination: Denomination
): number | null | undefined {
	if (value === '') return null;
	// A bound is a magnitude: a minus sign is refused, not folded.
	const minorUnits = parseManualAmountCents(value, denomination);
	return minorUnits !== null && minorUnits > 0 ? minorUnits : undefined;
}

export type ResolvedRuleConditions = RuleConditions & { tagIds: string[] };

/**
 * The conditions and tags a form posts, validated positively at the boundary (#1457). The account
 * and the tags are CLAIMS: resolved with `userId` in the same where, and one that does not resolve
 * is refused as not found. Amounts are read at the chosen account's denomination, else the
 * member's base, and that pair is stored beside them.
 */
export async function resolveRuleConditions(
	userId: string,
	input: RuleConditionsInput
): Promise<
	| { ok: true; value: ResolvedRuleConditions }
	| { ok: false; status: 400; error: string }
	// authz-exempt: the caller logs the refusal (readConditions in routes/rules/+page.server.ts)
	| { ok: false; status: 404; reference: 'account' }
> {
	const direction = input.direction.trim();
	if (direction !== '' && !isRuleDirection(direction)) {
		return { ok: false, status: 400, error: m.rules_error_invalid() };
	}

	const rawAccountId = input.accountId.trim();
	let account: Denomination | null = null;
	let accountId: string | null = null;
	if (rawAccountId !== '') {
		accountId = normalizeId(rawAccountId);
		account = accountId
			? await prisma.account.findFirst({
					where: { id: accountId, userId },
					select: { currency: true, exponent: true }
				})
			: null;
		// authz-exempt: the caller logs the refusal, as the 404 above says
		if (!account) return { ok: false, status: 404, reference: 'account' };
	}

	const tagNames = new Map<string, string>();
	for (const raw of input.tagNames) {
		const tagName = normalizeTagName(raw);
		if (tagName) tagNames.set(computeNameKey(tagName), tagName);
	}
	if (tagNames.size > MAX_TAGS_PER_TRANSACTION) {
		return {
			ok: false,
			status: 400,
			error: m.tags_error_too_many({ max: MAX_TAGS_PER_TRANSACTION })
		};
	}

	const rawMin = input.amountMin.trim();
	const rawMax = input.amountMax.trim();
	let amountMinMinor: number | null = null;
	let amountMaxMinor: number | null = null;
	let denomination: Denomination | null = null;
	if (rawMin !== '' || rawMax !== '') {
		denomination = account ?? input.storedDenomination ?? (await totalsCurrency(userId));
		const min = readRuleBound(rawMin, denomination);
		const max = readRuleBound(rawMax, denomination);
		if (min === undefined || max === undefined) {
			const max = maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, denomination);
			return {
				ok: false,
				status: 400,
				error: m.rules_error_invalid_amount({ max: formatCents(max, undefined, denomination) })
			};
		}
		if (min !== null && max !== null && min > max) {
			return { ok: false, status: 400, error: m.rules_error_amount_range() };
		}
		amountMinMinor = min;
		amountMaxMinor = max;
	}

	// Last, once nothing else can refuse, so a refused rule creates no tag. Through the one
	// get-or-create every tag path uses: the tag is the member's by construction (userId in its key).
	const tagIds: string[] = [];
	for (const tagName of tagNames.values()) {
		tagIds.push((await resolveTagByName(userId, tagName)).id);
	}

	return {
		ok: true,
		value: {
			accountId,
			direction: direction === '' ? null : direction,
			amountMinMinor,
			amountMaxMinor,
			amountCurrency: denomination?.currency ?? null,
			amountExponent: denomination?.exponent ?? null,
			tagIds
		}
	};
}

/** Bounds an `IN (...)` list and the transaction holding it. */
const WRITE_CHUNK = 500;

/**
 * Adds the rule's tags to rows, in the rule's order, while a row stays within
 * MAX_TAGS_PER_TRANSACTION: existing links are COUNTED (tags/bulk.ts says why a cap held only by
 * replacing breaks on an adding path). A full row keeps its category and gets no further tag; a
 * rule is automatic, so one full row must not block the rest. Tags are re-read under `userId`.
 */
async function linkRuleTags(
	tx: TransactionClient,
	userId: string,
	transactionIds: string[],
	tagIds: string[]
): Promise<void> {
	const owned = await tx.tag.findMany({
		where: { id: { in: tagIds }, userId },
		select: { id: true }
	});
	const ownedIds = new Set(owned.map((tag) => tag.id));
	const ordered = tagIds.filter((id) => ownedIds.has(id));
	if (ordered.length === 0) return;
	const existing = await tx.transactionTag.findMany({
		where: { transactionId: { in: transactionIds } },
		select: { transactionId: true, tagId: true }
	});
	const linked = new Map<string, Set<string>>();
	for (const link of existing) {
		const set = linked.get(link.transactionId) ?? new Set<string>();
		set.add(link.tagId);
		linked.set(link.transactionId, set);
	}
	const data: Array<{ transactionId: string; tagId: string }> = [];
	for (const transactionId of transactionIds) {
		const set = linked.get(transactionId) ?? new Set<string>();
		for (const tagId of ordered) {
			if (set.size >= MAX_TAGS_PER_TRANSACTION) break;
			if (set.has(tagId)) continue;
			set.add(tagId);
			data.push({ transactionId, tagId });
		}
	}
	if (data.length > 0) await tx.transactionTag.createMany({ data });
}

function normalizeRuleField(value: string): string {
	return value
		.trim()
		.replace(/\s+/g, ' ')
		.slice(0, MAX_RULE_FIELD_LENGTH + 1);
}

function parseRuleTargetNature(value: string): TransactionNature | null {
	const normalized = value.trim();
	if (!normalized) return null;
	return isTransactionNature(normalized) ? normalized : null;
}

function isValidRuleField(value: string): boolean {
	return value.length > 0 && value.length <= MAX_RULE_FIELD_LENGTH && !/[<>\p{Cc}]/u.test(value);
}

function normalizedContains(value: string, matchText: string): boolean {
	return normalizeForMatch(value).includes(normalizeForMatch(matchText));
}

function anonymizeRulePreview(value: string): string {
	return normalizeRuleField(value)
		.replace(
			/\b(?:REF[A-Z0-9]{3,}|[A-Z0-9]*\d[A-Z0-9]{6,})\b/gi,
			(match) => `${match.slice(0, 3)}...`
		)
		.replace(/\b\d{8,}\b/g, (match) => `${match.slice(0, 4)}...`)
		.slice(0, 48);
}

import type { RequestEvent } from '@sveltejs/kit';
import { sameDenomination, type Denomination } from '$lib/domain/money';
import type { TransactionClient } from '$lib/server/auth';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { isRuleTargetLive, readCategoryNameKeys } from '$lib/server/categories/references';
import {
	isSafeRegexPattern,
	matchCategoryRules,
	parseCategoryRuleInput,
	patternCost,
	readRuleBound,
	writeRuleMatches,
	type CategoryRuleInput,
	type NormalizedCategoryRule,
	type RuleMatches
} from '$lib/server/categorization/rules';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete, logSensitiveUpdate } from '$lib/server/logging/data';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { pruneOrphanTagsWithin, tagIdsWithin } from '$lib/server/tags/service';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiBody } from './contract';
import { ApiRefusal } from './problem';
import {
	addOnce,
	API_MAX_TAGS,
	existingCategory,
	isKeyKnown,
	once,
	writeAsMember
} from './writers';

/** The categorization rules through the API (#1801). `writers.ts` says how a write is held. */

/**
 * Every rule is tried on every transaction it is applied to, so this is a bound on that work, far
 * under what a backup holds. The predefined ones count.
 */
export const API_MAX_RULES = 500;
/**
 * And on what its patterns cost together, in instructions: the pages of the member and each import run
 * them all, with nobody to stop them. Twelve of the costliest pattern a rule takes, or a hundred plain
 * ones. On a label of 300 characters that is 2.6 ms (measured, #1801).
 */
export const API_MAX_PATTERN_COST = 2_000;

export async function addRule(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/rules', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/rules', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/rules', operation: 'create_rule', body } as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const fields = ruleOf({
			name: body.name,
			matchText: body.match,
			targetCategory: body.category,
			targetNature: body.nature ?? undefined,
			isRegex: body.regex,
			enabled: body.enabled
		});
		const conditions = await conditionsOf(tx, userId, body, NO_CONDITIONS);
		if ((await tx.categoryRule.count({ where: { userId } })) >= API_MAX_RULES) {
			throw new ApiRefusal(409, 'The account has too many rules, predefined ones included.');
		}
		if (fields.isRegex) await refuseCostly(tx, userId, fields.matchText, null);
		const tagIds = await tagsOf(tx, userId, body.tags ?? []);
		// Last, so that a right guess at a name costs a change of the day.
		const targetCategory = await existingCategory(tx, userId, body.category);
		await tx.categoryRule.create({
			data: {
				id: keyId,
				userId,
				...fields,
				...conditions,
				targetCategory,
				direction: directionOf(body.type ?? null),
				tags: { create: tagIds.map((tagId) => ({ tagId })) }
			}
		});
		return { keyId };
	});
}

export async function changeRule(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/rules/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/rules/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	const pruned = await writeAsMember(caller, event, async (tx, countWrite) => {
		const rule =
			id &&
			(await tx.categoryRule.findFirst({
				where: { id, userId },
				include: { tags: { select: { tagId: true } } }
			}));
		if (!rule) {
			logReferenceRefused(userId, 'rule');
			throw new ApiRefusal(404, 'No such rule.');
		}
		await countWrite();

		const { enabled = rule.enabled, ...edited } = body;
		// The switch alone, as on the page: a predefined rule stays one.
		if (Object.keys(edited).length === 0) {
			await tx.categoryRule.updateMany({ where: { id: rule.id, userId }, data: { enabled } });
			return 0;
		}
		const fields = ruleOf({
			name: body.name ?? rule.name,
			matchText: body.match ?? rule.matchText,
			targetCategory: body.category ?? rule.targetCategory,
			targetNature: (body.nature === undefined ? rule.targetNature : body.nature) ?? undefined,
			isRegex: body.regex ?? rule.isRegex,
			enabled
		});
		if (fields.isRegex && (body.match !== undefined || body.regex)) {
			await refuseCostly(tx, userId, fields.matchText, rule.id);
		}
		const conditions = await conditionsOf(tx, userId, body, rule);
		const next = body.tags && (await tagsOf(tx, userId, body.tags));
		const targetCategory =
			body.category === undefined
				? rule.targetCategory
				: await existingCategory(tx, userId, body.category);
		await tx.categoryRule.updateMany({
			where: { id: rule.id, userId },
			data: {
				...fields,
				...conditions,
				targetCategory,
				...(body.type !== undefined && { direction: directionOf(body.type) }),
				// As on the page: edited, a predefined rule is the member's own.
				defaultRuleKey: null
			}
		});
		if (!next) return 0;

		const current = rule.tags.map(({ tagId }) => tagId);
		const removed = current.filter((tagId) => !next.includes(tagId));
		await tx.categoryRuleTag.deleteMany({
			where: { ruleId: rule.id, rule: { userId }, tagId: { in: removed } }
		});
		await tx.categoryRuleTag.createMany({
			data: next
				.filter((tagId) => !current.includes(tagId))
				.map((tagId) => ({ ruleId: rule.id, tagId }))
		});
		return pruneOrphanTagsWithin(tx, userId, removed);
	});
	logSensitiveUpdate(userId, 'update_rule', caller.tokenId);
	if (pruned > 0) logSensitiveDelete(userId, pruned, 'prune_tags');
	return { data: { id: id as string } };
}

/** The check of the page, the cost of a pattern included. */
function ruleOf(input: CategoryRuleInput): NormalizedCategoryRule {
	const parsed = parseCategoryRuleInput(input);
	if (parsed.ok) return parsed.value;
	throw new ApiRefusal(
		400,
		input.isRegex && !isSafeRegexPattern(input.matchText)
			? 'match: not a regular expression in the RE2 syntax, or one that costs too much to run.'
			: 'name, match, category: 1 to 80 characters, with no < or >.'
	);
}

async function refuseCostly(
	tx: TransactionClient,
	userId: string,
	pattern: string,
	/** The rule being changed, whose own pattern this one replaces. */
	changed: string | null
) {
	const others = await tx.categoryRule.findMany({
		where: { userId, isRegex: true, ...(changed && { id: { not: changed } }) },
		select: { matchText: true }
	});
	const cost = others.reduce((sum, { matchText }) => sum + patternCost(matchText), 0);
	if (cost + patternCost(pattern) > API_MAX_PATTERN_COST) {
		throw new ApiRefusal(
			409,
			'match: the regular expressions of the rules cost too much together.'
		);
	}
}

const directionOf = (type: 'income' | 'expense' | null) =>
	type && (type === 'expense' ? 'debit' : 'credit');

async function tagsOf(tx: TransactionClient, userId: string, names: string[]): Promise<string[]> {
	const ids = await tagIdsWithin(tx, userId, names, API_MAX_TAGS);
	if (ids === 'too-many') throw new ApiRefusal(409, 'tags: the account has too many tags.');
	return [...ids];
}

interface Conditions {
	accountId: string | null;
	amountMinMinor: number | null;
	amountMaxMinor: number | null;
	amountCurrency: string | null;
	amountExponent: number | null;
}
const NO_CONDITIONS: Conditions = {
	accountId: null,
	amountMinMinor: null,
	amountMaxMinor: null,
	amountCurrency: null,
	amountExponent: null
};

/**
 * The account and the amounts once `body` is laid over `stored`. The amounts are in the unit the page
 * reads them in: the account's, else the one they were stored in, else the base currency. One kept from
 * another unit is refused, never read as so many of the new one.
 */
async function conditionsOf(
	tx: TransactionClient,
	userId: string,
	body: { accountId?: string | null; minAmount?: string | null; maxAmount?: string | null },
	stored: Conditions
): Promise<Conditions | object> {
	const { minAmount, maxAmount } = body;
	if (body.accountId === undefined && minAmount === undefined && maxAmount === undefined) return {};

	const accountId =
		body.accountId === undefined ? stored.accountId : body.accountId && normalizeId(body.accountId);
	let unit: Denomination | null = null;
	if (accountId !== null) {
		unit = await tx.account.findFirst({
			where: { id: accountId, userId },
			select: { currency: true, exponent: true }
		});
		if (!unit) {
			logReferenceRefused(userId, 'account');
			throw new ApiRefusal(400, 'accountId: none has this id. GET /api/v1/accounts lists them.');
		}
	}
	const kept =
		stored.amountCurrency !== null && stored.amountExponent !== null
			? { currency: stored.amountCurrency, exponent: stored.amountExponent }
			: null;
	unit ??= kept ?? (await totalsCurrency(userId, tx));

	const read = (field: 'minAmount' | 'maxAmount', before: number | null) => {
		const typed = body[field];
		if (typed === undefined) {
			if (before !== null && !(kept && sameDenomination(kept, unit))) {
				throw new ApiRefusal(
					409,
					`${field}: send it again, or null. It was not in ${unit.currency}.`
				);
			}
			return before;
		}
		const cents = typed && readRuleBound(typed, unit);
		if (cents === undefined || cents === '') {
			throw new ApiRefusal(
				400,
				`${field}: zero, too large, or with more decimals than ${unit.currency} has.`
			);
		}
		return cents;
	};
	const amountMinMinor = read('minAmount', stored.amountMinMinor);
	const amountMaxMinor = read('maxAmount', stored.amountMaxMinor);
	if (amountMinMinor !== null && amountMaxMinor !== null && amountMinMinor > amountMaxMinor) {
		throw new ApiRefusal(400, 'minAmount: above maxAmount.');
	}
	const any = amountMinMinor !== null || amountMaxMinor !== null;
	return {
		accountId,
		amountMinMinor,
		amountMaxMinor,
		amountCurrency: any ? unit.currency : null,
		amountExponent: any ? unit.exponent : null
	};
}

/** How long the matching may run, and how long before it lets the other requests through. */
const MATCH_MS = 30_000;
const SLICE_MS = 50;

/**
 * Pauses every `SLICE_MS` for the other requests, and gives up once it ran for `MATCH_MS`: rules and
 * labels are the member's to write, so a token decides how long this takes. In processor time of the
 * whole server, since waiting for the database is no work.
 */
function pacer(): () => Promise<void> | undefined {
	let ran = 0;
	let from = process.cpuUsage();
	return () => {
		const { user, system } = process.cpuUsage(from);
		const slice = (user + system) / 1000;
		if (slice < SLICE_MS) return;
		ran += slice;
		if (ran > MATCH_MS) {
			throw new ApiRefusal(
				409,
				'Too long to match: too many rules and transactions, or a busy server.'
			);
		}
		return new Promise((resolve) =>
			setImmediate(() => {
				from = process.cpuUsage();
				resolve();
			})
		);
	};
}

/** The members whose rules are being matched: one run each, however many tokens. */
const matching = new Set<string>();

/**
 * Files past transactions as the buttons of the page do, with their own code (#1801).
 *
 * Counted, then matched with nothing held, then written whole or not at all. Counted first, so that a
 * run that fails costs a change of the day too. Each write checks its rows again, and any rule that
 * changed since undoes the whole: one that won nothing may win now.
 */
export async function applyRules(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/rules/apply', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/rules/apply', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/rules/apply', body, counted: true } as const;
	const write = (matches: RuleMatches, rules?: string) =>
		once(
			caller,
			event,
			request,
			async (tx) => {
				if ((await rulesInForce(tx, userId)) !== rules) {
					throw new ApiRefusal(409, 'The rules changed meanwhile. Send it again.');
				}
				return { result: await writeRuleMatches(userId, matches, {}, (chunk) => chunk(tx)) };
			},
			async () => 0
		);
	const run = async () => {
		if (await isKeyKnown(userId, event)) return write([]);
		if (matching.has(userId)) {
			throw new ApiRefusal(429, 'Rules are being applied already. Try again in 5 s.', {
				'retry-after': '5'
			});
		}
		matching.add(userId);
		try {
			const onlyRuleId = body.ruleId === undefined ? undefined : await ownRule(userId, body.ruleId);
			await writeAsMember(caller, event, (_, countWrite) => countWrite());
			const rules = await rulesInForce(prisma, userId);
			return await write(await matchCategoryRules(userId, { onlyRuleId }, pacer()), rules);
		} finally {
			matching.delete(userId);
		}
	};
	const { result: changed, isFirst } = await run();
	if (isFirst) logSensitiveUpdate(userId, 'apply_rules', caller.tokenId);
	return { data: { changed, repeated: !isFirst } };
}

async function ownRule(userId: string, posted: string): Promise<string> {
	const id = normalizeId(posted);
	const rule =
		id && (await prisma.categoryRule.findFirst({ where: { id, userId }, select: { id: true } }));
	if (!rule) {
		logReferenceRefused(userId, 'rule');
		throw new ApiRefusal(400, 'ruleId: none has this id. GET /api/v1/rules lists them.');
	}
	return rule.id;
}

/** Which rules run, as they are now: read before the matching, and again under the lock. */
async function rulesInForce(db: TransactionClient, userId: string): Promise<string> {
	const rules = await db.categoryRule.findMany({
		where: { userId, enabled: true },
		orderBy: { id: 'asc' },
		select: { id: true, updatedAt: true, targetCategory: true }
	});
	const categories = await readCategoryNameKeys(db, userId);
	return JSON.stringify(
		rules
			.filter(({ targetCategory }) => isRuleTargetLive(targetCategory, categories))
			.map(({ id, updatedAt }) => [id, updatedAt])
	);
}

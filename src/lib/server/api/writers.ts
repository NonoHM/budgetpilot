import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { createHash } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { MAX_CATEGORY_NAME_LENGTH, UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { denominationOf } from '$lib/domain/currencies';
import { sameDenomination, type Denomination } from '$lib/domain/money';
import { normalizeTagName, pickTagColorToken } from '$lib/domain/tags';
import { MAX_YEARS_AHEAD, type TransactionNature } from '$lib/domain/transaction';
import {
	AccountWriteError,
	archiveStatementAccount,
	createStatementAccountWithin,
	linkNetWorthAccount,
	renameStatementAccountWithin,
	type AccountWriteRefusal
} from '$lib/server/accounts/service';
import type { TransactionClient } from '$lib/server/auth';
import { isAccessTokenLive, type ApiCaller } from '$lib/server/auth/accessTokens';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { countApiWrite, type ApiCounter } from '$lib/server/auth/securityEvents';
import { MAX_RESTORED } from '$lib/server/backup/schema';
import {
	carryFromMonthFor,
	checkManualEntry,
	ensureManualAccount,
	manualEntryRow,
	newBudgetRow,
	normalizeBudgetCategoryName,
	parseBudgetAmountCents,
	type ManualEntryRefusal
} from '$lib/server/budget/dashboard';
import { readEffectiveCategoryCounts } from '$lib/server/categories/effectiveCount';
import { findCategoryByTypedName } from '$lib/server/categories/nameMatch';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { parseCategoryName, renameCategoryWithin } from '$lib/server/categories/service';
import {
	isForeignKeyViolation,
	isTransientWriteConflict,
	isUniqueConstraintViolation,
	withConcurrentWriteRetry
} from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logApiCreate, logSensitiveDelete, logSensitiveUpdate } from '$lib/server/logging/data';
import { inTotalsCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { positionsStateBalance } from '$lib/server/net-worth/positionGuards';
import {
	checkNetWorthAccount,
	createNetWorthAccountWithin,
	isNetWorthNameTaken,
	recordBalanceWithin,
	type CheckedNetWorthAccount
} from '$lib/server/net-worth/service';
import { lockMember } from '$lib/server/receipts/removals';
import {
	pruneOrphanTagsWithin,
	recolorTag,
	renameTag,
	replaceTagsWithin
} from '$lib/server/tags/service';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { isOwnRow } from '$lib/server/transactions/note';
import {
	clearCategoryNatureWithin,
	InvalidCategoryNatureInputError,
	normalizeCategoryName,
	saveCategoryNatureMapping
} from '$lib/server/transactions/nature';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiBody, ApiRouteId } from './contract';
import { AccessTokenEnded, ApiRefusal } from './problem';

/**
 * What the API changes (#1731), and the only code of it that writes. The member is the token's,
 * never the request's, and every id or name a request gives is looked up with that member in the
 * same query.
 *
 * SENT TWICE. A request that adds something carries an `Idempotency-Key`: the second one finds what
 * the first added and answers the same. A change sets values, so it can be sent again as it is.
 *
 * CUT HALFWAY. One database transaction holds everything a request writes, so either all of it is
 * there or none.
 */

const DAY_MS = 86_400_000;
/** How long a key is remembered at least. While what it added exists, it always is. */
const KEY_KEPT_MS = 30 * DAY_MS;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Counts a change before it is tried, so that a refused one costs one too: what a refusal says of an
 * amount could otherwise be asked for ever (#1802). Every step after it must leave the count alone.
 */
export const countBefore = (caller: ApiCaller, event: RequestEvent): Promise<void> =>
	writeAsMember(caller, event, (_, countWrite) => countWrite());

/** Counts the change, or refuses it. Called once the request is known to change something. */
type CountWrite = () => Promise<void>;

/**
 * Runs a write under the member's lock, so that two of the same member go one after the other: the
 * same key sent twice at once, or the last change the day allows. Run again whole when the engine
 * aborts it, or when a page created or pruned one of its tags meanwhile.
 */
export async function writeAsMember<T>(
	caller: ApiCaller,
	event: RequestEvent,
	write: (tx: TransactionClient, countWrite: CountWrite) => Promise<T>,
	/** Which daily limit it counts in: deletions have their own (#1804). */
	counter: ApiCounter = 'api_write'
): Promise<T> {
	const { userId } = caller;
	const origin = requestOrigin(event);
	return withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				if (!(await lockMember(tx, userId)) || !(await isAccessTokenLive(tx, caller))) {
					throw new AccessTokenEnded();
				}
				return write(tx, async () => {
					const wait = await countApiWrite(tx, userId, origin, counter);
					if (wait === null) return;
					logWorkRateLimited('API', { counter: 'subject' }, userId);
					const what = counter === 'api_write' ? 'changes' : 'deletions';
					throw new ApiRefusal(429, `Too many ${what} in 24 hours. Try again in ${wait} s.`, {
						'retry-after': String(wait)
					});
				});
			}, LONG_TRANSACTION_OPTIONS),
		(caught) =>
			isTransientWriteConflict(caught) ||
			isUniqueConstraintViolation(caught) ||
			isForeignKeyViolation(caught)
	);
}

/** RFC 8941 quotes it; most clients send it bare. Both name the same key. */
function idempotencyKey({ request }: RequestEvent): string {
	const sent = request.headers.get('idempotency-key');
	if (sent === null) {
		throw new ApiRefusal(
			400,
			'Send an Idempotency-Key header, new each time and the same when sending a request again.'
		);
	}
	const key = /^"([^"]*)"$/.exec(sent)?.[1] ?? sent;
	if (!/^[\x21\x23-\x5b\x5d-\x7e]{1,255}$/.test(key)) {
		throw new ApiRefusal(
			400,
			'Idempotency-Key: 1 to 255 letters, digits or signs, with no space, quote or backslash.'
		);
	}
	return key;
}

/** What a request added, by the column its key remembers it in, or by the id made from its key. */
type Added =
	| { readonly transactionId: string }
	| { readonly budgetId: string }
	| { readonly netWorthAccountId: string }
	| { readonly keyId: string };

/**
 * The id of what else the API adds (#1800, #1801), made from the key: `ApiCreation` has no column for
 * it, and this finds what a key added without one. It is no secret, like any id: a request only ever
 * reaches a row with its member beside it.
 */
const idOfKey = (userId: string, keyHash: string) =>
	`api${sha256(`${userId}\n${keyHash}`).slice(0, 32)}`;

/** Which of these ids still name something of this member that has its id from a key. */
export async function stillThere(tx: TransactionClient, userId: string, ids: string[]) {
	const query = { where: { userId, id: { in: ids } }, select: { id: true } } as const;
	const rows = [
		...(await tx.category.findMany(query)),
		...(await tx.tag.findMany(query)),
		...(await tx.account.findMany(query)),
		// Deleted, a goal keeps its row.
		...(await tx.savingsGoal.findMany({
			...query,
			where: { ...query.where, deletedAt: null }
		})),
		...(await tx.categoryRule.findMany(query)),
		...(await tx.scheduledTransaction.findMany(query)),
		...(await tx.memberRate.findMany(query)),
		...(await tx.receipt.findMany(query))
	];
	return new Set(rows.map(({ id }) => id));
}

/** Forgets the keys older than a month whose row is gone. */
async function forgetOldKeys(tx: TransactionClient, userId: string, now: Date) {
	const old = await tx.apiCreation.findMany({
		where: {
			userId,
			transactionId: null,
			budgetId: null,
			netWorthAccountId: null,
			createdAt: { lt: new Date(now.getTime() - KEY_KEPT_MS) }
		},
		select: { id: true, keyHash: true }
	});
	if (old.length === 0) return;
	const kept = await stillThere(
		tx,
		userId,
		old.map(({ keyHash }) => idOfKey(userId, keyHash))
	);
	const gone = old.filter(({ keyHash }) => !kept.has(idOfKey(userId, keyHash)));
	await tx.apiCreation.deleteMany({ where: { userId, id: { in: gone.map(({ id }) => id) } } });
}

export const keyHashOf = (event: RequestEvent) => sha256(idempotencyKey(event));

const BEFORE = {
	requestHash: true,
	transactionId: true,
	budgetId: true,
	netWorthAccount: { select: { id: true, deletedAt: true } }
} as const;
const keyOf = (userId: string, keyHash: string) => ({
	where: { userId_keyHash: { userId, keyHash } },
	select: BEFORE
});
type Before = NonNullable<
	Awaited<ReturnType<typeof prisma.apiCreation.findUnique<ReturnType<typeof keyOf>>>>
>;

/** Whether this key was sent before: only spares work, since `once` asks again under the lock. */
export async function isKeyKnown(userId: string, event: RequestEvent): Promise<boolean> {
	return (await prisma.apiCreation.findUnique(keyOf(userId, keyHashOf(event)))) !== null;
}

/** Runs `first` once for the `Idempotency-Key` of the request, and `again` each time it comes back. */
export async function once<T>(
	caller: ApiCaller,
	event: RequestEvent,
	{
		route,
		body,
		counted = false
	}: {
		route: ApiRouteId;
		body: object;
		/** Whether the caller counted the change before. */
		counted?: boolean;
	},
	first: (tx: TransactionClient, keyId: string) => Promise<{ result: T; columns?: object }>,
	again: (tx: TransactionClient, keyId: string, before: Before) => Promise<T>
): Promise<{ result: T; isFirst: boolean }> {
	const { userId } = caller;
	const keyHash = keyHashOf(event);
	// The parsed body, so spaces and the order of the fields do not make it another request.
	const requestHash = sha256(`POST ${route}\n${JSON.stringify(body)}`);
	const keyId = idOfKey(userId, keyHash);

	return writeAsMember(caller, event, async (tx, countWrite) => {
		const before = await tx.apiCreation.findUnique(keyOf(userId, keyHash));
		if (before) {
			if (before.requestHash !== requestHash) {
				throw new ApiRefusal(422, 'This Idempotency-Key was sent before with another request.');
			}
			return { result: await again(tx, keyId, before), isFirst: false };
		}
		if (!counted) await countWrite();
		const { result, columns } = await first(tx, keyId);

		const now = new Date();
		await forgetOldKeys(tx, userId, now);
		await tx.apiCreation.create({
			data: {
				...columns,
				userId,
				keyHash,
				requestHash,
				tokenName: caller.tokenName,
				createdAt: now
			}
		});
		return { result, isFirst: true };
	});
}

/** Adds something once for its `Idempotency-Key`: sent again, the request gets the first answer. */
export async function addOnce(
	caller: ApiCaller,
	event: RequestEvent,
	{
		operation,
		...request
	}: { route: ApiRouteId; operation: Parameters<typeof logApiCreate>[1]; body: object },
	add: (tx: TransactionClient, keyId: string) => Promise<Added>
): Promise<{ data: { id: string } }> {
	const { userId } = caller;
	const { result: id, isFirst } = await once(
		caller,
		event,
		request,
		async (tx, keyId) => {
			const added = await add(tx, keyId);
			return { result: Object.values(added)[0], columns: 'keyId' in added ? {} : added };
		},
		async (tx, keyId, before) => {
			// A removed net worth account keeps its row, for the past of the curve.
			const account = before.netWorthAccount?.deletedAt === null ? before.netWorthAccount.id : null;
			const id =
				before.transactionId ??
				before.budgetId ??
				account ??
				((await stillThere(tx, userId, [keyId])).has(keyId) ? keyId : null);
			if (id === null) {
				throw new ApiRefusal(409, 'What was added with this Idempotency-Key was deleted.');
			}
			return id;
		}
	);
	if (isFirst) logApiCreate(userId, operation, caller.tokenId);
	return { data: { id } };
}

export async function addTransaction(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/transactions', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/transactions', 'POST'>> {
	const { userId } = caller;
	idempotencyKey(event); // refused before anything below is created

	// Both exist for good once created, as on the page: a refused request leaves nothing else.
	const { id: accountId } = await ensureManualAccount(userId);
	const { id: categoryId } = await resolveCategoryByName(userId, UNCLASSIFIED_CATEGORY);

	const request = { route: '/api/v1/transactions', operation: 'create_transaction', body } as const;
	return addOnce(caller, event, request, async (tx) => {
		// Read again under the lock: changing the base currency moves this account while it is empty.
		const account = await tx.account.findFirstOrThrow({
			where: { id: accountId, userId },
			select: { id: true, currency: true, exponent: true }
		});
		const entry = checkManualEntry(
			{
				date: body.date,
				label: body.label,
				amount: body.amount,
				category: UNCLASSIFIED_CATEGORY
			},
			account
		);
		if ('refused' in entry) throw new ApiRefusal(400, explainRefusal(entry, account.currency));

		const category = body.category ? await existingCategory(tx, userId, body.category) : null;
		const { id } = await tx.transaction.create({
			data: {
				...manualEntryRow(account, entry),
				userId,
				categoryId,
				...manualCategoryUpdate(category, null),
				notes: body.note || null
			},
			select: { id: true }
		});
		if (body.tags) await replaceTags(tx, userId, id, body.tags);
		return { transactionId: id };
	});
}

export async function changeTransaction(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/transactions/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/transactions/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	const pruned = await writeAsMember(caller, event, async (tx, countWrite) => {
		const row =
			id &&
			(await tx.transaction.findFirst({
				where: { id, userId },
				select: { id: true, source: true }
			}));
		if (!row) {
			logReferenceRefused(userId, 'transaction');
			throw new ApiRefusal(404, 'No such transaction.');
		}
		await countWrite();

		if (body.category !== undefined) {
			const category =
				body.category === null ? null : await existingCategory(tx, userId, body.category);
			const { count } = await tx.transaction.updateMany({
				// In the write itself, as on the page: a split made meanwhile must not slip through.
				where: { id: row.id, userId, splits: { none: {} } },
				data: manualCategoryUpdate(category, null)
			});
			if (count === 0) {
				throw new ApiRefusal(
					409,
					'category: this transaction is split, and its parts have theirs.'
				);
			}
		}
		if (body.note !== undefined) {
			if (!isOwnRow(row.source)) {
				throw new ApiRefusal(
					409,
					'note: only a transaction added by hand or by the API takes one.'
				);
			}
			await tx.transaction.updateMany({
				where: { id: row.id, userId },
				data: { notes: body.note || null }
			});
		}
		if (!body.tags) return 0;
		return pruneOrphanTagsWithin(tx, userId, await replaceTags(tx, userId, row.id, body.tags));
	});
	logSensitiveUpdate(userId, 'update_transaction', caller.tokenId);
	if (pruned > 0) logSensitiveDelete(userId, pruned, 'prune_tags');
	return { data: { id: id as string } };
}

export async function addBudget(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/budgets', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/budgets', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/budgets', operation: 'save_budget', body } as const;
	return addOnce(caller, event, request, async (tx) => {
		const category = await existingCategory(tx, userId, body.category);
		if (normalizeBudgetCategoryName(category) === '') {
			throw new ApiRefusal(400, 'category: its name is not one a budget takes.');
		}
		// One budget per category (#1561): adding another would replace its limit and its carry.
		const taken = await tx.monthlyBudget.findFirst({
			where: { userId, categoryNameKey: computeNameKey(category) },
			select: { id: true }
		});
		if (taken) throw new ApiRefusal(409, 'category: it has a budget already.');

		const currency = await totalsCurrency(userId, tx);
		const { id } = await tx.monthlyBudget.create({
			data: {
				...newBudgetRow(category, limitOf(body.limit, currency), currency, body.carry),
				userId
			},
			select: { id: true }
		});
		return { budgetId: id };
	});
}

export async function changeBudget(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/budgets/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/budgets/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const budget = id && (await tx.monthlyBudget.findFirst({ where: { id, userId } }));
		if (!budget) {
			logReferenceRefused(userId, 'budget');
			throw new ApiRefusal(404, 'No such budget.');
		}
		await countWrite();

		// As on the page, a new limit is in the base currency, and brings back a budget kept in another.
		const currency = await totalsCurrency(userId, tx);
		if (body.limit === undefined && !sameDenomination(budget, currency)) {
			throw new ApiRefusal(
				409,
				`limit: this budget is still in ${budget.currency}. Send its limit in ${currency.currency}.`
			);
		}
		const amountCents =
			body.limit === undefined ? budget.amountCents : limitOf(body.limit, currency);
		await tx.monthlyBudget.updateMany({
			where: { id: budget.id, userId },
			data: {
				...inTotalsCurrency(currency),
				amountCents,
				carryFromMonth: carryFromMonthFor(body.carry, budget, {
					...currency,
					categoryName: budget.categoryName,
					amountCents
				})
			}
		});
	});
	logSensitiveUpdate(userId, 'update_budget', caller.tokenId);
	return { data: { id: id as string } };
}

function limitOf(limit: string, currency: Denomination): number {
	const amountCents = parseBudgetAmountCents(limit, currency);
	if (amountCents === null) {
		throw new ApiRefusal(
			400,
			`limit: zero, too large, or with more decimals than ${currency.currency} has.`
		);
	}
	return amountCents;
}

export const NOT_A_CURRENCY = 'currency: not an ISO 4217 code in use.';
/** Half of what a backup can hold, for the reason on `API_MAX_TAGS`. It holds removed ones too. */
const API_MAX_NET_WORTH_ACCOUNTS = MAX_RESTORED.netWorthAccounts / 2;
/** The page draws every balance ever stored: past it, a script stores no more. Ten a day for 5 years. */
export const API_MAX_BALANCES = 20_000;

export async function addNetWorthAccount(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/net-worth/accounts', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/net-worth/accounts', 'POST'>> {
	const { userId } = caller;
	const request = {
		route: '/api/v1/net-worth/accounts',
		operation: 'create_net_worth_account',
		body
	} as const;
	return addOnce(caller, event, request, async (tx) => {
		const currency =
			body.currency === undefined
				? await totalsCurrency(userId, tx)
				: denominationOf(body.currency);
		if (!currency) throw new ApiRefusal(400, NOT_A_CURRENCY);
		const checked = netWorthAccountOf(body, currency);
		if ((await tx.netWorthAccount.count({ where: { userId } })) >= API_MAX_NET_WORTH_ACCOUNTS) {
			throw new ApiRefusal(409, 'The net worth has too many accounts, removed ones included.');
		}
		await refuseTooManyBalances(tx, userId);
		await refuseTakenName(tx, userId, checked.name, null);
		return { netWorthAccountId: await createNetWorthAccountWithin(tx, userId, checked, currency) };
	});
}

/**
 * Its type stays: another one unlinks the accounts that file transactions under it and turns the
 * sign of the curve, which is for the page to show.
 */
export async function changeNetWorthAccount(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/net-worth/accounts/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/net-worth/accounts/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const account =
			id &&
			(await tx.netWorthAccount.findFirst({
				where: { id, userId, deletedAt: null },
				include: {
					accounts: { where: { userId, bankConnectionId: { not: null } }, select: { id: true } }
				}
			}));
		if (!account) {
			logReferenceRefused(userId, 'net_worth_account');
			throw new ApiRefusal(404, 'No such net worth account.');
		}
		await countWrite();
		if (account.accounts.length > 0) {
			throw new ApiRefusal(409, 'A bank connection updates this account.');
		}

		if (body.name !== undefined) {
			await refuseTakenName(tx, userId, body.name, account.id);
			await tx.netWorthAccount.updateMany({
				where: { id: account.id, userId },
				data: { name: body.name, nameKey: computeNameKey(body.name) }
			});
		}
		if (body.balance !== undefined) {
			await refuseTooManyBalances(tx, userId);
			const { name, type } = account;
			const change = { name, type, balance: body.balance, date: body.date };
			const checked = netWorthAccountOf(change, account);
			if (await positionsStateBalance(tx, userId, account.id, checked.asOf)) {
				throw new ApiRefusal(
					409,
					'balance: the positions of this account state it, except for a past day.'
				);
			}
			await recordBalanceWithin(tx, userId, account, checked);
		}
	});
	logSensitiveUpdate(userId, 'update_net_worth_account', caller.tokenId);
	return { data: { id: id as string } };
}

async function refuseTooManyBalances(tx: TransactionClient, userId: string) {
	if ((await tx.netWorthSnapshot.count({ where: { userId } })) >= API_MAX_BALANCES) {
		throw new ApiRefusal(409, 'balance: the net worth has too many balances already.');
	}
}

const NET_WORTH_REFUSED = {
	name: () => 'name: 1 to 120 characters.',
	type: () => 'type: not one of the net worth.',
	balance: (currency: string) => `balance: too large, or with more decimals than ${currency} has.`,
	date: () => 'date: not a past day (UTC). For the balance of today, leave it out.'
};

function netWorthAccountOf(
	{ date, ...input }: { name: string; type: string; balance: string; date?: string },
	currency: Denomination
): CheckedNetWorthAccount {
	const checked = checkNetWorthAccount({ ...input, asOfDate: date }, currency, false);
	const refuse = (field: keyof typeof NET_WORTH_REFUSED) =>
		new ApiRefusal(400, NET_WORTH_REFUSED[field](currency.currency));
	if ('refused' in checked) throw refuse(checked.refused);
	// Today is « now » to the service, and would be another point when sent again tomorrow.
	if (date !== undefined && !checked.asOf) throw refuse('date');
	if (checked.type === 'debt' && checked.balanceCents < 0) {
		throw new ApiRefusal(400, 'balance: for a debt, what is owed, as a positive number.');
	}
	return checked;
}

async function refuseTakenName(...asked: Parameters<typeof isNetWorthNameTaken>) {
	if (await isNetWorthNameTaken(...asked)) {
		throw new ApiRefusal(409, 'name: another net worth account has it.');
	}
}

/** Half of what a backup can hold, for the reason on `API_MAX_TAGS`. */
const API_MAX_CATEGORIES = MAX_RESTORED.categories / 2;
const API_MAX_ACCOUNTS = MAX_RESTORED.accounts / 2;

export async function addCategory(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/categories', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/categories', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/categories', operation: 'create_category', body } as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const name = await freeCategoryName(tx, userId, body.name, null);
		if ((await tx.category.count({ where: { userId } })) >= API_MAX_CATEGORIES) {
			throw new ApiRefusal(409, 'The account has too many categories.');
		}
		await tx.category.create({
			data: { id: keyId, userId, name, nameKey: computeNameKey(name) }
		});
		if (body.nature) await setNature(tx, userId, name, body.nature);
		return { keyId };
	});
}

export async function changeCategory(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/categories/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/categories/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	const { cleared, ...data } = await writeAsMember(caller, event, async (tx, countWrite) => {
		const category =
			id &&
			(await tx.category.findFirst({ where: { id, userId }, select: { id: true, name: true } }));
		// The stored name of « not categorized » is no category, as in what the API lists.
		if (!category || computeNameKey(category.name) === computeNameKey(UNCLASSIFIED_CATEGORY)) {
			logReferenceRefused(userId, 'category');
			throw new ApiRefusal(404, 'No such category.');
		}
		await countWrite();

		let { name } = category;
		if (body.name !== undefined) {
			name = await freeCategoryName(tx, userId, body.name, category.id);
			await refuseLeftovers(tx, userId, category.name, name);
		}
		// Before the rename: refused after it, a loop would have all of it written and undone, uncounted.
		if (body.nature && !normalizeCategoryName(name)) throw new ApiRefusal(400, NO_NATURE);
		if (body.name !== undefined) {
			await renameCategoryWithin(tx, userId, category.id, name);
		}
		if (body.nature) await setNature(tx, userId, name, body.nature);
		const cleared = body.nature === null && (await clearCategoryNatureWithin(tx, userId, name));
		const affected = await filedUnder(tx, userId, { id: category.id, name });
		return { id: category.id, affected, cleared };
	});
	logSensitiveUpdate(userId, 'update_category', caller.tokenId);
	if (cleared) logSensitiveDelete(userId, 'delete_nature_mapping');
	return { data };
}

/** The name as stored, held to the rules of `/categories`. */
async function freeCategoryName(
	tx: TransactionClient,
	userId: string,
	typed: string,
	/** The category being renamed, which may take another spelling of its own name. */
	renamed: string | null
): Promise<string> {
	const parsed = parseCategoryName(typed);
	if ('refused' in parsed) {
		throw new ApiRefusal(
			400,
			parsed.refused === 'invalid'
				? `name: 1 to ${MAX_CATEGORY_NAME_LENGTH} characters.`
				: 'name: kept for what is not categorized.'
		);
	}
	const others = await tx.category.findMany({
		where: { userId, ...(renamed && { id: { not: renamed } }) },
		select: { name: true }
	});
	if (findCategoryByTypedName(parsed.name, others)) {
		throw new ApiRefusal(409, 'name: another category has it.');
	}
	return parsed.name;
}

/**
 * A restored file can hold a budget or a nature on a name that no category has. One of each fits a
 * name: a category that brings its own there is refused, as the page does.
 */
async function refuseLeftovers(tx: TransactionClient, userId: string, from: string, to: string) {
	const where = { userId, categoryNameKey: { in: [computeNameKey(from), computeNameKey(to)] } };
	if (
		(await tx.monthlyBudget.count({ where })) > 1 ||
		(await tx.categoryNatureMapping.count({ where })) > 1
	) {
		throw new ApiRefusal(409, 'name: a budget or a nature without a category has it.');
	}
}

const NO_NATURE = 'nature: a category with < or > in its name takes none.';

async function setNature(
	tx: TransactionClient,
	userId: string,
	categoryName: string,
	nature: TransactionNature
) {
	try {
		await saveCategoryNatureMapping(userId, { categoryName, nature }, tx);
	} catch (caught) {
		if (!(caught instanceof InvalidCategoryNatureInputError)) throw caught;
		throw new ApiRefusal(400, NO_NATURE);
	}
}

/** What a rename moves, for a script that has nobody to ask (#1800): the page asks first. */
export async function filedUnder(
	tx: TransactionClient,
	userId: string,
	{ id, name }: { id: string; name: string }
) {
	const nameKey = computeNameKey(name);
	const [filed, past] = [
		await tx.categoryRule.findMany({ where: { userId }, select: { targetCategory: true } }),
		await tx.categorizationRule.findMany({ where: { userId }, select: { targetCategory: true } })
	];
	return {
		transactions: (await readEffectiveCategoryCounts(userId, tx)).get(id) ?? 0,
		splits: await tx.transactionSplit.count({
			where: { categoryId: id, transaction: { userId } }
		}),
		rules: [...filed, ...past].filter((rule) => computeNameKey(rule.targetCategory) === nameKey)
			.length,
		budgets: await tx.monthlyBudget.count({ where: { userId, categoryNameKey: nameKey } })
	};
}

export async function addTag(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/tags', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/tags', 'POST'>> {
	const { userId } = caller;
	const request = { route: '/api/v1/tags', operation: 'create_tag', body } as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const name = normalizeTagName(body.name);
		const nameKey = computeNameKey(name);
		if (await tx.tag.findFirst({ where: { userId, nameKey }, select: { id: true } })) {
			throw new ApiRefusal(409, TAG_TAKEN);
		}
		if ((await tx.tag.count({ where: { userId } })) >= API_MAX_TAGS) {
			throw new ApiRefusal(409, 'The account has too many tags.');
		}
		const colorToken = body.color ?? pickTagColorToken(nameKey);
		await tx.tag.create({ data: { id: keyId, userId, name, nameKey, colorToken } });
		return { keyId };
	});
}

const TAG_TAKEN = 'name: another tag has it.';
const NO_TAG = 'No such tag.';

export async function changeTag(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/tags/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/tags/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const tag = id && (await tx.tag.findFirst({ where: { id, userId }, select: { id: true } }));
		if (!tag) {
			logReferenceRefused(userId, 'tag');
			throw new ApiRefusal(404, NO_TAG);
		}
		await countWrite();
		if (body.name !== undefined) {
			const renamed = await renameTag(userId, tag.id, body.name, tx);
			// Nothing may follow it in this transaction: PostgreSQL has aborted it.
			if (renamed === 'duplicate') throw new ApiRefusal(409, TAG_TAKEN);
			// authz-exempt: the member's own a moment ago. A rule edited on its page, which takes no lock,
			// can have removed it since.
			if (renamed === 'not-found') throw new ApiRefusal(404, NO_TAG);
		}
		if (body.color !== undefined) {
			const recolored = await recolorTag(userId, tag.id, body.color, tx);
			// authz-exempt: the same
			if (recolored === 'not-found') throw new ApiRefusal(404, NO_TAG);
		}
	});
	logSensitiveUpdate(userId, 'update_tag', caller.tokenId);
	return { data: { id: id as string } };
}

export async function addAccount(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/accounts', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/accounts', 'POST'>> {
	const { userId } = caller;
	const request = {
		route: '/api/v1/accounts',
		operation: 'create_statement_account',
		body
	} as const;
	return addOnce(caller, event, request, async (tx, keyId) => {
		const denomination =
			body.currency === undefined
				? await totalsCurrency(userId, tx)
				: denominationOf(body.currency);
		if (!denomination) throw new ApiRefusal(400, NOT_A_CURRENCY);
		if ((await tx.account.count({ where: { userId } })) >= API_MAX_ACCOUNTS) {
			throw new ApiRefusal(409, 'There are too many accounts, archived ones included.');
		}
		await orRefuse(() =>
			createStatementAccountWithin(tx, { id: keyId, userId, name: body.name, denomination })
		);
		return { keyId };
	});
}

export async function changeAccount(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/accounts/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/accounts/[id]', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);

	await writeAsMember(caller, event, async (tx, countWrite) => {
		const account =
			id &&
			(await tx.account.findFirst({
				where: { id, userId },
				select: { id: true, source: true, archivedAt: true }
			}));
		if (!account) {
			logReferenceRefused(userId, 'account');
			throw new ApiRefusal(404, 'No such account.');
		}
		await countWrite();

		const { name, archived, netWorthAccountId } = body;
		const accountId = account.id;
		// `ensureManualAccount` finds it by its name: renamed, the next entry would open another.
		if (account.source === 'manual' && (name !== undefined || archived !== undefined)) {
			throw new ApiRefusal(
				409,
				'The account of the transactions added by hand keeps its name and stays open.'
			);
		}
		await orRefuse(async () => {
			// Archived already, it keeps the day it was: sent again, a change changes nothing.
			if (archived !== undefined && archived !== (account.archivedAt !== null)) {
				await archiveStatementAccount({ userId, accountId, archived }, tx);
			}
			if (netWorthAccountId !== undefined) {
				await linkNetWorthAccount({ userId, accountId, netWorthAccountId }, tx);
			}
			// Last: a link refused after it would tell for free whether the name is taken, a try at a time.
			if (name !== undefined) await renameStatementAccountWithin(tx, { userId, accountId, name });
		});
	});
	logSensitiveUpdate(userId, 'update_statement_account', caller.tokenId);
	return { data: { id: id as string } };
}

const ACCOUNT_REFUSED: Record<
	AccountWriteRefusal,
	readonly [status: 400 | 404 | 409, detail: string]
> = {
	'name-required': [400, 'name: 1 to 120 characters.'],
	'name-too-long': [400, 'name: 1 to 120 characters.'],
	'name-taken': [409, 'name: another account has it.'],
	'discriminant-taken': [409, 'Another account has this bank account number.'],
	'not-found': [404, 'No such account.'],
	'net-worth-not-found': [
		400,
		'netWorthAccountId: none has this id, or it is of type real_estate or other.'
	],
	'net-worth-already-synced': [409, 'netWorthAccountId: another bank account feeds it already.'],
	'net-worth-holds-positions': [409, 'netWorthAccountId: its positions state its balance.']
};

/** Runs what the page runs, its refusals in the words of the API. */
async function orRefuse<T>(write: () => Promise<T>): Promise<T> {
	try {
		return await write();
	} catch (caught) {
		if (!(caught instanceof AccountWriteError)) throw caught;
		throw new ApiRefusal(...ACCOUNT_REFUSED[caught.reason]);
	}
}

/**
 * The stored name of the category asked for. It is laid over the one the row came with
 * (`manualCategoryUpdate`), so null means the same for every row: back to it. The author is left
 * unknown there: a script's choice teaches the suggestions nothing.
 */
export async function existingCategory(
	tx: TransactionClient,
	userId: string,
	name: string
): Promise<string> {
	const nameKey = computeNameKey(name);
	const category =
		// The stored name of « not categorized » is no category, as in what the API lists.
		nameKey === computeNameKey(UNCLASSIFIED_CATEGORY)
			? null
			: await tx.category.findFirst({ where: { userId, nameKey }, select: { name: true } });
	if (!category) {
		logReferenceRefused(userId, 'category');
		throw new ApiRefusal(400, 'category: none has this name. GET /api/v1/categories lists them.');
	}
	return category.name;
}

/**
 * Half of what a backup can hold: past it a script creates no new tag, so a leaked token cannot use
 * up the room the member needs for theirs.
 */
export const API_MAX_TAGS = MAX_RESTORED.tags / 2;

async function replaceTags(tx: TransactionClient, userId: string, id: string, names: string[]) {
	const unlinked = await replaceTagsWithin(tx, userId, id, names, API_MAX_TAGS);
	if (unlinked === 'too-many') throw new ApiRefusal(409, 'tags: the account has too many tags.');
	return unlinked;
}

function explainRefusal(refusal: ManualEntryRefusal, currency: string): string {
	if (refusal.refused === 'amount') {
		return `amount: zero, too large, or with more decimals than ${currency} has.`;
	}
	if (refusal.refused === 'too-far-ahead') {
		return `date: more than ${MAX_YEARS_AHEAD.transaction} year ahead.`;
	}
	return `Not a transaction: ${refusal.violations.join(', ')}.`;
}

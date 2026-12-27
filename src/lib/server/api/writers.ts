import { createHash } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { denominationOf } from '$lib/domain/currencies';
import { sameDenomination, type Denomination } from '$lib/domain/money';
import { MAX_YEARS_AHEAD } from '$lib/domain/transaction';
import type { TransactionClient } from '$lib/server/auth';
import { isAccessTokenLive, type ApiCaller } from '$lib/server/auth/accessTokens';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { countApiWrite } from '$lib/server/auth/securityEvents';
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
import { resolveCategoryByName } from '$lib/server/categories/resolve';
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
import {
	checkNetWorthAccount,
	createNetWorthAccountWithin,
	isNetWorthNameTaken,
	recordBalanceWithin,
	type CheckedNetWorthAccount
} from '$lib/server/net-worth/service';
import { lockMember } from '$lib/server/receipts/removals';
import { pruneOrphanTagsWithin, replaceTagsWithin } from '$lib/server/tags/service';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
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

/** Counts the change, or refuses it. Called once the request is known to change something. */
type CountWrite = () => Promise<void>;

/**
 * Runs a write under the member's lock, so that two of the same member go one after the other: the
 * same key sent twice at once, or the last change the day allows. Run again whole when the engine
 * aborts it, or when a page created or pruned one of its tags meanwhile.
 */
async function writeAsMember<T>(
	caller: ApiCaller,
	event: RequestEvent,
	write: (tx: TransactionClient, countWrite: CountWrite) => Promise<T>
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
					const wait = await countApiWrite(tx, userId, origin);
					if (wait === null) return;
					logWorkRateLimited('API', { counter: 'subject' }, userId);
					throw new ApiRefusal(429, `Too many changes in 24 hours. Try again in ${wait} s.`, {
						'retry-after': String(wait)
					});
				});
			}),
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

/** What a request added, by the column its key remembers it in. */
type Added =
	| { readonly transactionId: string }
	| { readonly budgetId: string }
	| { readonly netWorthAccountId: string };

/** Adds something once for its `Idempotency-Key`: sent again, the request gets the first answer. */
async function addOnce(
	caller: ApiCaller,
	event: RequestEvent,
	{
		route,
		operation,
		body
	}: { route: ApiRouteId; operation: Parameters<typeof logApiCreate>[1]; body: object },
	add: (tx: TransactionClient) => Promise<Added>
): Promise<{ data: { id: string } }> {
	const { userId } = caller;
	const keyHash = sha256(idempotencyKey(event));
	// The parsed body, so spaces and the order of the fields do not make it another request.
	const requestHash = sha256(`POST ${route}\n${JSON.stringify(body)}`);

	const { id, created } = await writeAsMember(caller, event, async (tx, countWrite) => {
		const before = await tx.apiCreation.findUnique({
			where: { userId_keyHash: { userId, keyHash } },
			select: {
				requestHash: true,
				transactionId: true,
				budgetId: true,
				netWorthAccount: { select: { id: true, deletedAt: true } }
			}
		});
		if (before) {
			if (before.requestHash !== requestHash) {
				throw new ApiRefusal(422, 'This Idempotency-Key was sent before with another request.');
			}
			// A removed net worth account keeps its row, for the past of the curve.
			const account = before.netWorthAccount?.deletedAt === null ? before.netWorthAccount.id : null;
			const id = before.transactionId ?? before.budgetId ?? account;
			if (id === null) {
				throw new ApiRefusal(409, 'What was added with this Idempotency-Key was deleted.');
			}
			return { id, created: false };
		}
		await countWrite();
		const added = await add(tx);

		const now = new Date();
		await tx.apiCreation.deleteMany({
			where: {
				userId,
				transactionId: null,
				budgetId: null,
				netWorthAccountId: null,
				createdAt: { lt: new Date(now.getTime() - KEY_KEPT_MS) }
			}
		});
		await tx.apiCreation.create({
			data: { ...added, userId, keyHash, requestHash, tokenName: caller.tokenName, createdAt: now }
		});
		return { id: Object.values(added)[0], created: true };
	});
	if (created) logApiCreate(userId, operation, caller.tokenId);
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
			if (row.source !== 'manual') {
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
		if (!currency) throw new ApiRefusal(400, 'currency: not an ISO 4217 code in use.');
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
			await recordBalanceWithin(tx, userId, account, netWorthAccountOf(change, account));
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

/**
 * The stored name of the category asked for. It is laid over the one the row came with
 * (`manualCategoryUpdate`), so null means the same for every row: back to it. The author is left
 * unknown there: a script's choice teaches the suggestions nothing.
 */
async function existingCategory(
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
const API_MAX_TAGS = MAX_RESTORED.tags / 2;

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

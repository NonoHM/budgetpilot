import { createHash } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { MAX_YEARS_AHEAD } from '$lib/domain/transaction';
import type { TransactionClient } from '$lib/server/auth';
import { isAccessTokenLive, type ApiCaller } from '$lib/server/auth/accessTokens';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { countApiWrite } from '$lib/server/auth/securityEvents';
import { MAX_RESTORED } from '$lib/server/backup/schema';
import {
	checkManualEntry,
	ensureManualAccount,
	manualEntryRow,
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
import { computeNameKey } from '$lib/server/naming/nameKey';
import { lockMember } from '$lib/server/receipts/removals';
import { pruneOrphanTagsWithin, replaceTagsWithin } from '$lib/server/tags/service';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiBody } from './contract';
import { AccessTokenEnded, ApiRefusal } from './problem';

/**
 * What the API changes (#1731), and the only code of it that writes. The member is the token's,
 * never the request's, and every id or name a request gives is looked up with that member in the
 * same query.
 *
 * SENT TWICE. An added transaction carries an `Idempotency-Key`: the second request finds the first
 * one's row and answers the same. A change sets values, so it can be sent again as it is.
 *
 * CUT HALFWAY. One database transaction holds everything a request writes, so either all of it is
 * there or none.
 */

const DAY_MS = 86_400_000;
/** How long a key is remembered at least. While its transaction exists, it always is. */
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
			'Send an Idempotency-Key header, new for each transaction and the same when sending it again.'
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

export async function addTransaction(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/transactions', 'POST'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/transactions', 'POST'>> {
	const { userId } = caller;
	const keyHash = sha256(idempotencyKey(event));
	// The parsed body, so spaces and the order of the fields do not make it another request.
	const requestHash = sha256(`POST /api/v1/transactions\n${JSON.stringify(body)}`);

	// Both exist for good once created, as on the page: a refused request leaves nothing else.
	const { id: accountId } = await ensureManualAccount(userId);
	const { id: categoryId } = await resolveCategoryByName(userId, UNCLASSIFIED_CATEGORY);

	const { id, created } = await writeAsMember(caller, event, async (tx, countWrite) => {
		const before = await tx.apiCreation.findUnique({
			where: { userId_keyHash: { userId, keyHash } },
			select: { requestHash: true, transactionId: true }
		});
		if (before) {
			if (before.requestHash !== requestHash) {
				throw new ApiRefusal(422, 'This Idempotency-Key was sent before with another body.');
			}
			if (before.transactionId === null) {
				throw new ApiRefusal(409, 'The transaction added with this Idempotency-Key was deleted.');
			}
			return { id: before.transactionId, created: false };
		}
		await countWrite();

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

		const category = await existingCategory(tx, userId, body.category ?? null);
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

		const now = new Date();
		await tx.apiCreation.deleteMany({
			where: {
				userId,
				transactionId: null,
				createdAt: { lt: new Date(now.getTime() - KEY_KEPT_MS) }
			}
		});
		await tx.apiCreation.create({
			data: {
				userId,
				keyHash,
				requestHash,
				tokenName: caller.tokenName,
				transactionId: id,
				createdAt: now
			}
		});
		return { id, created: true };
	});
	if (created) logApiCreate(userId, caller.tokenId);
	return { data: { id } };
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
			const category = await existingCategory(tx, userId, body.category);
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

/**
 * The stored name of the category asked for. It is laid over the one the row came with
 * (`manualCategoryUpdate`), so null means the same for every row: back to it. The author is left
 * unknown there: a script's choice teaches the suggestions nothing.
 */
async function existingCategory(
	tx: TransactionClient,
	userId: string,
	name: string | null
): Promise<string | null> {
	if (name === null) return null;
	const category = await tx.category.findFirst({
		// The stored name of « not categorized » is no category, as in what the API lists.
		where: { userId, nameKey: computeNameKey(name), name: { not: UNCLASSIFIED_CATEGORY } },
		select: { name: true }
	});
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

import { createHash } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { MAX_SPLIT_NOTE_LENGTH } from '$lib/domain/allocation';
import { parseMoney } from '$lib/domain/money';
import { applyKindSign } from '$lib/domain/transaction';
import { stateBalanceWithin, type StatementRefusal } from '$lib/server/accounts/reconciliation';
import type { TransactionClient } from '$lib/server/auth';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logApiCreate, logSensitiveUpdate } from '$lib/server/logging/data';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { attachReceipt, type ReceiptRefusal } from '$lib/server/receipts/service';
import { throughUploadGate } from '$lib/server/receipts/uploadGate';
import {
	clearSplitsWithin,
	replaceSplitsWithin,
	type ReplaceSplitsResult
} from '$lib/server/transactions/splits';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import {
	clearReadPair,
	confirmTransferPairWithin,
	type LinkRefusal
} from '$lib/server/transactions/transferPairs';
import { normalizeId } from '$lib/server/transactions/where';
import type { ApiAnswer, ApiBody } from './contract';
import { ApiRefusal } from './problem';
import { stillThere } from '$lib/server/database/idempotency';
import { countBefore, isKeyKnown, keyHashOf, once, writeAsMember } from './writers';

/**
 * Splits, natures, transfers, receipts and statement balances through the API (#1802), written by the
 * code of the pages. `writers.ts` says how a write is held.
 *
 * A checked statement holds none of these back, as on the pages: none changes an amount, a day or an
 * account, so the balance that was checked stays what it was.
 */

type DetailsBody = ApiBody<'/api/v1/transactions/[id]/details', 'PATCH'>;

const noTransaction = (userId: string) => {
	logReferenceRefused(userId, 'transaction');
	return new ApiRefusal(404, 'No such transaction.');
};

export async function changeDetails(
	caller: ApiCaller,
	body: DetailsBody,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/transactions/[id]/details', 'PATCH'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);
	const partner = normalizeId(body.transferPairId ?? null);

	await countBefore(caller, event);
	await writeAsMember(caller, event, async (tx) => {
		const row = id && (await lockedRow(tx, userId, id, partner));
		if (!row) throw noTransaction(userId);

		if (body.transferPairId === null && row.transferPairId) {
			await unlink(tx, userId, row.id, row.transferPairId);
		}
		if (body.splits?.length === 0) await clearSplitsWithin(tx, userId, row.id);
		else if (body.splits) await split(tx, userId, row, body.splits);
		if (body.nature !== undefined) {
			await tx.transaction.updateMany({
				where: { id: row.id, userId },
				data: { natureManual: body.nature }
			});
		}
		// Linked already, by this request sent before: nothing to do.
		const isLinking = typeof body.transferPairId === 'string';
		if (isLinking && partner !== row.transferPairId) {
			const linked = await confirmTransferPairWithin(tx, userId, row.id, partner);
			if (!linked.ok) throw new ApiRefusal(...PAIR_REFUSALS[linked.reason]);
		}
	});
	logSensitiveUpdate(userId, 'update_transaction', caller);
	return { data: { id: id as string } };
}

/**
 * The row, read once it is locked with the other sides it has or is given, all in the order
 * `linkInside` takes: a link the page writes meanwhile is waited for and seen, not crossed.
 */
async function lockedRow(tx: TransactionClient, userId: string, id: string, partner: string) {
	const find = () =>
		tx.transaction.findFirst({
			where: { id, userId },
			select: {
				id: true,
				amountCents: true,
				type: true,
				currency: true,
				exponent: true,
				transferPairId: true
			}
		});
	const before = await find();
	if (!before) return null;
	const sides = [id, before.transferPairId ?? '', partner].filter((each) => each !== '');
	for (const side of [...new Set(sides)].sort()) {
		await tx.transaction.updateMany({
			where: { id: side, userId },
			data: { updatedAt: new Date() }
		});
	}
	return find();
}

type Row = NonNullable<Awaited<ReturnType<typeof lockedRow>>>;

async function unlink(tx: TransactionClient, userId: string, id: string, partner: string) {
	if ((await clearReadPair(tx, userId, id, partner)) > 0) return;
	throw new ApiRefusal(409, 'transferPairId: the link changed meanwhile. Send it again.');
}

async function split(
	tx: TransactionClient,
	userId: string,
	row: Row,
	parts: NonNullable<DetailsBody['splits']>
) {
	const categories = await tx.category.findMany({
		where: { userId, nameKey: { in: parts.map(({ category }) => computeNameKey(category)) } },
		select: { id: true, nameKey: true }
	});
	const idOf = new Map(categories.map(({ id, nameKey }) => [nameKey, id]));
	// An imported expense is stored without its sign, and its parts like it (#1802): what a request
	// gives is what the API shows, so the sign is turned with that of the transaction.
	const shown = applyKindSign(row.amountCents, resolveTransactionType(row));
	const turn = shown === row.amountCents ? 1 : -1;

	const result = await replaceSplitsWithin(
		tx,
		userId,
		row.id,
		parts.map(({ category, amount, note }, position) => {
			const read = parseMoney(amount, {
				currency: row.currency,
				exponent: row.exponent,
				allowZero: false,
				requireSafeInteger: true
			});
			if (!read) {
				throw new ApiRefusal(
					400,
					`splits.${position}.amount: zero, too large, or with more decimals than ${row.currency} has.`
				);
			}
			return {
				// None: refused by the one check that refuses another member's.
				categoryId: idOf.get(computeNameKey(category)) ?? '',
				amountCents: turn * read.minorUnits,
				note
			};
		})
	);
	if (!result.ok) throw splitRefusal(userId, result);
}

function splitRefusal(
	userId: string,
	result: Extract<ReplaceSplitsResult, { ok: false }>
): ApiRefusal {
	switch (result.reason) {
		case 'not-found':
			return noTransaction(userId);
		case 'count':
			return new ApiRefusal(400, 'splits: not a number of parts it takes.');
		case 'sum':
			return new ApiRefusal(
				400,
				'splits: the parts do not add up to the amount of the transaction.'
			);
		case 'amount':
			return new ApiRefusal(
				400,
				`splits.${result.positions[0]}.amount: not with the sign of the amount of the transaction.`
			);
		case 'note':
			return new ApiRefusal(
				400,
				`splits.${result.positions[0]}.note: more than ${MAX_SPLIT_NOTE_LENGTH} characters.`
			);
		case 'category':
			return new ApiRefusal(
				400,
				`splits.${result.positions[0]}.category: none has this name. GET /api/v1/categories lists them.`
			);
	}
}

const PAIR_REFUSALS: Record<LinkRefusal, [400 | 409, string]> = {
	'not-found': [400, 'transferPairId: no transaction has this id.'],
	'same-transaction': [400, 'transferPairId: this is the transaction itself.'],
	'already-paired': [409, 'transferPairId: one of the two is linked already. Unlink it first.'],
	adjustment: [409, 'transferPairId: one of the two is the adjustment of a statement.'],
	split: [409, 'transferPairId: one of the two is split.'],
	'same-account': [409, 'transferPairId: both are in the same account.'],
	'same-direction': [409, 'transferPairId: one has to go out and the other come in.'],
	'zero-amount': [409, 'transferPairId: one of the two has an amount of zero.'],
	'unequal-amount': [409, 'transferPairId: the two amounts differ.']
};

const RECEIPTS = '/api/v1/transactions/[id]/receipts';

const RECEIPT_REFUSALS: Record<
	Exclude<ReceiptRefusal, 'transaction' | 'gone' | 'storage' | 'unexpected'>,
	[400 | 409 | 413 | 415, string]
> = {
	empty: [400, 'The file is empty.'],
	'too-large': [413, 'The file is larger than this server takes.'],
	format: [415, 'Not a JPEG, PNG, WebP or HEIC picture, nor a PDF.'],
	damaged: [400, 'The file is damaged or incomplete.'],
	duplicate: [409, 'The transaction has this very file already.'],
	'too-many': [409, 'The transaction has as many receipts as it can.'],
	full: [409, 'The account has no room left for receipts added with a token.']
};

/** Of the member's room for receipts: a leaked token cannot fill the other half (as `API_MAX_TAGS`). */
const API_RECEIPT_SHARE = 0.5;

/**
 * The key is looked up before the file is written, so a request sent again leaves nothing on the disk,
 * and again under the lock. The day's count comes first: a file refused for want of room was written.
 * All of it once the member's file before is done, so a request sent twice at once counts once.
 */
export async function addReceipt(
	caller: ApiCaller,
	read: () => Promise<Uint8Array>,
	event: RequestEvent
): Promise<ApiAnswer<typeof RECEIPTS, 'POST'>> {
	const { userId } = caller;
	const id = normalizeId(event.params.id ?? null);
	if (!id) throw noTransaction(userId);
	const name = fileName(event.request);
	keyHashOf(event); // refused before its turn when there is none

	const answer = await throughUploadGate(
		userId,
		event.request,
		async () => {
			const isKnown = await isKeyKnown(userId, event);
			if (!isKnown) await countBefore(caller, event);
			const bytes = await read();
			const sha256 = createHash('sha256').update(bytes).digest('hex');
			const request = { route: RECEIPTS, body: { id, name, sha256 }, counted: true } as const;
			let isFirst = false;
			const commit = async (
				record: (tx: TransactionClient, keyId: string) => Promise<string>
			): Promise<string> => {
				const done = await once(
					caller,
					event,
					request,
					async (tx, keyId) => ({ result: await record(tx, keyId) }),
					async (tx, keyId) => {
						if ((await stillThere(tx, userId, [keyId])).has(keyId)) return keyId;
						throw new ApiRefusal(409, 'What was added with this Idempotency-Key was deleted.');
					}
				);
				isFirst = done.isFirst;
				return done.result;
			};
			if (isKnown) {
				const again = await commit(() => {
					throw new ApiRefusal(409, 'This Idempotency-Key was just forgotten. Send it again.');
				});
				return { id: again, isFirst };
			}
			const result = await attachReceipt(
				userId,
				id,
				{ name, bytes },
				{ commit, share: API_RECEIPT_SHARE }
			);
			if (result.ok) return { id: result.id, isFirst };
			if (result.reason === 'transaction') throw noTransaction(userId);
			if (
				result.reason === 'storage' ||
				result.reason === 'gone' ||
				result.reason === 'unexpected'
			) {
				throw new Error(`receipt not kept: ${result.reason}`);
			}
			throw new ApiRefusal(...RECEIPT_REFUSALS[result.reason]);
		},
		'api'
	);
	if (!answer) {
		throw new ApiRefusal(429, 'Too many files in 15 minutes.', { 'retry-after': '900' });
	}
	if (answer.isFirst) logApiCreate(userId, 'attach_receipt', caller);
	return { data: { id: answer.id } };
}

/** In a header and not in the address, which ends up in logs (`ASVS v5.0.0-14.2.1`). */
function fileName({ headers }: Request): string {
	const sent = headers.get('file-name') ?? '';
	try {
		if (/^[\x20-\x7e]*$/.test(sent)) return decodeURIComponent(sent);
	} catch {
		// A broken escape, or bytes that are not UTF-8: refused below.
	}
	throw new ApiRefusal(400, 'File-Name: percent-encode it in UTF-8, as in `caf%C3%A9.pdf`.');
}

const STATEMENT_REFUSALS: Record<Exclude<StatementRefusal, 'not-found'>, [400 | 409, string]> = {
	date: [400, 'date: not a day it takes.'],
	'date-future': [400, 'date: in the future.'],
	'date-before-last': [409, 'date: before the last statement recorded.'],
	balance: [400, 'balance: too large, or with more decimals than the currency has.'],
	'other-currency': [409, 'The account holds transactions in another currency.'],
	'not-adjustable': [409, 'The balance cannot be recorded.'],
	conflict: [409, 'The account changed meanwhile. Send it again.']
};

/**
 * A balance the transactions do not add up to is refused, and by how much is not said: this
 * permission only writes. Closing the gap is a choice among rows, which the page shows.
 */
export async function recordStatement(
	caller: ApiCaller,
	body: ApiBody<'/api/v1/statement-balances/[id]', 'PATCH'>,
	event: RequestEvent
): Promise<ApiAnswer<'/api/v1/statement-balances/[id]', 'PATCH'>> {
	const { userId } = caller;
	const accountId = normalizeId(event.params.id ?? null);
	await countBefore(caller, event);
	const result = await writeAsMember(caller, event, (tx) =>
		stateBalanceWithin(tx, { userId, accountId, ...body, allowThousandsSeparator: false })
	);

	if (result.status === 'refused') {
		if (result.reason === 'not-found') throw new ApiRefusal(404, 'No such account.'); // authz-exempt: logged by `readStated`, for the page as well
		throw new ApiRefusal(...STATEMENT_REFUSALS[result.reason]);
	}
	if (result.status === 'gap') {
		throw new ApiRefusal(
			409,
			'balance: the transactions of the account do not add up to it. Its page shows the difference.'
		);
	}
	logSensitiveUpdate(userId, 'reconcile_account', caller);
	return { data: { id: accountId, compared: result.status === 'matched' } };
}

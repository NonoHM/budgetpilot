import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { FORCE_DELETION } from '$lib/domain/accessTokens';
import {
	DELETABLE_KINDS,
	deletionName,
	isDeletableKind,
	type DeletableKind,
	type DeletionFilter,
	type WaitingByToken,
	type WaitingDeletion
} from '$lib/domain/apiDeletions';
import { normalizeForMatch } from '$lib/domain/normalize';
import { pageOf, type Paging } from '$lib/domain/paging';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import { getLocale } from '$lib/paraglide/runtime';
import { apiTakesChanges } from '$lib/server/auth/accessTokenPolicy';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { notHeldBackWhere } from '$lib/server/auth/twoFactorPolicy';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { lockMember } from '$lib/server/database/lockMember';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { errorFields, log } from '$lib/server/logging';
import { logReferenceRefused, logScopeRefused } from '$lib/server/logging/authz';
import { logSensitiveUpdate } from '$lib/server/logging/data';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { flushReceiptRemovals } from '$lib/server/receipts/removals';
import { normalizeId } from '$lib/server/transactions/where';
import type { RouteWith } from './contract';
import { deletable } from './deletable';
import { ApiRefusal } from './problem';
import { apiDelete } from './route';
import { writeAsMember } from './writers';

/**
 * Deletions through the API (#1804), and the only code that writes `ApiDeletion`, beside what ends a
 * token and a restore, which both drop them. A `DELETE` deletes nothing: it notes what to delete and
 * when, the member is told and can keep it, and `carryOutDeletions` does it once the day has come.
 *
 * SENT TWICE, it answers the same and counts once. CUT HALFWAY, nothing is half deleted: the note and
 * the thing go in one transaction, so a stop leaves both and the next pass starts again.
 */

const DAY_MS = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** How many can wait for one member. */
export const MAX_WAITING = 10_000;

/** The `DELETE` of one kind, for its route. */
export const deleteRoute = (id: RouteWith<'DELETE'>, kind: DeletableKind): RequestHandler =>
	apiDelete(id, (caller, { force }, event) => askToDelete(kind, caller, force === 'true', event));

async function askToDelete(
	kind: DeletableKind,
	caller: ApiCaller,
	force: boolean,
	event: RequestEvent
) {
	const { userId, tokenId, scopes } = caller;
	if (force && !scopes.includes(FORCE_DELETION)) {
		logScopeRefused(caller);
		throw new ApiRefusal(
			403,
			`The access token cannot skip the wait: it was created without ${FORCE_DELETION}.`,
			{
				'www-authenticate': `Bearer realm="BudgetPilot", error="insufficient_scope", scope="${FORCE_DELETION}"`
			}
		);
	}
	const { reference, find, remove, prepare } = deletable(kind);
	const asked = normalizeId(event.params.id ?? null);
	// Only for a thing that can go: what is unknown or refused writes nothing.
	const ahead = force && prepare && asked ? await find(prisma, userId, asked) : null;
	const prepared = ahead && !(await ahead.weigh()).refused ? await prepare?.(userId) : undefined;

	const { answer, noted, logIt } = await writeAsMember(
		caller,
		event,
		async (tx, countWrite) => {
			const found = asked ? await find(tx, userId, asked) : null;
			if (!found) {
				logReferenceRefused(userId, reference);
				throw new ApiRefusal(404, 'Nothing has this id.');
			}
			const { id: targetId, label } = found;
			const { affected, refused } = await found.weigh();
			if (refused) throw new ApiRefusal(409, refused);

			const now = new Date();
			const one = { userId, kind, targetId };
			const answerOn = (on: Date, deleted: boolean) => ({
				data: { id: targetId, deleted, deletesOn: isoDay(on), affected }
			});
			if (force) {
				await countWrite();
				await tx.apiDeletion.deleteMany({ where: one });
				return {
					answer: answerOn(now, true),
					noted: false,
					logIt: await remove(tx, userId, targetId, prepared)
				};
			}
			const before = await tx.apiDeletion.findUnique({
				where: { userId_kind_targetId: one },
				select: { dueAt: true }
			});
			if (before) return { answer: answerOn(before.dueAt, false), noted: false };
			// So the list, « Keep all » and the end of a token stay quick, however long nobody looks.
			if ((await tx.apiDeletion.count({ where: { userId } })) >= MAX_WAITING) {
				throw new ApiRefusal(
					409,
					`${MAX_WAITING} deletions wait already. Ask again once some have gone, or were kept.`
				);
			}
			await countWrite();
			const dueAt = new Date(
				now.getTime() + readIntegerSetting('BP_API_DELETE_DELAY_DAYS') * DAY_MS
			);
			await tx.apiDeletion.create({ data: { ...one, label, tokenId, requestedAt: now, dueAt } });
			return { answer: answerOn(dueAt, false), noted: true };
		},
		'api_delete'
	);
	if (noted) logSensitiveUpdate(userId, 'ask_deletion', caller);
	if (logIt) {
		logIt(caller);
		await flushReceiptRemovals();
	}
	return answer;
}

// ── What waits ──────────────────────────────────────────────────────────────────────────────────

/** How much waits, for each token that asked, the last to ask first. */
export async function waitingByToken(userId: string): Promise<WaitingByToken[]> {
	if (!apiTakesChanges()) return [];
	const waiting = await prisma.apiDeletion.groupBy({
		by: ['tokenId'],
		where: { userId },
		_count: true,
		_max: { requestedAt: true },
		_min: { dueAt: true }
	});
	if (waiting.length === 0) return [];
	const tokens = await prisma.personalAccessToken.findMany({
		where: { userId, id: { in: waiting.map(({ tokenId }) => tokenId) } },
		select: { id: true, name: true }
	});
	const names = new Map(tokens.map(({ id, name }) => [id, name]));
	return waiting
		.flatMap(({ tokenId, _count: count, _max, _min }) => {
			const tokenName = names.get(tokenId);
			if (tokenName === undefined || !_max.requestedAt || !_min.dueAt) return [];
			return { tokenId, tokenName, count, from: _min.dueAt, newest: _max.requestedAt };
		})
		.toSorted((a, b) => b.newest.getTime() - a.newest.getTime());
}

/** The first to go first: asking for more never pushes one down the list. */
const FIRST_TO_GO = [
	{ dueAt: 'asc' },
	{ id: 'asc' }
] satisfies Prisma.ApiDeletionOrderByWithRelationInput[];

const whereOf = (userId: string, { tokenId, kind }: DeletionFilter) => ({
	userId,
	...(tokenId && { tokenId }),
	...(kind && { kind })
});

/** The ids whose name holds the words, as the member reads it. `MAX_WAITING` bounds what is read. */
async function searched(userId: string, filter: DeletionFilter): Promise<string[] | null> {
	const words = normalizeForMatch(filter.search ?? '');
	if (words === '') return null;
	const rows = await prisma.apiDeletion.findMany({
		where: whereOf(userId, filter),
		orderBy: FIRST_TO_GO,
		select: { id: true, kind: true, label: true }
	});
	const locale = getLocale();
	return rows
		.filter(({ kind, label }) =>
			normalizeForMatch(deletionName(kind, label, locale)).includes(words)
		)
		.map(({ id }) => id);
}

/**
 * One page of what waits. What the member has deleted meanwhile is dropped here: its id never comes
 * back.
 */
export async function listWaitingDeletions(
	userId: string,
	filter: DeletionFilter = {},
	page: string | null = null
): Promise<{ deletions: WaitingDeletion[]; paging: Paging }> {
	if (!apiTakesChanges()) return { deletions: [], paging: pageOf(0, null) };
	const found = await searched(userId, filter);
	const where = whereOf(userId, filter);
	const { skip, take, ...paging } = pageOf(
		found ? found.length : await prisma.apiDeletion.count({ where }),
		page
	);
	const rows = await prisma.apiDeletion.findMany({
		where: found ? { userId, id: { in: found.slice(skip, skip + take) } } : where,
		orderBy: FIRST_TO_GO,
		...(!found && { skip, take }),
		select: {
			id: true,
			kind: true,
			targetId: true,
			label: true,
			dueAt: true,
			token: { select: { name: true } }
		}
	});
	const gone: string[] = [];
	const deletions: WaitingDeletion[] = [];
	for (const { id, kind, targetId, label, dueAt, token } of rows) {
		if (!isDeletableKind(kind)) continue;
		const target = await deletable(kind).find(prisma, userId, targetId);
		if (!target) {
			gone.push(id);
			continue;
		}
		const of = target.transaction;
		deletions.push({
			id,
			kind,
			label,
			tokenName: token.name,
			dueAt,
			...(of && {
				transaction: {
					date: of.date,
					amountCents: applyKindSign(of.amountCents, getTransactionKind(of)),
					currency: of.currency,
					exponent: of.exponent
				}
			})
		});
	}
	if (gone.length > 0) {
		await prisma.apiDeletion.deleteMany({ where: { userId, id: { in: gone } } });
		return listWaitingDeletions(userId, filter, page);
	}
	return { deletions, paging };
}

/** The kinds among what waits, for the filter. */
export async function waitingKinds(userId: string): Promise<DeletableKind[]> {
	const kinds = await prisma.apiDeletion.groupBy({ by: ['kind'], where: { userId } });
	return DELETABLE_KINDS.filter((known) => kinds.some(({ kind }) => kind === known));
}

/** How many ids one statement takes, under what each engine allows. */
const BATCH = 500;

/** Keeps one thing, or all that a filter finds. Says how many are kept. */
export async function keepDeletions(
	userId: string,
	which: { id: string } | DeletionFilter
): Promise<number> {
	const ids = 'id' in which ? [which.id] : await searched(userId, which);
	const wheres = ids
		? Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, n) => ({
				userId,
				id: { in: ids.slice(n * BATCH, (n + 1) * BATCH) }
			}))
		: [whereOf(userId, which as DeletionFilter)];
	const kept = await withConcurrentWriteRetry(() =>
		prisma.$transaction(async (tx) => {
			await lockMember(tx, userId);
			let total = 0;
			for (const where of wheres) total += (await tx.apiDeletion.deleteMany({ where })).count;
			return total;
		}, LONG_TRANSACTION_OPTIONS)
	);
	if (kept > 0) logSensitiveUpdate(userId, 'keep_deletion');
	return kept;
}

// ── When the day has come ───────────────────────────────────────────────────────────────────────

/** A member who can reach the app's pages, not held at the password or two-factor step. */
const freeToCome = () => ({ forcePasswordChange: false, ...notHeldBackWhere() });

/** From the first visit after a request, at least this long to keep what it names. */
const TIME_TO_KEEP_MS = DAY_MS;

/** Notes the visits: every request a member has opened the app since. */
async function markSeen(now: Date): Promise<void> {
	const visits = await prisma.session.groupBy({
		by: ['userId'],
		where: { user: { ...freeToCome(), apiDeletions: { some: { seenAt: null } } } },
		_max: { lastSeenAt: true }
	});
	for (const { userId, _max } of visits) {
		if (!_max.lastSeenAt) continue;
		await prisma.apiDeletion.updateMany({
			where: { userId, seenAt: null, requestedAt: { lte: _max.lastSeenAt } },
			data: { seenAt: now }
		});
	}
}

/**
 * Deletes what is due, a day at least after the member opened the app since the request: what nobody
 * came to see stays. One that has become refused, or is gone, is dropped. One failure is not the next
 * one's.
 */
export async function carryOutDeletions(now = new Date()): Promise<void> {
	// Off or read-only, no token deletes any more: what they asked for before is not done either.
	if (!apiTakesChanges()) return dropAll({});
	// What ends a token drops these. A version from before #1804 does not know them.
	// Tokens first: from the deletions, every one of the instance is read to find none.
	const revoked = await prisma.personalAccessToken.findMany({
		where: { revokedAt: { not: null }, deletions: { some: {} } },
		select: { id: true }
	});
	for (const { id } of revoked) await dropAll({ tokenId: id });
	await markSeen(now);
	let last: { dueAt: Date; id: string } | undefined;
	do {
		const due: DueRow[] = await prisma.apiDeletion.findMany({
			where: {
				dueAt: { lte: now },
				seenAt: { lte: new Date(now.getTime() - TIME_TO_KEEP_MS) },
				user: freeToCome(),
				// After the last one read, which is gone by now, or stays because it failed.
				...(last && {
					OR: [{ dueAt: { gt: last.dueAt } }, { dueAt: last.dueAt, id: { gt: last.id } }]
				})
			},
			orderBy: FIRST_TO_GO,
			take: BATCH,
			select: { id: true, userId: true, tokenId: true, kind: true, targetId: true, dueAt: true }
		});
		last = due.at(-1);
		for (const row of due) {
			// A kind this version does not know was asked for on a later one, which may be back.
			if (!isDeletableKind(row.kind)) continue;
			try {
				await carryOut(row, row.kind);
			} catch (caught) {
				logFailure(caught);
			}
			await letOthersIn();
		}
	} while (last);
	await flushReceiptRemovals();
}

type DueRow = Record<'id' | 'userId' | 'tokenId' | 'kind' | 'targetId', string> & { dueAt: Date };

/** SQLite answers without leaving the current turn, so a long pass would hold every other request. */
const letOthersIn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Drops the requests a filter finds, of any member, a few at a time. */
async function dropAll(where: Prisma.ApiDeletionWhereInput): Promise<void> {
	for (;;) {
		const rows = await prisma.apiDeletion.findMany({ where, take: BATCH, select: { id: true } });
		if (rows.length === 0) return;
		await prisma.apiDeletion.deleteMany({ where: { id: { in: rows.map(({ id }) => id) } } });
		await letOthersIn();
	}
}

async function carryOut(
	{ id, userId, tokenId, targetId }: Record<'id' | 'userId' | 'tokenId' | 'targetId', string>,
	kind: DeletableKind
): Promise<void> {
	const { find, remove, prepare } = deletable(kind);
	const prepared = await prepare?.(userId);
	const logIt = await withConcurrentWriteRetry(() =>
		prisma.$transaction(async (tx) => {
			if (!(await lockMember(tx, userId))) return null;
			// Kept, revoked or taken by another pass since it was read: the one that deletes the note goes on.
			const { count } = await tx.apiDeletion.deleteMany({ where: { id, userId } });
			if (count === 0) return null;
			const found = await find(tx, userId, targetId);
			if (!found || (await found.weigh()).refused) return null;
			return remove(tx, userId, found.id, prepared);
		}, LONG_TRANSACTION_OPTIONS)
	);
	logIt?.({ tokenId });
}

function logFailure(caught: unknown): void {
	log({
		event: E.requestFailed,
		attributes: {
			...errorFields(caught),
			[A.httpStatus]: 500,
			[A.errorId]: crypto.randomUUID()
		}
	});
}

const PERIOD_MS = 60 * 60 * 1000;
let running = false;
let timer: ReturnType<typeof setInterval> | null = null;

async function run(): Promise<void> {
	if (running) return;
	running = true;
	try {
		await carryOutDeletions();
	} catch (caught) {
		logFailure(caught);
	} finally {
		running = false;
	}
}

/** Started once from `init`: a pass now and one every hour, never holding the process open. */
export function startApiDeletions(): void {
	void run();
	timer ??= setInterval(() => void run(), PERIOD_MS);
	timer.unref();
}

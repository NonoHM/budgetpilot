import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { FORCE_DELETION } from '$lib/domain/accessTokens';
import {
	isDeletableKind,
	type DeletableKind,
	type WaitingDeletions
} from '$lib/domain/apiDeletions';
import { isApiOn } from '$lib/server/auth/accessTokenPolicy';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { lockMember } from '$lib/server/database/lockMember';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { errorFields, log } from '$lib/server/logging';
import { logReferenceRefused, logScopeRefused } from '$lib/server/logging/authz';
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
		logScopeRefused(userId);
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
	const prepared = force ? await prepare?.(userId) : undefined;

	const { answer, logIt } = await writeAsMember(
		caller,
		event,
		async (tx, countWrite) => {
			const found = asked ? await find(tx, userId, asked) : null;
			if (!found) {
				logReferenceRefused(userId, reference);
				throw new ApiRefusal(404, 'Nothing has this id.');
			}
			const { id: targetId, affected, refused } = found;
			if (refused) throw new ApiRefusal(409, refused);

			const now = new Date();
			const one = { userId, kind, targetId };
			const answerOn = (on: Date, deleted: boolean) => ({
				data: { id: targetId, deleted, deletesOn: isoDay(on), affected }
			});
			if (force) {
				await countWrite();
				await tx.apiDeletion.deleteMany({ where: one });
				return { answer: answerOn(now, true), logIt: await remove(tx, userId, targetId, prepared) };
			}
			const before = await tx.apiDeletion.findUnique({
				where: { userId_kind_targetId: one },
				select: { dueAt: true }
			});
			if (before) return { answer: answerOn(before.dueAt, false) };
			await countWrite();
			const dueAt = new Date(
				now.getTime() + readIntegerSetting('BP_API_DELETE_DELAY_DAYS') * DAY_MS
			);
			await tx.apiDeletion.create({ data: { ...one, tokenId, requestedAt: now, dueAt } });
			return { answer: answerOn(dueAt, false) };
		},
		'api_delete'
	);
	if (logIt) {
		logIt(tokenId);
		await flushReceiptRemovals();
	}
	return answer;
}

/** How many of one token's the list shows. « Keep all » covers the others. */
export const DELETIONS_SHOWN = 50;

/**
 * What waits, by the token that asked, the newest request first. What is already gone, deleted by the
 * member meanwhile, is dropped here: its id never comes back.
 */
export async function listWaitingDeletions(userId: string): Promise<WaitingDeletions[]> {
	if (!isApiOn()) return [];
	const tokens = await prisma.personalAccessToken.findMany({
		where: { userId, deletions: { some: { userId } } },
		orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
		select: {
			id: true,
			name: true,
			_count: { select: { deletions: true } },
			deletions: {
				where: { userId },
				orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
				take: DELETIONS_SHOWN,
				select: { id: true, kind: true, targetId: true, dueAt: true }
			}
		}
	});
	const listed: WaitingDeletions[] = [];
	const gone: string[] = [];
	for (const { id: tokenId, name: tokenName, _count, deletions } of tokens) {
		const shown: WaitingDeletions['deletions'] = [];
		let total = _count.deletions;
		for (const { id, kind, targetId, dueAt } of deletions) {
			if (!isDeletableKind(kind)) continue;
			const found = await deletable(kind).find(prisma, userId, targetId);
			if (found) shown.push({ id, kind, label: found.label, dueAt });
			else {
				gone.push(id);
				total--;
			}
		}
		if (total > 0) listed.push({ tokenId, tokenName, total, deletions: shown });
	}
	if (gone.length > 0) {
		await prisma.apiDeletion.deleteMany({ where: { userId, id: { in: gone } } });
	}
	return listed;
}

/** Keeps one thing, or all that a token asked to delete. Says how many are kept. */
export async function keepDeletions(
	userId: string,
	which: { id: string } | { tokenId: string }
): Promise<number> {
	return withConcurrentWriteRetry(() =>
		prisma.$transaction(async (tx) => {
			await lockMember(tx, userId);
			const { count } = await tx.apiDeletion.deleteMany({ where: { ...which, userId } });
			return count;
		})
	);
}

// ── When the day has come ───────────────────────────────────────────────────────────────────────

/**
 * Deletes what is due, for every member who has opened the app since the request: what nobody came to
 * see stays. One that has become refused, or is gone, is dropped. One failure is not the next one's.
 */
export async function carryOutDeletions(now = new Date()): Promise<void> {
	// Off, no token works any more, so what they asked for is not done behind the member's back.
	if (!isApiOn()) {
		await prisma.apiDeletion.deleteMany();
		return;
	}
	const due = await prisma.apiDeletion.findMany({
		where: { dueAt: { lte: now } },
		orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
		select: { id: true, userId: true, tokenId: true, kind: true, targetId: true, requestedAt: true }
	});
	if (due.length === 0) return;
	const visits = await prisma.session.groupBy({
		by: ['userId'],
		where: { user: { apiDeletions: { some: { dueAt: { lte: now } } } } },
		_max: { lastSeenAt: true }
	});
	const lastVisit = new Map(visits.map(({ userId, _max }) => [userId, _max.lastSeenAt]));
	for (const row of due) {
		const seen = lastVisit.get(row.userId);
		// A kind this version does not know was asked for on a later one, which may be back.
		if (!seen || seen < row.requestedAt || !isDeletableKind(row.kind)) continue;
		try {
			await carryOut(row, row.kind);
		} catch (caught) {
			logFailure(caught);
		}
	}
	await flushReceiptRemovals();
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
			return found && !found.refused ? remove(tx, userId, found.id, prepared) : null;
		}, LONG_TRANSACTION_OPTIONS)
	);
	logIt?.(tokenId);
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

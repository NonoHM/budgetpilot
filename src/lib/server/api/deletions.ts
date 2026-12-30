import type { RequestEvent, RequestHandler } from '@sveltejs/kit';
import { FORCE_DELETION } from '$lib/domain/accessTokens';
import {
	isDeletableKind,
	type DeletableKind,
	type WaitingDeletions
} from '$lib/domain/apiDeletions';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import { isApiOn } from '$lib/server/auth/accessTokenPolicy';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { notHeldBackWhere } from '$lib/server/auth/twoFactorPolicy';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { lockMember } from '$lib/server/database/lockMember';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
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
			await countWrite();
			const dueAt = new Date(
				now.getTime() + readIntegerSetting('BP_API_DELETE_DELAY_DAYS') * DAY_MS
			);
			await tx.apiDeletion.create({ data: { ...one, label, tokenId, requestedAt: now, dueAt } });
			return { answer: answerOn(dueAt, false), noted: true };
		},
		'api_delete'
	);
	if (noted) logSensitiveUpdate(userId, 'ask_deletion', tokenId);
	if (logIt) {
		logIt(tokenId);
		await flushReceiptRemovals();
	}
	return answer;
}

/** How many of one token's the list shows. « Keep all » covers the others. */
export const DELETIONS_SHOWN = 50;

/**
 * What waits, by the token that asked, the first to go first: asking for more never pushes it out of
 * the list. What the member has deleted meanwhile is dropped here: its id never comes back.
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
				orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
				take: DELETIONS_SHOWN,
				select: { id: true, kind: true, targetId: true, label: true, dueAt: true }
			}
		}
	});
	const listed: WaitingDeletions[] = [];
	const gone: string[] = [];
	for (const { id: tokenId, name: tokenName, _count, deletions } of tokens) {
		const shown: WaitingDeletions['deletions'] = [];
		let total = _count.deletions;
		for (const { id, kind, targetId, label, dueAt } of deletions) {
			if (!isDeletableKind(kind)) continue;
			const found = await deletable(kind).find(prisma, userId, targetId);
			if (found) {
				const of = found.transaction;
				shown.push({
					id,
					kind,
					label,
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
			} else {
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
	const kept = await withConcurrentWriteRetry(() =>
		prisma.$transaction(async (tx) => {
			await lockMember(tx, userId);
			const { count } = await tx.apiDeletion.deleteMany({ where: { ...which, userId } });
			return count;
		})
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
	// Off, no token works any more, so what they asked for is not done behind the member's back.
	if (!isApiOn()) {
		await prisma.apiDeletion.deleteMany();
		return;
	}
	// What ends a token drops these. A version from before #1804 does not know them.
	await prisma.apiDeletion.deleteMany({ where: { token: { revokedAt: { not: null } } } });
	await markSeen(now);
	const due = await prisma.apiDeletion.findMany({
		where: {
			dueAt: { lte: now },
			seenAt: { lte: new Date(now.getTime() - TIME_TO_KEEP_MS) },
			user: freeToCome()
		},
		orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
		select: { id: true, userId: true, tokenId: true, kind: true, targetId: true }
	});
	for (const row of due) {
		// A kind this version does not know was asked for on a later one, which may be back.
		if (!isDeletableKind(row.kind)) continue;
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
			if (!found || (await found.weigh()).refused) return null;
			return remove(tx, userId, found.id, prepared);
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

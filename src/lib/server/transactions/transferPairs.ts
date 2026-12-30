import { prisma } from '$lib/server/db';
import { pageOf, ROWS_PER_PAGE, SUMMARY_ROWS } from '$lib/domain/paging';
import {
	pairRefusal,
	proposeTransferPairs,
	type PairLeg,
	type PairRefusal,
	type TransferProposals
} from '$lib/domain/transferPair';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { loadRateLookup } from '$lib/server/money/rateLookup';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { displayAccountName } from '$lib/server/accounts/projection';
import { truncateText } from './anonymize';
import { resolveTransactionType } from './totals';
import { ADJUSTMENT, LEG_SELECT, readCandidateLegs } from './transferCandidates';

/** As in the list of Transactions. */
const LABEL_LENGTH = 64;
const ACCOUNT_NAME_SELECT = { name: true, nameKey: true, source: true, institution: true } as const;

/**
 * The only writer of `Transaction.transferPairId` apart from the restore and the three paths that
 * clear it (`replaceSplits`, the start-up account merge, the foreign key's SET NULL). #1189.
 *
 * `not-found` answers a missing id AND another member's id, identically, and writes the same
 * `authz_fail` line for both (AGENTS.md, « Security boundaries »; `logging/authz.ts`).
 */
export type LinkRefusal = 'not-found' | 'adjustment' | PairRefusal;
export type PairResult = { ok: true } | { ok: false; reason: LinkRefusal };

type Tx = Parameters<Parameters<(typeof prisma)['$transaction']>[0]>[0];

function toLeg(row: {
	id: string;
	accountId: string;
	date: Date;
	amountCents: number;
	type: string | null;
	currency: string;
	exponent: number;
	transferPairId: string | null;
	/** Absent from a proposal's rows, which are read unsplit. */
	splits?: unknown[];
}): PairLeg {
	return {
		id: row.id,
		accountId: row.accountId,
		// The ISO day, the restore's own key rule (backup/import.ts): a restored date may be a full instant.
		date: row.date.toISOString().slice(0, 10),
		amountCents: row.amountCents,
		kind: resolveTransactionType(row),
		currency: row.currency,
		exponent: row.exponent,
		transferPairId: row.transferPairId,
		splitCount: row.splits?.length ?? 0
	};
}

export function transferPairWindowDays(): number {
	return readIntegerSetting('BP_TRANSFER_PAIR_WINDOW_DAYS');
}

class Refused extends Error {
	constructor(readonly reason: LinkRefusal) {
		super(reason);
	}
}

/**
 * Links two legs, or refuses with the reason. Everything is read INSIDE the transaction, after
 * both legs are locked in sorted id order (pass 1189-note-1 N9 and N10): a split committed by
 * `replaceSplits` before the lock is seen by the re-read, one committed after waits on the lock and
 * then clears the link itself, and two confirms sharing a leg serialise instead of deadlocking.
 */
async function linkInside(tx: Tx, userId: string, aId: string, bId: string): Promise<void> {
	if (aId === bId) throw new Refused('same-transaction');
	for (const id of [aId, bId].sort()) {
		const locked = await tx.transaction.updateMany({
			where: { id, userId },
			data: { updatedAt: new Date() }
		});
		if (locked.count === 0) throw new Refused('not-found');
	}
	const rows = await tx.transaction.findMany({
		where: { userId, id: { in: [aId, bId] } },
		select: { ...LEG_SELECT, source: true, splits: { select: { id: true } } }
	});
	const a = rows.find((row) => row.id === aId);
	const b = rows.find((row) => row.id === bId);
	if (!a || !b) throw new Refused('not-found');
	if (a.source === ADJUSTMENT || b.source === ADJUSTMENT) throw new Refused('adjustment');
	const refusal = pairRefusal(toLeg(a), toLeg(b));
	if (refusal) throw new Refused(refusal);

	for (const [id, partner] of [
		[aId, bId],
		[bId, aId]
	]) {
		const written = await tx.transaction.updateMany({
			where: { id, userId, transferPairId: null, splits: { none: {} } },
			data: { transferPairId: partner }
		});
		if (written.count !== 1) throw new Refused('already-paired');
	}
}

export async function confirmTransferPair(
	userId: string,
	aId: string,
	bId: string
): Promise<PairResult> {
	return answered(userId, () => prisma.$transaction((tx) => linkInside(tx, userId, aId, bId)));
}

/** The same inside a transaction of the caller's, which must undo it when this refuses (#1802). */
export const confirmTransferPairWithin = (tx: Tx, userId: string, aId: string, bId: string) =>
	answered(userId, () => linkInside(tx, userId, aId, bId));

async function answered(userId: string, link: () => Promise<void>): Promise<PairResult> {
	const result = await refusing(link);
	if (!result.ok && result.reason === 'not-found') logReferenceRefused(userId, 'transaction');
	return result;
}

async function refusing(link: () => Promise<void>): Promise<PairResult> {
	try {
		await link();
		return { ok: true };
	} catch (error) {
		if (!(error instanceof Refused)) throw error;
		return { ok: false, reason: error.reason };
	}
}

/**
 * Clears the pair `id`-`partner` AS IT WAS READ, and only while each leg still names the other:
 * between the read and this write another request may unlink the pair and link `partner`
 * elsewhere, and an unguarded clear would then cut that newer pair on one side only (passes
 * 1189-code-1A N6, 1B N13). Returns how many legs it cleared, 0 or 2.
 */
export async function clearReadPair(
	tx: Tx,
	userId: string,
	id: string,
	partner: string
): Promise<number> {
	const cleared = await tx.transaction.updateMany({
		where: {
			userId,
			OR: [
				{ id, transferPairId: partner },
				{ id: partner, transferPairId: id }
			]
		},
		data: { transferPairId: null }
	});
	return cleared.count;
}

/**
 * The « Undo » after a link, and « Unlink »: the PAIRS the page names, in one transaction. A list
 * naming a missing or foreign id unlinks nothing rather than the pairs before it, and each pair is
 * cleared only if it is still the pair stored, so a stale Undo cannot cut a pair it never created
 * (pass 1189-code-2 F2). A pair already undone elsewhere is skipped and not counted.
 */
export async function undoTransferPairs(
	userId: string,
	pairs: readonly (readonly [string, string])[]
): Promise<{ ok: true; unlinked: number } | { ok: false; reason: 'not-found' }> {
	const ids = new Set(pairs.flat());
	try {
		const unlinked = await prisma.$transaction(async (tx) => {
			const owned = await tx.transaction.count({ where: { userId, id: { in: [...ids] } } });
			if (owned !== ids.size) throw new Refused('not-found');
			let cleared = 0;
			for (const [a, b] of pairs) {
				if (await clearReadPair(tx, userId, a, b)) cleared += 1;
			}
			return cleared;
		});
		return { ok: true, unlinked };
	} catch (error) {
		if (!(error instanceof Refused)) throw error;
		logReferenceRefused(userId, 'transaction');
		return { ok: false, reason: 'not-found' };
	}
}

/** This member's proposed pairs, and the legs whose match is not unique. */
export async function listTransferProposals(
	userId: string,
	windowDays: number = transferPairWindowDays()
): Promise<Omit<TransferProposals, 'none'>> {
	const { proposed, ambiguous } = await propose(userId, windowDays);
	return { proposed, ambiguous };
}

async function propose(userId: string, windowDays: number) {
	const rows = await readCandidateLegs(userId, windowDays);
	const legs = rows.map(toLeg);
	const { proposed, ambiguous } = proposeTransferPairs(
		legs,
		windowDays,
		await loadRateLookup(userId, legs)
	);
	return { rows, proposed, ambiguous };
}

export interface ProposedPairView {
	outId: string;
	inId: string;
	fromAccount: string;
	toAccount: string;
	outDate: string;
	inDate: string;
	/** The outgoing magnitude, in the outgoing leg's own currency. */
	amountCents: number;
	currency: string;
	exponent: number;
	/** The incoming magnitude in its own currency: equal to the outgoing one unless the two legs
	 *  are in two currencies (#1455), when the page shows both and the rate they imply. */
	inAmountCents: number;
	inCurrency: string;
	inExponent: number;
	/** What the bank wrote on each side, to tell a transfer from two unrelated payments (#1913). */
	outLabel: string;
	inLabel: string;
}

/**
 * One page of the proposed pairs, newest first, each from its outgoing leg to its incoming one, and
 * how many legs were left out because a match is not unique (the server knows why, so the page says
 * it rather than leaving the reader to wonder, AGENTS.md « Writing a sentence »).
 *
 * Every pair is worked out each time, since a pair depends on its neighbours and no `LIMIT` can say
 * which are proposed; only the page's rows are named and sent (14 000 pairs made 21 MB, #1900).
 */
export async function loadTransferProposalView(
	userId: string,
	{
		page = null,
		perPage = ROWS_PER_PAGE,
		windowDays = transferPairWindowDays()
	}: { page?: string | null; perPage?: number; windowDays?: number } = {}
): Promise<{ pairs: ProposedPairView[]; total: number; ambiguousCount: number }> {
	const { rows, proposed, ambiguous } = await propose(userId, windowDays);
	const byId = new Map(rows.map((row) => [row.id, row]));
	const { skip, take } = pageOf(proposed.length, page, perPage, Infinity);
	const shown = proposed
		.map(([a, b]) => {
			const first = byId.get(a)!;
			const second = byId.get(b)!;
			return resolveTransactionType(first) === 'expense'
				? { out: first, into: second }
				: { out: second, into: first };
		})
		// The pairs come sorted by id, which settles the ones of one day.
		.sort((a, b) => b.out.date.getTime() - a.out.date.getTime())
		.slice(skip, skip + take);
	const [accounts, labels] = shown.length
		? await Promise.all([
				prisma.account.findMany({
					where: { userId },
					select: { id: true, ...ACCOUNT_NAME_SELECT }
				}),
				prisma.transaction.findMany({
					where: { userId, id: { in: shown.flatMap(({ out, into }) => [out.id, into.id]) } },
					select: { id: true, label: true }
				})
			])
		: [[], []];
	// An account deleted since the legs were read took them with it: its pair is gone on the next visit.
	const accountName = new Map(accounts.map((row) => [row.id, displayAccountName(row)]));
	const labelOf = new Map(labels.map(({ id, label }) => [id, truncateText(label, LABEL_LENGTH)]));
	const pairs = shown.map(({ out, into }) => ({
		outId: out.id,
		inId: into.id,
		fromAccount: accountName.get(out.accountId) ?? '',
		toAccount: accountName.get(into.accountId) ?? '',
		outDate: out.date.toISOString().slice(0, 10),
		inDate: into.date.toISOString().slice(0, 10),
		amountCents: Math.abs(out.amountCents),
		currency: out.currency,
		exponent: out.exponent,
		inAmountCents: Math.abs(into.amountCents),
		inCurrency: into.currency,
		inExponent: into.exponent,
		outLabel: labelOf.get(out.id) ?? '',
		inLabel: labelOf.get(into.id) ?? ''
	}));
	return { pairs, total: proposed.length, ambiguousCount: ambiguous.length };
}

/** Above this many transactions the proposals take longer than the page should (#1917). */
const PROPOSALS_WITH_PAGE_UP_TO = 100_000;

/**
 * The proposals for the page's own answer, or null for a very long history: matching 1,000,000 rows
 * takes 1 to 2 s, so the page asks `/transactions/transfer-pairs` once it is on screen. Below that,
 * they come with the page: no jump in the list, and no script needed.
 */
export async function loadProposalsWithPage(
	userId: string,
	upTo: number = PROPOSALS_WITH_PAGE_UP_TO
): Promise<Awaited<ReturnType<typeof loadTransferProposalView>> | null> {
	const counted = await prisma.transaction.count({
		where: { userId },
		// Without an order, Prisma sorts by id, and SQLite then walks every member's rows.
		orderBy: { date: 'desc' },
		take: upTo + 1
	});
	return counted > upTo ? null : loadTransferProposalView(userId, { perPage: SUMMARY_ROWS });
}

/**
 * For each of these rows that is a linked leg, the account its partner sits in, keyed by the row's
 * own id. One query, through the partner's side of the link: a pair is stored on both legs (see
 * `confirmTransferPair`). A partner outside the current period still answers. #1226.
 */
export async function loadLinkedAccountNames(
	userId: string,
	transactionIds: readonly string[]
): Promise<Map<string, string>> {
	if (transactionIds.length === 0) return new Map();
	const partners = await prisma.transaction.findMany({
		where: { userId, transferPairId: { in: [...transactionIds] } },
		select: { transferPairId: true, account: { select: ACCOUNT_NAME_SELECT } }
	});
	return new Map(
		partners.map((partner) => [partner.transferPairId!, displayAccountName(partner.account)])
	);
}

/** The other leg of a paired transaction, as the detail panel names it. */
export async function loadTransferPartner(
	userId: string,
	transferPairId: string | null
): Promise<{
	id: string;
	accountName: string;
	date: string;
	amountCents: number;
	currency: string;
	exponent: number;
} | null> {
	if (!transferPairId) return null;
	const partner = await prisma.transaction.findFirst({
		where: { id: transferPairId, userId },
		select: {
			id: true,
			date: true,
			amountCents: true,
			currency: true,
			exponent: true,
			type: true,
			account: { select: ACCOUNT_NAME_SELECT }
		}
	});
	if (!partner) return null;
	const kind = resolveTransactionType(partner);
	return {
		id: partner.id,
		accountName: displayAccountName(partner.account),
		date: partner.date.toISOString().slice(0, 10),
		amountCents:
			kind === 'expense' ? -Math.abs(partner.amountCents) : Math.abs(partner.amountCents),
		// The pair the amount is in (#1451): the panel formats it in its own currency.
		currency: partner.currency,
		exponent: partner.exponent
	};
}

/**
 * « Link » and « Link all »: the pairs the member saw, and no other. Each is a claim, checked under
 * the session in its own transaction, so sending the list twice links nothing twice. A pair refused
 * because the data moved since the page was drawn is left as it is: `linked` holds the others, and
 * `refusal` says why when there is none.
 */
export async function confirmTransferPairs(
	userId: string,
	pairs: readonly (readonly [string, string])[]
): Promise<{ linked: [string, string][]; refusal: LinkRefusal | null }> {
	const linked: [string, string][] = [];
	let refusal: LinkRefusal | null = null;
	let unknown = false;
	for (const [aId, bId] of pairs) {
		const result = await refusing(() =>
			prisma.$transaction((tx) => linkInside(tx, userId, aId, bId))
		);
		if (result.ok) linked.push([aId, bId]);
		else refusal = result.reason;
		unknown ||= !result.ok && result.reason === 'not-found';
	}
	// One line for the list, never one for each id in it (docs/logging.md).
	if (unknown) logReferenceRefused(userId, 'transaction');
	return { linked, refusal: linked.length ? null : refusal };
}

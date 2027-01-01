import { COUNTED_ROWS, pageOf, type Paging } from '$lib/domain/paging';
import { createSessionToken, hashSessionToken, normalizeEmail } from '$lib/server/auth';
import { creationOrder, searchedText } from '$lib/server/database/longList';
import type { Prisma, TransactionClient } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';

// Read on every call, not cached, to stay configurable without a stateful redeploy. Refused rather
// than replaced by the default (#754); `assertInvitationLifetimeConfigured` refuses it at boot.
function getInvitationTtlHours(): number {
	return readIntegerSetting('INVITATION_TTL_HOURS');
}

export interface CreatedInvitation {
	id: string;
	token: string;
	email: string | null;
	expiresAt: Date;
}

export async function createInvitation(
	createdByUserId: string,
	email: string | null,
	client: Pick<TransactionClient, 'invitation'> = prisma
): Promise<CreatedInvitation> {
	const token = createSessionToken();
	const expiresAt = new Date(Date.now() + getInvitationTtlHours() * 60 * 60 * 1000);
	const normalizedEmail = email ? normalizeEmail(email) : null;

	const invitation = await client.invitation.create({
		data: {
			tokenHash: hashSessionToken(token),
			email: normalizedEmail,
			createdByUserId,
			expiresAt
		},
		select: { id: true }
	});

	return { id: invitation.id, token, email: normalizedEmail, expiresAt };
}

export interface PendingInvitation {
	id: string;
	email: string | null;
	expiresAt: Date;
	/** Its link no longer opens an account. */
	expired: boolean;
}

export interface InvitationFilter {
	/** Part of an email. */
	search: string;
	state?: 'valid' | 'expired';
}

/** The filter in the address of the page. */
export function readInvitationFilter(params: URLSearchParams): InvitationFilter {
	const state = params.get('state');
	return {
		search: searchedText(params.get('q')),
		state: state === 'valid' || state === 'expired' ? state : undefined
	};
}

/** One page of the invitations neither used nor revoked, the newest first. */
export async function listPendingInvitations(
	{ search, state }: InvitationFilter,
	page: string | null
): Promise<{ invitations: PendingInvitation[]; paging: Paging }> {
	const now = new Date();
	const where: Prisma.InvitationWhereInput = {
		usedAt: null,
		revokedAt: null,
		...(search ? { email: { contains: search } } : {}),
		...(state ? { expiresAt: state === 'valid' ? { gt: now } : { lte: now } } : {})
	};
	const { skip, take, ...paging } = pageOf(
		await prisma.invitation.count({ where, take: COUNTED_ROWS + 1 }),
		page
	);
	if (paging.total === 0) return { invitations: [], paging };

	const rows = await prisma.invitation.findMany({
		where,
		orderBy: creationOrder(paging.more, 'desc'),
		skip,
		take,
		select: { id: true, email: true, expiresAt: true }
	});
	return {
		invitations: rows.map((row) => ({ ...row, expired: row.expiresAt <= now })),
		paging
	};
}

// Soft-revoke only: keeps the history (like Session.revokedAt), no physical deletion.
// Never revokes an already-consumed invitation (usedAt not null): the usedAt: null
// filter makes this operation a safe no-op on an already-used invitation.
export async function revokeInvitation(
	id: string,
	client: Pick<TransactionClient, 'invitation'> = prisma
): Promise<boolean> {
	const result = await client.invitation.updateMany({
		where: { id, revokedAt: null, usedAt: null },
		data: { revokedAt: new Date() }
	});
	return result.count === 1;
}

export interface ValidInvitation {
	id: string;
	email: string | null;
}

// Read-only, for /register gating (load + early guard in the action). The real,
// definitively atomic consumption happens via a conditional updateMany in the account
// creation transaction (see register/+page.server.ts): this lookup alone does NOT
// guarantee single-use under concurrency.
export async function findValidInvitationByToken(token: string): Promise<ValidInvitation | null> {
	if (!token) return null;

	const tokenHash = hashSessionToken(token);
	const invitation = await prisma.invitation.findUnique({
		where: { tokenHash },
		select: { id: true, email: true, usedAt: true, revokedAt: true, expiresAt: true }
	});
	if (!invitation) return null;
	if (invitation.usedAt || invitation.revokedAt) return null;
	if (invitation.expiresAt <= new Date()) return null;

	return { id: invitation.id, email: invitation.email };
}

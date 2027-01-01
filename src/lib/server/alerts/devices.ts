import { createHash } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { readDevice, type SessionDevice } from '$lib/domain/sessionDevice';
import type { TransactionClient } from '$lib/server/auth';
import { areSecureCookiesEnabled } from '$lib/server/cookieTransport';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import { parseSubscription, type BrowserTarget } from './webPush';

/**
 * The browsers a member's alerts are shown in (#1734). A row lives as long as the sign-in it was
 * made under is not ENDED: signing out, « log out other sessions » and a password change all revoke
 * the session, and a revoked session's browser is left out by every read here, so whoever took over
 * a session does not keep the notifications. A session that only expired still has them: they are
 * for the member who has not opened the app lately.
 */

/** Names this browser's own row. It grants nothing: every read also names the member. */
export const ALERT_DEVICE_COOKIE = 'bp-alert-device';
export const MAX_ALERT_DEVICES = 10;

export const reachableDevices = (userId: string) => ({
	userId,
	session: { revokedAt: null }
});

export interface AlertDeviceItem extends SessionDevice {
	id: string;
	createdAt: Date;
	isCurrent: boolean;
	/** The last message did not go through. */
	failing: boolean;
}

/**
 * This browser first, then the latest one turned on. One this server cannot write to any more is
 * left out, so that its own screen offers to turn it on again.
 */
export async function listAlertDevices(
	userId: string,
	currentId: string | undefined
): Promise<AlertDeviceItem[]> {
	const rows = await prisma.alertDevice.findMany({
		where: reachableDevices(userId),
		select: {
			id: true,
			createdAt: true,
			browser: true,
			os: true,
			failures: true,
			subscriptionEncrypted: true
		},
		orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
	});
	return rows
		.filter(({ subscriptionEncrypted }) => readStored(subscriptionEncrypted) instanceof Object)
		.map(({ id, createdAt, failures, browser, os }) => ({
			id,
			createdAt,
			...readDevice({ browser, os }),
			isCurrent: id === currentId,
			failing: failures > 0
		}))
		.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
}

/** How many members read their alerts in a browser, for the administrator about to close it. */
export async function countDeviceMembers(): Promise<number> {
	const members = await prisma.alertDevice.findMany({
		where: { session: { revokedAt: null } },
		select: { userId: true },
		distinct: ['userId']
	});
	return members.length;
}

/**
 * Where to write to each browser, those of a push service not allowed now left out. « lost » is a
 * row the server's encryption key does not open: a failure like another, since the key may come back.
 */
export async function readDeviceTargets(
	userId: string
): Promise<Array<{ id: string; target: BrowserTarget | 'lost' }>> {
	const rows = await prisma.alertDevice.findMany({
		where: reachableDevices(userId),
		select: { id: true, subscriptionEncrypted: true }
	});
	return rows.flatMap(({ id, subscriptionEncrypted }) => {
		const target = readStored(subscriptionEncrypted);
		return target ? [{ id, target }] : [];
	});
}

function readStored(subscriptionEncrypted: string): BrowserTarget | 'lost' | null {
	let stored: string;
	try {
		stored = decryptSecret(subscriptionEncrypted);
	} catch {
		return 'lost';
	}
	const read = parseSubscription(stored);
	return 'target' in read ? read.target : null;
}

/**
 * Writes this browser's row, in place of the ones it had, under this account or another. One sign-in
 * is one browser, so a copy of its cookie cannot add a second one unseen.
 */
export async function replaceDevice(
	tx: TransactionClient,
	{ userId, sessionId }: { userId: string; sessionId: string },
	{ endpoint, p256dh, auth }: BrowserTarget,
	device: SessionDevice | null,
	previousId: string | undefined,
	now: Date
): Promise<string> {
	const endpointHash = createHash('sha256').update(endpoint).digest('hex');
	await tx.alertDevice.deleteMany({
		where: { OR: [{ endpointHash }, { userId, OR: [{ sessionId }, { id: previousId ?? '' }] }] }
	});
	const { id } = await tx.alertDevice.create({
		data: {
			userId,
			sessionId,
			endpointHash,
			subscriptionEncrypted: encryptSecret(JSON.stringify({ endpoint, keys: { p256dh, auth } })),
			browser: device?.browser ?? null,
			os: device?.os ?? null,
			failures: 0,
			createdAt: now
		},
		select: { id: true }
	});
	return id;
}

/** Rows no read returns any more. */
export async function pruneAlertDevices(): Promise<void> {
	await prisma.alertDevice.deleteMany({ where: { session: { revokedAt: { not: null } } } });
}

/**
 * At sign-in, inside the new session's transaction: the browser's row follows the member to the new
 * session, and another member's is dropped, since from now on this browser is not theirs. Says
 * whether there was one to follow.
 */
export async function moveDeviceToSession(
	tx: TransactionClient,
	deviceId: string | undefined,
	userId: string,
	sessionId: string
): Promise<boolean> {
	if (!deviceId) return false;
	await tx.alertDevice.deleteMany({ where: { id: deviceId, userId: { not: userId } } });
	const { count } = await tx.alertDevice.updateMany({
		where: { id: deviceId, userId },
		data: { sessionId }
	});
	return count > 0;
}

/**
 * When a confirmed change gives the session a new token (#249), what a copy of the old one left
 * behind goes too: only the browser that made the change, named by its own cookie, stays.
 */
export async function dropCopiedDevices(
	tx: TransactionClient,
	sessionId: string,
	deviceId: string | undefined
): Promise<void> {
	await tx.alertDevice.deleteMany({ where: { sessionId, id: { not: deviceId ?? '' } } });
}

/** The longest browsers keep one. */
const DEVICE_COOKIE_S = 400 * 24 * 3600;

export function setDeviceCookie(cookies: Cookies, id: string): void {
	cookies.set(ALERT_DEVICE_COOKIE, id, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: areSecureCookiesEnabled(),
		maxAge: DEVICE_COOKIE_S
	});
}

/** At sign-out, also of a session that had already expired: whoever is next here is not the member. */
export async function forgetDevice(cookies: Cookies): Promise<void> {
	const id = cookies.get(ALERT_DEVICE_COOKIE);
	if (!id) return;
	await prisma.alertDevice.deleteMany({ where: { id } });
	clearDeviceCookie(cookies);
}

export function clearDeviceCookie(cookies: Cookies): void {
	cookies.delete(ALERT_DEVICE_COOKIE, { path: '/', secure: areSecureCookiesEnabled() });
}

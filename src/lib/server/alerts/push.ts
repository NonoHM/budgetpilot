import { randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';
import type { Alert } from '$lib/domain/alerts';
import { pushBody } from '$lib/domain/alertText';
import * as m from '$lib/paraglide/messages';
import { isLocale, baseLocale, type Locale } from '$lib/paraglide/runtime';
import type { TransactionClient } from '$lib/server/auth';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { isUniqueConstraintViolation, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import type { AlertPushOutcome } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { configuredOrigin } from '$lib/server/origin';
import {
	MAX_ALERT_DEVICES,
	listAlertDevices,
	pruneAlertDevices,
	reachableDevices,
	readDeviceTargets,
	replaceDevice,
	type AlertDeviceItem
} from './devices';
import { currentAlerts, READ_KEPT_DAYS, readKeys } from './inbox';
import { sendPush, type SendOptions } from './pushSend';
import {
	alertPushOrigins,
	parsePushAddress,
	proposePushAddress,
	pushServices,
	type PushAddressRefusal,
	type PushService
} from './pushTarget';
import { readAlertSettings } from './settings';
import {
	browserAlertsOn,
	parseSubscription,
	vapidPublicKey,
	type SubscriptionRefusal
} from './webPush';

/**
 * Alerts sent outside the app: to the one address a member gave (#1458), to the browsers they turned
 * on (#1734), or both. Off until they do either. One message goes to all of them at once, and counts
 * as sent as soon as one takes it, so nothing is repeated on the others.
 *
 * - An alert is recorded in `AlertSent` BEFORE its message leaves, in a transaction that first takes
 *   the member's `AlertPush` row as it was read. So two servers on one database, a restore and a
 *   change of address each wait for the other, and one alert key leaves at most once. A message
 *   that fails gives its alerts back to the next run: only one that arrived although the service did
 *   not say so (no answer, or an Apprise key of which one service of several failed) is sent again.
 * - A stop between the record and the message loses that message. The alert is still in the app.
 * - What already existed when this was turned on, when an alert was switched on or after a restore
 *   is recorded without being sent.
 */

const TITLE = 'BudgetPilot';
const DAY_MS = 86_400_000;
/**
 * A dead address is not called for ever: after this many failures in a row, three days of hourly
 * runs on one server, only a test that goes through starts it again.
 */
export const PUSH_MAX_FAILURES = 72;

type RunOptions = SendOptions & { now?: Date };

export type PushStatus = ({ on: false } & PushOffer) | ({ on: true } & PushChoice & PushOffer);
interface PushOffer {
	proposed: string | null;
	/** What a new address may be. Empty only while the one in use has been closed. */
	services: PushService[];
}
interface PushChoice {
	/** Null when the stored address can no longer be used: its server is not allowed, or the key changed. */
	service: PushService | null;
	host: string | null;
	/** `closed` while the operator does not accept this service: nothing leaves, nothing fails. */
	state: 'working' | 'failing' | 'stopped' | 'closed';
}

export interface BrowserStatus {
	/** What a browser needs to subscribe. */
	key: string;
	devices: AlertDeviceItem[];
}

/** Every way out, for the settings screen; null for one the operator turned off. */
export async function readSending(
	userId: string,
	deviceId: string | undefined,
	/** See `proposePushAddress`. */
	session: string
): Promise<{
	browser: BrowserStatus | null;
	push: PushStatus | null;
	/** Null while nothing is sent anywhere. */
	details: boolean | null;
}> {
	const browser = browserAlertsOn(env)
		? { key: vapidPublicKey(), devices: await listAlertDevices(userId, deviceId) }
		: null;
	const push = await readPushStatus(userId, session);
	if (!push?.on && !browser?.devices.length) return { browser, push, details: null };
	const row = await prisma.alertPush.findUnique({ where: { userId }, select: { details: true } });
	return { browser, push, details: row?.details ?? false };
}

/** What the settings screen shows of the address, null where the operator turned this off. */
export async function readPushStatus(userId: string, session: string): Promise<PushStatus | null> {
	if (alertPushOrigins(env).length === 0) return null;
	const services = pushServices(env);
	const row = await prisma.alertPush.findUnique({
		where: { userId },
		select: { addressEncrypted: true, topicSeed: true, failures: true }
	});
	const proposed = proposePushAddress(userId, row?.topicSeed ?? null, session, env);
	// With an address stored the card stays, whatever is closed: it says why nothing comes, and erases.
	if (!row?.addressEncrypted) return services.length > 0 ? { on: false, proposed, services } : null;
	const read = readStoredAddress(row.addressEncrypted);
	const closed = 'refused' in read && read.refused === 'channel';
	const target = 'target' in read ? read.target : closed ? read : null;
	return {
		on: true,
		proposed,
		services,
		service: target?.service ?? null,
		host: target && new URL(target.origin).host,
		state: closed
			? 'closed'
			: row.failures >= PUSH_MAX_FAILURES
				? 'stopped'
				: row.failures > 0 || !target
					? 'failing'
					: 'working'
	};
}

/** Read through the list again each time, so an origin the operator removed is not called. */
function readStoredAddress(addressEncrypted: string): ReturnType<typeof parsePushAddress> {
	try {
		return parsePushAddress(decryptSecret(addressEncrypted), env);
	} catch {
		return { refused: 'address' };
	}
}

/** How many members each service sends to, for the administrator about to close one. */
export async function countPushMembers(): Promise<Record<PushService, number>> {
	const counted = { ntfy: 0, gotify: 0, apprise: 0 };
	const rows = await prisma.alertPush.findMany({
		where: { addressEncrypted: { not: null }, failures: { lt: PUSH_MAX_FAILURES } },
		select: { addressEncrypted: true }
	});
	for (const { addressEncrypted } of rows) {
		const read = readStoredAddress(addressEncrypted!);
		if ('target' in read) counted[read.target.service]++;
	}
	return counted;
}

export type PushRefusal = PushAddressRefusal | { refused: Exclude<AlertPushOutcome, 'sent'> };

const testMessage = (locale: Locale) => ({
	title: TITLE,
	body: m.alert_push_test_body({}, { locale }),
	url: null
});

/**
 * A member's request and the hourly run can write the same rows at once, and MariaDB then aborts one
 * of the two transactions whole. It is run again: nothing of it was kept.
 */
const retried = <T>(run: (tx: TransactionClient) => Promise<T>): Promise<T> =>
	withConcurrentWriteRetry(() => prisma.$transaction(run));

/**
 * Runs the write of a new way out in one transaction. The route passes the one that also judges the
 * session again: the test has just waited on another server, and the session may have ended meanwhile.
 */
type Commit = <T>(change: (tx: TransactionClient) => Promise<T>) => Promise<T>;

/** `commit` runs again on an engine abort; two first ways out at once can also collide on the row. */
const committed = <T>(commit: Commit, change: (tx: TransactionClient) => Promise<T>): Promise<T> =>
	withConcurrentWriteRetry(() => commit(change), isUniqueConstraintViolation);

const newSeed = () => randomBytes(16).toString('hex');

/** Sends a test to an address and keeps it only if the test went through. */
export async function turnPushOn(
	userId: string,
	typed: string,
	locale: Locale,
	origin: RequestOrigin | null,
	commit: Commit,
	{ fetchImpl, now = new Date() }: RunOptions = {}
): Promise<PushRefusal | null> {
	const read = parsePushAddress(typed, env);
	if ('refused' in read) return read;
	const outcome = await sendPush(read.target, testMessage(locale), { fetchImpl });
	if (outcome !== 'sent') return { refused: outcome };
	const data = {
		addressEncrypted: encryptSecret(typed.trim()),
		topicSeed: newSeed(),
		// Asked again for each address: who can read the messages there is another question.
		details: false,
		locale,
		failures: 0
	};
	const first = await committed(commit, async (tx) => {
		const alone = (await tx.alertDevice.count({ where: reachableDevices(userId) })) === 0;
		await tx.alertPush.upsert({
			where: { userId },
			update: { ...data, ...(alone && { primed: false }) },
			create: { userId, ...data, primed: false }
		});
		if (alone) await tx.alertSent.deleteMany({ where: { userId } });
		await recordSecurityEvent(tx, userId, 'alert_push_enabled', origin);
		return alone;
	});
	if (first) await skipCurrentAlerts(userId, now);
	return null;
}

export type DeviceRefusal = PushRefusal | SubscriptionRefusal | { refused: 'too_many' };

/**
 * Shows a test in this browser and keeps it only if its push service took the test. Returns the
 * row's id, for the cookie that names this browser.
 */
export async function turnDeviceOn(
	user: { id: string; sessionId: string },
	typed: string,
	previousId: string | undefined,
	locale: Locale,
	origin: RequestOrigin | null,
	commit: Commit,
	{ fetchImpl, now = new Date() }: RunOptions = {}
): Promise<{ id: string } | DeviceRefusal> {
	const userId = user.id;
	const read = parseSubscription(typed);
	if ('refused' in read) return read;
	const others = await prisma.alertDevice.count({
		where: { ...reachableDevices(userId), id: { not: previousId ?? '' } }
	});
	if (others >= MAX_ALERT_DEVICES) return { refused: 'too_many' };
	const outcome = await sendPush(read.target, testMessage(locale), { fetchImpl });
	if (outcome !== 'sent') return { refused: outcome };
	const { id, first } = await committed(commit, async (tx) => {
		const id = await replaceDevice(
			tx,
			{ userId, sessionId: user.sessionId },
			read.target,
			origin,
			previousId,
			now
		);
		// Counted with the row just written, so what is left is what was on before.
		const devices = await tx.alertDevice.count({
			where: { ...reachableDevices(userId), id: { not: id } }
		});
		const row = await tx.alertPush.findUnique({
			where: { userId },
			select: { addressEncrypted: true }
		});
		const first = devices === 0 && !row?.addressEncrypted;
		const fresh = { details: false, primed: false, failures: 0, locale };
		await tx.alertPush.upsert({
			where: { userId },
			update: first ? fresh : { locale },
			create: { userId, topicSeed: newSeed(), ...fresh }
		});
		if (first) await tx.alertSent.deleteMany({ where: { userId } });
		await recordSecurityEvent(tx, userId, 'alert_push_enabled', origin);
		return { id, first };
	});
	if (first) await skipCurrentAlerts(userId, now);
	return { id };
}

/** False when the member has no such browser. */
export async function turnDeviceOff(userId: string, id: string): Promise<boolean> {
	const { count } = await prisma.alertDevice.deleteMany({ where: { id, userId } });
	return count > 0;
}

const sentRows = (userId: string, alerts: readonly Alert[], sentAt: Date) =>
	alerts.map(({ key: alertKey }) => ({ userId, alertKey, sentAt }));

/** A test to the address in use. One that goes through starts a stopped sending again. */
export async function testPush(
	userId: string,
	locale: Locale,
	{ fetchImpl }: SendOptions = {}
): Promise<PushRefusal | null> {
	const row = await prisma.alertPush.findUnique({
		where: { userId },
		select: { addressEncrypted: true }
	});
	if (!row?.addressEncrypted) return { refused: 'address' };
	const read = readStoredAddress(row.addressEncrypted);
	if ('refused' in read) return read.refused === 'channel' ? read : { refused: 'address' };
	const outcome = await sendPush(read.target, testMessage(locale), { fetchImpl });
	if (outcome !== 'sent') return { refused: outcome };
	await prisma.alertPush.updateMany({
		where: { userId, addressEncrypted: row.addressEncrypted },
		data: { failures: 0, locale }
	});
	return null;
}

export async function setPushDetails(
	userId: string,
	details: boolean,
	locale: Locale
): Promise<void> {
	await prisma.alertPush.updateMany({ where: { userId }, data: { details, locale } });
}

/** Forgets the address as well: it is a credential, and nothing uses it any more. */
export async function turnPushOff(userId: string): Promise<void> {
	await retried(async (tx) => {
		await tx.alertPush.updateMany({
			where: { userId },
			data: { addressEncrypted: null, topicSeed: newSeed() }
		});
		// What was sent stays recorded for the member's browsers.
		if ((await tx.alertDevice.count({ where: reachableDevices(userId) })) === 0)
			await tx.alertSent.deleteMany({ where: { userId } });
	});
}

/** Records what is current as sent, without sending it. */
async function skipCurrentAlerts(userId: string, now: Date): Promise<void> {
	const row = await readRow(userId);
	if (row) await claim(row, await alertsOf(userId, now), now);
}

const alertsOf = async (userId: string, now: Date) =>
	currentAlerts(userId, await readAlertSettings(userId), now);

/**
 * Runs `save`, a change of alert settings, and records as sent what it brought up: an alert just
 * switched on, or an amount just lowered, is on the screen in front of the member. What was already
 * waiting to be sent still is.
 */
export async function skipAlertsRaisedBy<T>(
	userId: string,
	save: () => Promise<T>,
	now = new Date()
): Promise<T> {
	if (!(await readRow(userId))) return save();
	const before = new Set((await alertsOf(userId, now)).map(({ key }) => key));
	const saved = await save();
	const current = await alertsOf(userId, now);
	const raised = current.filter(({ key }) => !before.has(key));
	// A run that ends at the same moment changes the row, so it is read again.
	for (let tries = 0; raised.length > 0 && tries < 3; tries++) {
		const row = await readRow(userId);
		if (!row || (await claim(row, row.primed ? raised : current, now, current))) break;
	}
	return saved;
}

const ROW = {
	userId: true,
	addressEncrypted: true,
	details: true,
	locale: true,
	primed: true,
	failures: true,
	updatedAt: true
} as const;
/** Null while nothing is sent anywhere. */
async function readRow(userId: string) {
	const row = await prisma.alertPush.findUnique({ where: { userId }, select: ROW });
	if (row?.addressEncrypted) return row;
	const devices = await prisma.alertDevice.count({ where: reachableDevices(userId) });
	return devices > 0 ? row : null;
}
type PushRow = NonNullable<Awaited<ReturnType<typeof readRow>>>;

/**
 * Records `alerts` as sent and returns those that were not yet. Null when the row is no longer the
 * one read: the member or a restore changed something since, and the next run starts from that.
 */
async function claim(
	row: PushRow,
	alerts: readonly Alert[],
	now: Date,
	current: readonly Alert[] = alerts
): Promise<Alert[] | null> {
	const { userId, updatedAt } = row;
	return retried(async (tx) => {
		// The write takes the row's lock, so what is read next is what the last holder left.
		const held = await tx.alertPush.updateMany({
			where: { userId, updatedAt },
			data: { primed: true }
		});
		if (held.count === 0) return null;
		const sent = await tx.alertSent.findMany({
			where: { userId, alertKey: { in: alerts.map(({ key }) => key) } },
			select: { alertKey: true }
		});
		const known = new Set(sent.map(({ alertKey }) => alertKey));
		const fresh = alerts.filter(({ key }) => !known.has(key));
		await tx.alertSent.createMany({ data: sentRows(userId, fresh, now) });
		// As long as a seen mark is kept, and for the same reason (`markAlertsSeen`).
		await tx.alertSent.deleteMany({
			where: {
				userId,
				sentAt: { lt: new Date(now.getTime() - READ_KEPT_DAYS * DAY_MS) },
				alertKey: { notIn: current.map(({ key }) => key) }
			}
		});
		return fresh;
	});
}

type WayOut = { deviceId: string | null; target: Parameters<typeof sendPush>[0] | 'lost' | null };

const isStopped = ({ addressEncrypted, failures }: PushRow) =>
	addressEncrypted !== null && failures >= PUSH_MAX_FAILURES;

/** Where a message can go now. One the operator turned off is left as it is, for when it is back. */
async function waysOut(row: PushRow): Promise<WayOut[]> {
	const { userId, addressEncrypted } = row;
	const devices = browserAlertsOn(env) ? await readDeviceTargets(userId) : [];
	const ways: WayOut[] = devices.map(({ id, target }) => ({ deviceId: id, target }));
	if (addressEncrypted && !isStopped(row) && alertPushOrigins(env).length > 0) {
		const read = readStoredAddress(addressEncrypted);
		if ('target' in read) ways.push({ deviceId: null, target: read.target });
		else if (read.refused !== 'channel') ways.push({ deviceId: null, target: null });
	}
	return ways;
}

/** One member's new alerts, in one message. What they have seen in the app is not repeated. */
async function pushNewAlerts(row: PushRow, now: Date, send: SendOptions): Promise<void> {
	const { userId, addressEncrypted, details } = row;
	const ways = await waysOut(row);
	// An address that stopped still owes what it could not deliver; its test sends it.
	if (ways.length === 0 && isStopped(row)) return;
	const current = await alertsOf(userId, now);
	// All of it closed by the operator: what comes up meanwhile is old by the time it opens again.
	if (ways.length === 0) return void (await claim(row, current, now));
	const seen = await readKeys(userId, current);
	const claimed = await claim(row, current, now);
	const fresh = claimed?.filter(({ key }) => !seen.has(key)) ?? [];
	if (!row.primed || fresh.length === 0) return;

	const locale = isLocale(row.locale) ? row.locale : baseLocale;
	const app = configuredOrigin(env);
	const message = {
		title: TITLE,
		body: pushBody(fresh, details, locale),
		url: details && app ? `${app}/alerts` : null
	};
	const outcomes = await Promise.all(
		ways.map(async ({ deviceId, target }) => ({
			deviceId,
			outcome: target && target !== 'lost' ? await sendPush(target, message, send) : null
		}))
	);
	const devices = (which: (outcome: AlertPushOutcome | null) => boolean) =>
		outcomes.flatMap(({ deviceId, outcome }) => (deviceId && which(outcome) ? [deviceId] : []));
	const [took, gone, failed] = [
		devices((outcome) => outcome === 'sent'),
		devices((outcome) => outcome === 'gone'),
		devices((outcome) => outcome !== 'sent' && outcome !== 'gone')
	];
	const address = outcomes.find(({ deviceId }) => deviceId === null);
	await retried(async (tx) => {
		if (!outcomes.some(({ outcome }) => outcome === 'sent'))
			await tx.alertSent.deleteMany({
				// Only what this run recorded: a new address given meanwhile starts from its own records.
				where: { userId, sentAt: now, alertKey: { in: fresh.map(({ key }) => key) } }
			});
		if (took.length > 0)
			await tx.alertDevice.updateMany({
				where: { id: { in: took }, userId, failures: { gt: 0 } },
				data: { failures: 0 }
			});
		if (failed.length > 0)
			await tx.alertDevice.updateMany({
				where: { id: { in: failed }, userId },
				data: { failures: { increment: 1 } }
			});
		// Forgotten rather than stopped: its own screen then offers to turn it on again.
		if (gone.length + failed.length > 0)
			await tx.alertDevice.deleteMany({
				where: { userId, OR: [{ id: { in: gone } }, { failures: { gte: PUSH_MAX_FAILURES } }] }
			});
		if (address && (address.outcome !== 'sent' || row.failures > 0))
			await tx.alertPush.updateMany({
				where: { userId, addressEncrypted },
				data: { failures: address.outcome === 'sent' ? 0 : { increment: 1 } }
			});
	});
}

/** Every member who asked, one after the other. One member's failure is not the next one's. */
export async function pushAllNewAlerts({ fetchImpl, now }: RunOptions = {}): Promise<void> {
	await pruneAlertDevices();
	const rows = await prisma.alertPush.findMany({
		where: { OR: [{ addressEncrypted: { not: null } }, { user: { alertDevices: { some: {} } } }] },
		select: { userId: true }
	});
	for (const { userId } of rows) {
		try {
			const at = now ?? new Date();
			const row = await readRow(userId);
			if (row) await pushNewAlerts(row, at, { fetchImpl });
		} catch (caught) {
			logFailure(caught);
		}
	}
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

// ── When it runs ────────────────────────────────────────────────────────────────────────────────

const PERIOD_MS = 60 * 60 * 1000;
let running = false;
let timer: ReturnType<typeof setInterval> | null = null;

async function run(): Promise<void> {
	if (running) return;
	running = true;
	try {
		await pushAllNewAlerts();
	} catch (caught) {
		logFailure(caught);
	} finally {
		running = false;
	}
}

/** Started once from `init`: a run now and one every hour, never holding the process open. */
export function startAlertPush(): void {
	void run();
	timer ??= setInterval(() => void run(), PERIOD_MS);
	timer.unref();
}

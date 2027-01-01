import { randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';
import type { Alert } from '$lib/domain/alerts';
import { alertFacts, pushBody } from '$lib/domain/alertText';
import * as m from '$lib/paraglide/messages';
import { isLocale, baseLocale, type Locale } from '$lib/paraglide/runtime';
import type { TransactionClient } from '$lib/server/auth';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { ACTIVE } from '$lib/server/auth/suspension';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import type { AlertPushOutcome, MailOutcome } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import type { MailServer } from '$lib/server/mail/server';
import { configuredOrigin } from '$lib/server/origin';
import { PUSH_MAX_FAILURES } from './channels';
import {
	MAX_ALERT_DEVICES,
	listAlertDevices,
	pruneAlertDevices,
	reachableDevices,
	readDeviceTargets,
	replaceDevice,
	type AlertDeviceItem
} from './devices';
import { committed, type Commit } from './commit';
import {
	alertMailServer,
	judgeMailCode,
	pruneMailCodes,
	readMailStatus,
	recordMailOutcome,
	sendAlertMail,
	useMailAddress,
	type CodeRefusal,
	type MailStatus
} from './mail';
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
 * on (#1734), by mail (#1735), or several of these. Off until they do one. One message goes to all of them at once, and counts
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
	mail: MailStatus | null;
	push: PushStatus | null;
	/** Null while nothing is sent anywhere. */
	details: boolean | null;
}> {
	const browser = browserAlertsOn(env)
		? { key: vapidPublicKey(), devices: await listAlertDevices(userId, deviceId) }
		: null;
	const push = await readPushStatus(userId, session);
	const mail = await readMailStatus(userId);
	if (!push?.on && !mail?.address && !browser?.devices.length)
		return { browser, mail, push, details: null };
	const row = await prisma.alertPush.findUnique({ where: { userId }, select: { details: true } });
	return { browser, mail, push, details: row?.details ?? false };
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
		const alone = !(await isSending(tx, userId, { besides: 'address' }));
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

/** Whether alerts leave by any way `besides` the one being changed. */
async function isSending(
	db: Pick<TransactionClient, 'alertDevice' | 'alertMail' | 'alertPush'>,
	userId: string,
	{ besides }: { besides?: 'address' | 'mail' | { device: string } } = {}
): Promise<boolean> {
	const device = typeof besides === 'object' ? besides.device : '';
	return (
		(await db.alertDevice.count({
			where: { ...reachableDevices(userId), id: { not: device } }
		})) > 0 ||
		(besides !== 'address' &&
			(await db.alertPush.count({ where: { userId, addressEncrypted: { not: null } } })) > 0) ||
		(besides !== 'mail' &&
			(await db.alertMail.count({ where: { userId, address: { not: null } } })) > 0)
	);
}

/**
 * What a browser or a mail address just turned on shares with every other way out. True when it is
 * the only one: everything starts afresh, and the caller then records what already exists.
 */
async function addWayOut(
	tx: TransactionClient,
	userId: string,
	added: 'mail' | { device: string },
	locale: Locale,
	origin: RequestOrigin | null
): Promise<boolean> {
	const first = !(await isSending(tx, userId, { besides: added }));
	const fresh = { details: false, primed: false, failures: 0, locale };
	// As in `turnPushOn`: who can read the messages at a new address is another question.
	await tx.alertPush.upsert({
		where: { userId },
		update: first ? fresh : { locale, ...(added === 'mail' && { details: false }) },
		create: { userId, topicSeed: newSeed(), ...fresh }
	});
	if (first) await tx.alertSent.deleteMany({ where: { userId } });
	await recordSecurityEvent(tx, userId, 'alert_push_enabled', origin);
	return first;
}

/** Puts in use the address whose code came back (`mail.ts`). */
export async function turnMailOn(
	userId: string,
	typed: string,
	locale: Locale,
	origin: RequestOrigin | null,
	commit: Commit
): Promise<CodeRefusal | null> {
	const judged = await judgeMailCode(userId, typed);
	if ('refused' in judged) return judged.refused;
	const first = await committed(commit, async (tx) =>
		(await useMailAddress(tx, userId, judged))
			? addWayOut(tx, userId, 'mail', locale, origin)
			: null
	);
	if (first) await skipCurrentAlerts(userId, new Date());
	return first === null ? 'expired' : null;
}

/** A test to the address in use. One that goes through starts a stopped sending again. */
export async function testMail(
	userId: string,
	locale: Locale
): Promise<{ outcome: MailOutcome | 'closed'; address: string }> {
	const server = alertMailServer();
	const row = await prisma.alertMail.findUnique({ where: { userId }, select: { address: true } });
	if (!server || !row?.address) return { outcome: 'closed', address: '' };
	const { outcome } = await sendAlertMail(
		server,
		row.address,
		{
			locale,
			subject: m.admin_mail_subject({}, { locale }),
			lines: [m.alert_push_test_body({}, { locale })]
		},
		'test'
	);
	if (outcome === 'sent') await recordMailOutcome(prisma, userId, row.address, outcome);
	return { outcome, address: row.address };
}

/** Forgets the address, and the one waiting for its code. */
export async function turnMailOff(userId: string): Promise<void> {
	await retried(async (tx) => {
		// Takes the lock a run holds to its claim, so none under way still writes to the address.
		await tx.alertPush.updateMany({ where: { userId }, data: { updatedAt: new Date() } });
		await tx.alertMail.deleteMany({ where: { userId } });
		// What was sent stays recorded for the other ways out.
		if (!(await isSending(tx, userId))) await tx.alertSent.deleteMany({ where: { userId } });
	});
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
		return { id, first: await addWayOut(tx, userId, { device: id }, locale, origin) };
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
		// What was sent stays recorded for the other ways out.
		if (!(await isSending(tx, userId))) await tx.alertSent.deleteMany({ where: { userId } });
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
/** Null while nothing is sent anywhere, as for a suspended member (#2032). */
async function readRow(userId: string) {
	const row = await prisma.alertPush.findUnique({
		where: { userId, user: ACTIVE },
		select: ROW
	});
	return row && (await isSending(prisma, userId)) ? row : null;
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

type WayOut =
	| { to: 'device'; id: string; target: Parameters<typeof sendPush>[0] | 'lost' }
	| { to: 'address'; target: Parameters<typeof sendPush>[0] | null }
	| { to: 'mail'; address: string; server: MailServer };

/**
 * Where a message can go now. One the operator turned off is left as it is, for when it is back.
 * `stopped` says that one failed too often: what it could not deliver is still owed.
 */
async function waysOut(row: PushRow): Promise<{ ways: WayOut[]; stopped: boolean }> {
	const { userId, addressEncrypted, failures } = row;
	const devices = browserAlertsOn(env) ? await readDeviceTargets(userId) : [];
	const ways: WayOut[] = devices.map(({ id, target }) => ({ to: 'device', id, target }));
	const addressStopped = addressEncrypted !== null && failures >= PUSH_MAX_FAILURES;
	if (addressEncrypted && !addressStopped && alertPushOrigins(env).length > 0) {
		const read = readStoredAddress(addressEncrypted);
		if ('target' in read) ways.push({ to: 'address', target: read.target });
		else if (read.refused !== 'channel') ways.push({ to: 'address', target: null });
	}
	const mail = await prisma.alertMail.findUnique({
		where: { userId },
		select: { address: true, failures: true }
	});
	const mailStopped = Boolean(mail?.address) && mail!.failures >= PUSH_MAX_FAILURES;
	const server = alertMailServer();
	if (mail?.address && !mailStopped && server)
		ways.push({ to: 'mail', address: mail.address, server });
	return { ways, stopped: addressStopped || mailStopped };
}

/** Null: there was nothing to call. */
type Outcome = AlertPushOutcome | MailOutcome | null;

/** One member's new alerts, in one message. What they have seen in the app is not repeated. */
async function pushNewAlerts(row: PushRow, now: Date, send: SendOptions): Promise<void> {
	const { userId, addressEncrypted, details } = row;
	const { ways, stopped } = await waysOut(row);
	// An address that stopped still owes what it could not deliver; its test sends it.
	if (ways.length === 0 && stopped) return;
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
	const mailed = {
		locale,
		subject: pushBody(fresh, false, locale),
		facts: details ? alertFacts(fresh, locale) : [],
		...(message.url && {
			action: { label: m.alert_mail_open({}, { locale }), url: message.url }
		})
	};
	const outcomes = await Promise.all(
		ways.map(async (way): Promise<{ way: WayOut; outcome: Outcome; mayHaveArrived?: true }> => {
			if (way.to === 'mail') {
				const result = await sendAlertMail(way.server, way.address, mailed, 'alert');
				return { way, ...result };
			}
			const { target } = way;
			return {
				way,
				outcome: target && target !== 'lost' ? await sendPush(target, message, send) : null
			};
		})
	);
	const devices = (which: (outcome: Outcome) => boolean) =>
		outcomes.flatMap(({ way, outcome }) => (way.to === 'device' && which(outcome) ? [way.id] : []));
	const [took, gone, failed] = [
		devices((outcome) => outcome === 'sent'),
		devices((outcome) => outcome === 'gone'),
		devices((outcome) => outcome !== 'sent' && outcome !== 'gone')
	];
	const address = outcomes.find(({ way }) => way.to === 'address');
	await retried(async (tx) => {
		// A mail that may have arrived is not sent again: the same one every hour is worse than none.
		if (!outcomes.some(({ outcome, mayHaveArrived }) => outcome === 'sent' || mayHaveArrived))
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
		for (const { way, outcome } of outcomes)
			if (way.to === 'mail')
				await recordMailOutcome(tx, userId, way.address, outcome as MailOutcome);
	});
}

/** Every member who asked, one after the other. One member's failure is not the next one's. */
export async function pushAllNewAlerts({ fetchImpl, now }: RunOptions = {}): Promise<void> {
	await pruneAlertDevices();
	await pruneMailCodes();
	const rows = await prisma.alertPush.findMany({
		where: {
			OR: [
				{ addressEncrypted: { not: null } },
				{ user: { alertDevices: { some: {} } } },
				{ user: { alertMail: { address: { not: null } } } }
			]
		},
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

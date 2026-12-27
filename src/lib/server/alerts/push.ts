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
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import type { AlertPushOutcome } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { configuredOrigin } from '$lib/server/origin';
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

/**
 * Alerts sent outside the app (#1458), to the one address a member gave. Off until they give one.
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
	details: boolean;
	/** `closed` while the operator does not accept this service: nothing leaves, nothing fails. */
	state: 'working' | 'failing' | 'stopped' | 'closed';
}

/** What the settings screen shows, null where the operator turned this off. Never the address. */
export async function readPushStatus(userId: string): Promise<PushStatus | null> {
	if (alertPushOrigins(env).length === 0) return null;
	const services = pushServices(env);
	const row = await prisma.alertPush.findUnique({
		where: { userId },
		select: { addressEncrypted: true, topicSeed: true, details: true, failures: true }
	});
	const proposed = proposePushAddress(userId, row?.topicSeed ?? null, env);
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
		details: row.details,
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
	{ fetchImpl, now = new Date() }: RunOptions = {}
): Promise<PushRefusal | null> {
	const read = parsePushAddress(typed, env);
	if ('refused' in read) return read;
	const outcome = await sendPush(read.target, testMessage(locale), { fetchImpl });
	if (outcome !== 'sent') return { refused: outcome };
	const data = {
		addressEncrypted: encryptSecret(typed.trim()),
		topicSeed: newSeed(),
		details: false,
		locale,
		primed: false,
		failures: 0
	};
	await retried(async (tx) => {
		await tx.alertPush.upsert({
			where: { userId },
			update: data,
			create: { userId, ...data }
		});
		await tx.alertSent.deleteMany({ where: { userId } });
		await recordSecurityEvent(tx, userId, 'alert_push_enabled', origin);
	});
	await skipCurrentAlerts(userId, now);
	return null;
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
/** Null while sending is off. */
async function readRow(userId: string) {
	const row = await prisma.alertPush.findUnique({ where: { userId }, select: ROW });
	return row?.addressEncrypted ? { ...row, addressEncrypted: row.addressEncrypted } : null;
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

/** One member's new alerts, in one message. What they have seen in the app is not repeated. */
async function pushNewAlerts(row: PushRow, now: Date, send: SendOptions): Promise<void> {
	const { userId, addressEncrypted, details } = row;
	const current = await alertsOf(userId, now);
	const seen = await readKeys(userId, current);
	const claimed = await claim(row, current, now);
	const fresh = claimed?.filter(({ key }) => !seen.has(key)) ?? [];
	if (!row.primed || fresh.length === 0) return;

	const locale = isLocale(row.locale) ? row.locale : baseLocale;
	const read = readStoredAddress(addressEncrypted);
	const target = 'target' in read && read.target;
	const app = configuredOrigin(env);
	const outcome =
		target &&
		(await sendPush(
			target,
			{
				title: TITLE,
				body: pushBody(fresh, details, locale),
				url: details && app ? `${app}/alerts` : null
			},
			send
		));
	if (outcome === 'sent') {
		if (row.failures > 0)
			await prisma.alertPush.updateMany({
				where: { userId, addressEncrypted },
				data: { failures: 0 }
			});
		return;
	}
	await retried(async (tx) => {
		await tx.alertSent.deleteMany({
			// Only what this run recorded: a new address given meanwhile starts from its own records.
			where: { userId, sentAt: now, alertKey: { in: fresh.map(({ key }) => key) } }
		});
		await tx.alertPush.updateMany({
			where: { userId, addressEncrypted },
			// A channel an administrator closed is a pause: what is new leaves once it opens again.
			data: { failures: { increment: 'refused' in read && read.refused === 'channel' ? 0 : 1 } }
		});
	});
}

/** Every member who asked, one after the other. One member's failure is not the next one's. */
export async function pushAllNewAlerts({ fetchImpl, now }: RunOptions = {}): Promise<void> {
	if (alertPushOrigins(env).length === 0) return;
	const rows = await prisma.alertPush.findMany({
		where: { addressEncrypted: { not: null } },
		select: { userId: true }
	});
	for (const { userId } of rows) {
		try {
			const at = now ?? new Date();
			const row = await readRow(userId);
			if (!row || row.failures >= PUSH_MAX_FAILURES) continue;
			await pushNewAlerts(row, at, { fetchImpl });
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

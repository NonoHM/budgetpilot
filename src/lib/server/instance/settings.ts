import {
	INSTANCE_SETTINGS,
	INSTANCE_SETTING_NAMES,
	type InstanceSettingName
} from '$lib/domain/instanceSettings';
import { megabytesDown } from '$lib/domain/megabytes';
import { countDeviceMembers } from '$lib/server/alerts/devices';
import { countMailMembers } from '$lib/server/alerts/mail';
import { countPushMembers } from '$lib/server/alerts/push';
import { hasServerFor, type PushService } from '$lib/server/alerts/pushTarget';
import {
	applySessionSettings,
	liveSessionWhere,
	type AuthUser,
	type TransactionClient
} from '$lib/server/auth';
import { countHeldBackBy, countTokensEndedBy } from '$lib/server/auth/accessTokens';
import { getRegistrationMode } from '$lib/server/auth/registration';
import { prisma } from '$lib/server/db';
import { largestUpload } from '$lib/server/backup/parseBounds';
import { holdStoredSettings, inForce, isFixedInEnv } from '$lib/server/env/instanceSettings';
import { readChoiceSetting, readIntegerSetting } from '$lib/server/env/readSetting';
import { SETTINGS } from '$lib/server/env/settings';
import { log } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { readMailServer } from '$lib/server/mail/server';
import { configuredOrigin } from '$lib/server/origin';
import { requestReferenceRefresh } from '$lib/server/money/referenceRates';
import { eodhdKey } from '$lib/server/prices/sources';

/**
 * The settings an administrator changed on /admin (#1737): the `InstanceSetting` table, and what has
 * to happen when a row changes. `env/instanceSettings.ts` decides whether a stored value is in force.
 *
 * EVERY PROCESS APPLIES A CHANGE, not only the one that saved it. Several instances may share a
 * database, and one still holding a longer inactivity timeout moves `expiresAt` forward past the new
 * one, so each reads the table again every minute and shortens the sessions itself.
 */

const RELOAD_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

let readsStarted = 0;
let heldRead = 0;
/** Runs of `applySessionSettings` still owed. One that throws stays owed, so the next tick retries. */
let sessionPassesOwed = 0;

/** Reads the table and holds it. A read that ends after a later one is dropped: it may be older. */
export async function loadStoredSettings(): Promise<void> {
	const read = ++readsStarted;
	const rows = await readRows();
	if (read < heldRead) return;
	heldRead = read;
	holdStoredSettings(rows);
}

const readRows = () => prisma.instanceSetting.findMany({ select: { name: true, value: true } });

/** What a session's end depends on; an unreadable `.env` value has already stopped the start. */
const sessionLimits = () =>
	[
		readIntegerSetting('SESSION_TTL_DAYS'),
		readIntegerSetting('BP_SESSION_IDLE_TIMEOUT_HOURS'),
		readIntegerSetting('BP_ACCESS_CONFIRMATION_MINUTES')
	].join();

/** Reads the table again and applies what changed: after a save, and every minute. */
export async function refreshStoredSettings(): Promise<void> {
	const limits = sessionLimits();
	const rates = readChoiceSetting('BP_EXCHANGE_RATES');
	await loadStoredSettings();
	// Twice, a tick apart: a request served by a process that had not read the change yet may have
	// moved a session past it after the first run.
	if (sessionLimits() !== limits) sessionPassesOwed = 2;
	if (sessionPassesOwed > 0) {
		await applySessionSettings(new Date());
		sessionPassesOwed--;
	}
	if (rates === 'off' && readChoiceSetting('BP_EXCHANGE_RATES') !== 'off') {
		void requestReferenceRefresh();
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * The startup step. A read that fails stops the start: under the defaults, the activity history an
 * administrator lengthened would be cut short at the first sign-in, and nothing brings it back.
 * Later a failed read keeps what is held and is tried again a minute after.
 *
 * Logs every stored value, since the boot report on `.env` ran before this table was read: an
 * operator going back over the start after an intrusion must see what the page changed.
 */
export async function loadStoredSettingsAtStart(): Promise<void> {
	await loadStoredSettings();
	for (const { name, value } of await readRows()) {
		log({
			event: E.configSettingStored,
			attributes: {
				[A.configName]: name,
				[A.configSettingValue]: value,
				[A.configSettingApplied]: inForce(name, process.env[name]) === value
			}
		});
	}
	timer ??= setInterval(() => void refreshStoredSettings().catch(() => {}), RELOAD_MS);
	timer.unref();
}

/**
 * Stores `value` in the caller's transaction, or removes the row when it is the default, so the
 * table holds only what differs. Answers the value in force before. Not an upsert: inside a
 * transaction, PostgreSQL cannot retry one (`database/upsert.ts`). Two administrators creating the
 * same row at once end with a unique violation for one, which the route answers.
 */
export async function storeSetting(
	tx: Pick<TransactionClient, 'instanceSetting'>,
	name: InstanceSettingName,
	value: string
): Promise<string> {
	const fallback = String(SETTINGS[name].default);
	const row = await tx.instanceSetting.findUnique({ where: { name }, select: { value: true } });
	if (value === fallback) await tx.instanceSetting.deleteMany({ where: { name } });
	else {
		// Counted, not read from `row`: another administrator may have gone back to the default since.
		const { count } = await tx.instanceSetting.updateMany({ where: { name }, data: { value } });
		if (count === 0) {
			await tx.instanceSetting.create({ data: { name, value } });
			return fallback;
		}
	}
	return row?.value ?? fallback;
}

function valueInForce(name: InstanceSettingName): string {
	if (name === 'REGISTRATION_MODE') return getRegistrationMode();
	return inForce(name, process.env[name])?.trim() || String(SETTINGS[name].default);
}

export type PanelSetting = {
	value: string;
	fallback: string;
	fixed: boolean;
	/** A way out for alerts with no server in `.env`: on or off, nothing can leave through it. */
	noServer?: boolean;
	/** What this server can hold to, when it is less than the screen offers. */
	most?: number;
	/** A value offered to nobody until `.env` holds its key. */
	missingKey?: string;
	/** `BODY_SIZE_LIMIT` decides instead, because it is lower. */
	capped?: boolean;
};

const PUSH_SETTINGS = {
	BP_ALERT_NTFY: 'ntfy',
	BP_ALERT_GOTIFY: 'gotify',
	BP_ALERT_APPRISE: 'apprise'
} as const satisfies Partial<Record<InstanceSettingName, PushService>>;
const pushServiceOf = (name: string): PushService | undefined =>
	(PUSH_SETTINGS as Record<string, PushService>)[name];

/**
 * `BODY_SIZE_LIMIT` is read once, at the start: past it, a larger backup never reaches the app. Set
 * below the size in force, it is the one that decides, so its own size is shown, and cannot be changed.
 */
function backupSizeShown(value: string): Partial<PanelSetting> {
	const most = megabytesDown(largestUpload());
	return Number(value) > most ? { value: String(most), fixed: true, capped: true } : { most };
}

/** What /admin shows for each setting. */
export function readPanelSettings(): Record<InstanceSettingName, PanelSetting> {
	return Object.fromEntries(
		INSTANCE_SETTING_NAMES.map((name) => {
			const service = pushServiceOf(name);
			const value = valueInForce(name);
			return [
				name,
				{
					value,
					fallback: String(SETTINGS[name].default),
					fixed: isFixedInEnv(name),
					noServer:
						name === 'BP_ALERT_MAIL' ||
						name === 'BP_SECURITY_MAIL' ||
						name === 'BP_PASSWORD_RESET_MAIL'
							? !readMailServer() ||
								// A link is built on the app's own address.
								(name === 'BP_PASSWORD_RESET_MAIL' && !configuredOrigin(process.env))
							: service && !hasServerFor(service),
					...(name === 'BP_SECURITY_PRICES' && !eodhdKey() && { missingKey: 'eodhd' }),
					...(name === 'BP_BACKUP_MAX_MB' && backupSizeShown(value))
				}
			];
		})
	) as Record<InstanceSettingName, PanelSetting>;
}

/** What each shorter value would end or erase, so the page says it before the change is made. */
export type SettingLosses = {
	SESSION_TTL_DAYS: Record<string, { sessions: number; own: boolean }>;
	BP_SESSION_IDLE_TIMEOUT_HOURS: Record<string, { sessions: number; own: boolean }>;
	BP_SECURITY_EVENTS_RETENTION_DAYS: Record<string, number>;
	/** Members whose alerts leave through it, for each way out of the app. */
	alertMembers: Record<'BP_ALERT_BROWSER' | 'BP_ALERT_MAIL' | keyof typeof PUSH_SETTINGS, number>;
	/** Accounts that would have to set two-factor up first, and their tokens refused meanwhile. */
	BP_REQUIRE_TWO_FACTOR: Record<'admins' | 'everyone', { members: number; tokens: number }>;
	/** Access tokens that would stop working, or only stop changing, with the API closed or read-only. */
	BP_API: Record<'off' | 'read_only', number>;
	/** And past a shorter life. */
	BP_API_TOKEN_MAX_DAYS: Record<string, number>;
};

export async function readSettingLosses(
	admin: Pick<AuthUser, 'sessionId'>,
	now: Date
): Promise<SettingLosses> {
	const live = await prisma.session.findMany({
		where: liveSessionWhere(now),
		select: { id: true, createdAt: true, lastSeenAt: true }
	});
	const endedBy = (end: (session: (typeof live)[number]) => number) => {
		const ended = live.filter((session) => end(session) <= now.getTime());
		return { sessions: ended.length, own: ended.some(({ id }) => id === admin.sessionId) };
	};
	const kept = Number(valueInForce('BP_SECURITY_EVENTS_RETENTION_DAYS'));
	const erased = await Promise.all(
		INSTANCE_SETTINGS.BP_SECURITY_EVENTS_RETENTION_DAYS.filter((days) => Number(days) < kept).map(
			async (days) => {
				const occurredAt = { lt: new Date(now.getTime() - Number(days) * DAY_MS) };
				return [days, await prisma.securityEvent.count({ where: { occurredAt } })] as const;
			}
		)
	);
	const members = await countPushMembers();
	const tokens = await countTokensEndedBy(INSTANCE_SETTINGS.BP_API_TOKEN_MAX_DAYS, now);
	return {
		BP_REQUIRE_TWO_FACTOR: {
			admins: await countHeldBackBy('admins', now),
			everyone: await countHeldBackBy('everyone', now)
		},
		BP_API: { off: tokens.live, read_only: tokens.changing },
		BP_API_TOKEN_MAX_DAYS: tokens.endedBy,
		alertMembers: {
			BP_ALERT_BROWSER: await countDeviceMembers(),
			BP_ALERT_MAIL: await countMailMembers(),
			BP_ALERT_NTFY: members.ntfy,
			BP_ALERT_GOTIFY: members.gotify,
			BP_ALERT_APPRISE: members.apprise
		},
		SESSION_TTL_DAYS: Object.fromEntries(
			INSTANCE_SETTINGS.SESSION_TTL_DAYS.map((days) => [
				days,
				endedBy(({ createdAt }) => createdAt.getTime() + Number(days) * DAY_MS)
			])
		),
		BP_SESSION_IDLE_TIMEOUT_HOURS: Object.fromEntries(
			INSTANCE_SETTINGS.BP_SESSION_IDLE_TIMEOUT_HOURS.map((hours) => [
				hours,
				// The save is itself a use, so the administrator's own session never ends by it.
				endedBy(({ id, lastSeenAt }) =>
					id === admin.sessionId ? Infinity : lastSeenAt.getTime() + Number(hours) * HOUR_MS
				)
			])
		),
		BP_SECURITY_EVENTS_RETENTION_DAYS: Object.fromEntries(erased)
	};
}

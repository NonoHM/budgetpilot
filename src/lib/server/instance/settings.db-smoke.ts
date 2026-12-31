import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as OTPAuth from 'otpauth';
import { env } from '$env/dynamic/private';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import { INSTANCE_SETTING_NAMES, SECURITY_SETTINGS } from '$lib/domain/instanceSettings';
import {
	createSession,
	hashPassword,
	readAccessConfirmedUntil,
	readSessionUser,
	SESSION_COOKIE
} from '$lib/server/auth';
import { getRegistrationMode } from '$lib/server/auth/registration';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import * as m from '$lib/paraglide/messages';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1737, against a real engine: an administrator changes an instance setting on /admin, through the
 * route's own action and a session the hook resolves. What a unit spec's fake would decide for
 * itself: whether the row was written, whether other sessions ended, and what a second process
 * still holding the old value does to them.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly. It refuses to fall back to the default local ' +
			'SQLite file.'
	);
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const logged = vi.hoisted(() => [] as { event: string; attributes: Record<string, unknown> }[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: { event: string; attributes: Record<string, unknown> }) => {
		logged.push(event);
	}
}));

const {
	loadStoredSettingsAtStart,
	readPanelSettings,
	readSettingLosses,
	refreshStoredSettings,
	storeSetting
} = await import('./settings');
const { actions } =
	await import('../../../routes/admin/settings/[[category=adminSettings]]/+page.server');

env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);

const PASSWORD = 'setting-smoke-password';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const created: string[] = [];
let address = 0;

// The operator's `.env` of the shell running this suite must not lock a row under test.
for (const name of [...INSTANCE_SETTING_NAMES, 'BP_ADMIN_SETTINGS']) vi.stubEnv(name, undefined);

async function seed(role: 'ADMIN' | 'USER' = 'ADMIN') {
	const user = await prisma.user.create({
		data: {
			email: `setting-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(PASSWORD),
			role
		},
		select: { id: true }
	});
	created.push(user.id);
	return { id: user.id, token: await signIn(user.id) };
}

function browser(presented?: string) {
	let written: string | null = null;
	const cookies = {
		get: (name: string) => (name === SESSION_COOKIE ? (written ?? presented) : undefined),
		set: (name: string, value: string) => {
			if (name === SESSION_COOKIE) written = value;
		},
		delete: () => {}
	} as unknown as Cookies;
	return { cookies, token: () => written ?? presented ?? '' };
}

async function signIn(userId: string): Promise<string> {
	const minted = browser();
	await createSession(userId, minted.cookies, null);
	return minted.token();
}

type Action = 'saveSecuritySetting' | 'saveInstanceSetting';

/** Posts a change as the page does, and answers the cookie the browser holds after it. */
async function save(
	token: string,
	name: string,
	value: string,
	{ action, password = PASSWORD, code }: { action?: Action; password?: string; code?: string } = {}
) {
	const form = new FormData();
	form.set('name', name);
	form.set('value', value);
	if (password) form.set(REAUTH_FIELDS.password, password);
	if (code) form.set(REAUTH_FIELDS.code, code);
	const request = browser(token);
	address += 1;
	const chosen =
		action ??
		((SECURITY_SETTINGS as readonly string[]).includes(name)
			? 'saveSecuritySetting'
			: 'saveInstanceSetting');
	const run = actions[chosen] as (event: unknown) => Promise<unknown>;
	const event = requestEvent({
		cookies: request.cookies,
		getClientAddress: () => `203.0.113.${address}`,
		request: new Request('http://localhost/admin/settings', { method: 'POST', body: form }),
		locals: { user: await readSessionUser(token) }
	});
	const answer = await run(event).catch((thrown: unknown) => {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		throw thrown;
	});
	return { answer, token: request.token() };
}

const stored = () => prisma.instanceSetting.findMany({ select: { name: true, value: true } });
const refused = (status: number, sentence: string) =>
	expect.objectContaining({ status, data: { settingError: sentence } });

afterEach(async () => {
	await prisma.instanceSetting.deleteMany();
	await refreshStoredSettings();
	logged.length = 0;
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

describe('a change', () => {
	it('is stored, in force at once, and logged with both values', async () => {
		const admin = await seed();

		const { answer } = await save(admin.token, 'REGISTRATION_MODE', 'open');

		expect(answer).toEqual({ settingSaved: 'REGISTRATION_MODE' });
		expect(await stored()).toEqual([{ name: 'REGISTRATION_MODE', value: 'open' }]);
		expect(getRegistrationMode()).toBe('open');
		expect(logged.filter(({ event }) => event === E.configSettingChanged)).toMatchObject([
			{
				attributes: {
					[A.configName]: 'REGISTRATION_MODE',
					[A.configSettingPrevious]: 'admin_only',
					[A.configSettingValue]: 'open'
				}
			}
		]);
	});

	it('back to the default leaves no row', async () => {
		const admin = await seed();

		const first = await save(admin.token, 'BP_PASSWORD_MIN_LENGTH', '20');
		await save(first.token, 'BP_PASSWORD_MIN_LENGTH', '12');

		expect(await stored()).toEqual([]);
		expect(readIntegerSetting('BP_PASSWORD_MIN_LENGTH')).toBe(12);
	});

	it('that changes nothing writes no line', async () => {
		const admin = await seed();

		await save(admin.token, 'BP_PASSWORD_MIN_LENGTH', '12');

		expect(logged.filter(({ event }) => event === E.configSettingChanged)).toEqual([]);
	});

	it('by two administrators at once stores one of the two values, and fails for nobody', async () => {
		const [one, two] = [await seed(), await seed()];

		const answers = await Promise.all([
			save(one.token, 'CSV_MAX_COLUMNS', '1024'),
			save(two.token, 'CSV_MAX_COLUMNS', '4096')
		]);

		for (const { answer } of answers) {
			expect([
				JSON.stringify({ settingSaved: 'CSV_MAX_COLUMNS' }),
				JSON.stringify({ status: 409, data: { settingError: m.admin_settings_error_conflict() } })
			]).toContain(JSON.stringify(answer));
		}
		expect(await stored()).toHaveLength(1);
	});
});

describe('what is refused writes nothing', () => {
	it.each([
		['a value not offered', 'SESSION_TTL_DAYS', '36500', undefined],
		['a setting the page does not have', 'PUBLIC_INSTANCE', 'false', undefined],
		['a security setting sent to the lighter action', 'REGISTRATION_MODE', 'open', 'light'],
		['an ordinary setting sent to the stronger one', 'CSV_MAX_COLUMNS', '1024', 'strong']
	])('%s', async (_, name, value, sentTo) => {
		const admin = await seed();
		const action =
			sentTo === 'light'
				? 'saveInstanceSetting'
				: sentTo === 'strong'
					? 'saveSecuritySetting'
					: undefined;

		const { answer } = await save(admin.token, name, value, { action });

		expect(answer).toEqual(refused(400, m.admin_settings_error_value()));
		expect(await stored()).toEqual([]);
	});

	it('EODHD without its key', async () => {
		const admin = await seed();
		const { answer } = await save(admin.token, 'BP_SECURITY_PRICES', 'eodhd');
		expect(answer).toEqual(refused(409, m.admin_settings_prices_no_key()));
		expect(await stored()).toEqual([]);
	});

	it('a setting .env fixes', async () => {
		const admin = await seed();
		vi.stubEnv('SESSION_TTL_DAYS', '45');
		try {
			const { answer } = await save(admin.token, 'SESSION_TTL_DAYS', '7');
			expect(answer).toEqual(refused(409, m.admin_settings_error_fixed()));
			expect(await stored()).toEqual([]);
		} finally {
			vi.stubEnv('SESSION_TTL_DAYS', undefined);
		}
	});

	it('a member who is not an administrator', async () => {
		const member = await seed('USER');

		await expect(save(member.token, 'REGISTRATION_MODE', 'open')).rejects.toMatchObject({
			status: 403
		});
		expect(await stored()).toEqual([]);
	});

	it('a wrong password', async () => {
		const admin = await seed();

		const { answer } = await save(admin.token, 'REGISTRATION_MODE', 'open', { password: 'nope' });

		expect(answer).toEqual(refused(400, m.reauth_error_password()));
		expect(await stored()).toEqual([]);
	});
});

describe('a recent confirmation', () => {
	it('covers several ordinary settings, and never a security one', async () => {
		const admin = await seed();

		const first = await save(admin.token, 'CSV_MAX_COLUMNS', '1024');
		const second = await save(first.token, 'COLUMN_MAPPINGS_PER_USER', '100', { password: '' });
		const third = await save(second.token, 'REGISTRATION_MODE', 'open', { password: '' });

		expect(second.answer).toEqual({ settingSaved: 'COLUMN_MAPPINGS_PER_USER' });
		expect(third.answer).toEqual(refused(400, m.reauth_error_password()));
		expect(getRegistrationMode()).toBe('admin_only');
	});

	it('is closed by a security change', async () => {
		const admin = await seed();

		const first = await save(admin.token, 'CSV_MAX_COLUMNS', '1024');
		const second = await save(first.token, 'BP_PASSWORD_MIN_LENGTH', '15');

		const user = await readSessionUser(second.token);
		expect(await readAccessConfirmedUntil(user!, new Date())).toBeNull();
	});
});

describe('requiring two-factor (#1740)', () => {
	const REQUIRED = 'BP_REQUIRE_TWO_FACTOR';

	it.each(['admins', 'everyone'])('%s is refused to an administrator without it', async (value) => {
		const admin = await seed();
		const { answer } = await save(admin.token, REQUIRED, value);
		expect(answer).toEqual(refused(409, m.admin_settings_two_factor_own_first()));
		expect(await stored()).toEqual([]);
	});

	it('is stored for one who has it, and turned off again', async () => {
		const secret = generateTotpSecretBase32();
		const admin = await seed();
		await prisma.user.update({
			where: { id: admin.id },
			data: { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(secret) }
		});
		const code = (step: number) =>
			new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({
				timestamp: Date.now() + step * 30_000
			});
		const on = await save(admin.token, REQUIRED, 'everyone', { code: code(0) });
		expect(on.answer).toEqual({ settingSaved: REQUIRED });
		expect(await stored()).toEqual([{ name: REQUIRED, value: 'everyone' }]);
		const off = await save(on.token, REQUIRED, 'off', { code: code(1) });
		expect(off.answer).toEqual({ settingSaved: REQUIRED });
		expect(await stored()).toEqual([]);
	});

	it('says how many must set it up, and how many tokens stop meanwhile', async () => {
		const admin = await seed();
		const user = (await readSessionUser(admin.token))!;
		const before = (await readSettingLosses(user, new Date())).BP_REQUIRE_TWO_FACTOR;
		const [plain, enrolled, boss] = [await seed('USER'), await seed('USER'), await seed()];
		await prisma.user.update({ where: { id: enrolled.id }, data: { totpEnabled: true } });
		for (const { id } of [plain, enrolled, boss]) {
			// One that works, and one already revoked, which the requirement stops nothing of.
			for (const revokedAt of [null, new Date()]) {
				await prisma.personalAccessToken.create({
					data: {
						userId: id,
						name: 'script',
						tokenHash: crypto.randomUUID(),
						scopes: 'accounts:read',
						createdAt: new Date(),
						expiresAt: new Date(Date.now() + DAY_MS),
						revokedAt
					}
				});
			}
		}
		const after = (await readSettingLosses(user, new Date())).BP_REQUIRE_TWO_FACTOR;
		const added = (value: 'admins' | 'everyone') => ({
			members: after[value].members - before[value].members,
			tokens: after[value].tokens - before[value].tokens
		});
		expect([added('admins'), added('everyone')]).toEqual([
			{ members: 1, tokens: 1 },
			{ members: 2, tokens: 2 }
		]);
	});
});

it('counts the access tokens a closed API or a shorter life would stop', async () => {
	const admin = await seed();
	const member = await seed('USER');
	const token = (days: number, over: { revokedAt?: Date; scopes?: string } = {}) =>
		prisma.personalAccessToken.create({
			data: {
				userId: member.id,
				name: `${days} days old`,
				tokenHash: crypto.randomUUID(),
				scopes: 'accounts',
				createdAt: new Date(Date.now() - days * DAY_MS),
				expiresAt: new Date(Date.now() + 100 * DAY_MS),
				...over
			}
		});
	const user = (await readSessionUser(admin.token))!;
	const before = await readSettingLosses(user, new Date());
	await token(1);
	await token(40, { scopes: 'accounts:read transactions:write' });
	await token(100);
	await token(100, { revokedAt: new Date() });

	const after = await readSettingLosses(user, new Date());

	expect(after.BP_API.off - before.BP_API.off).toBe(3);
	expect(after.BP_API.read_only - before.BP_API.read_only).toBe(1);
	const ended = (days: string) =>
		after.BP_API_TOKEN_MAX_DAYS[days] - before.BP_API_TOKEN_MAX_DAYS[days];
	expect([ended('30'), ended('90'), ended('365')]).toEqual([2, 1, 0]);
});

describe('a shorter session', () => {
	/** A session last used `hours` ago, still live under the default week of inactivity. */
	async function idleSession(userId: string, hours: number): Promise<string> {
		const token = await signIn(userId);
		const { sessionId } = (await readSessionUser(token))!;
		await prisma.session.update({
			where: { id: sessionId },
			data: { lastSeenAt: new Date(Date.now() - hours * HOUR_MS) }
		});
		return token;
	}

	it('stores the value when another administrator went back to the default since the read', async () => {
		const value = await prisma.$transaction(async (tx) => {
			const lateRead = {
				instanceSetting: {
					findUnique: async () => ({ value: '24' }),
					updateMany: tx.instanceSetting.updateMany.bind(tx.instanceSetting),
					create: tx.instanceSetting.create.bind(tx.instanceSetting)
				}
			} as unknown as Parameters<typeof storeSetting>[0];
			expect(await storeSetting(lateRead, 'INVITATION_TTL_HOURS', '168')).toBe('72');
			return tx.instanceSetting.findUnique({ where: { name: 'INVITATION_TTL_HOURS' } });
		});
		expect(value?.value).toBe('168');
	});

	it('ends the sessions past it at once, and the count shown before says how many', async () => {
		const admin = await seed();
		const member = await seed('USER');
		const idle = await idleSession(member.id, 13);
		const before = await prisma.session.count();
		const losses = await readSettingLosses((await readSessionUser(admin.token))!, new Date());

		const after = await save(admin.token, 'BP_SESSION_IDLE_TIMEOUT_HOURS', '12');

		expect(before).toBeGreaterThan(1);
		expect(losses.BP_SESSION_IDLE_TIMEOUT_HOURS['12']).toEqual({ sessions: 1, own: false });
		expect(losses.BP_SESSION_IDLE_TIMEOUT_HOURS['24']).toEqual({ sessions: 0, own: false });
		expect(await readSessionUser(idle)).toBeNull();
		expect(await readSessionUser(member.token)).not.toBeNull();
		expect(await readSessionUser(after.token)).not.toBeNull();
	});

	it("ends the administrator's own when it is older than the new lifetime, and says so", async () => {
		const admin = await seed();
		const user = (await readSessionUser(admin.token))!;
		await prisma.session.update({
			where: { id: user.sessionId },
			data: { createdAt: new Date(Date.now() - 2 * DAY_MS) }
		});
		const losses = await readSettingLosses(user, new Date());

		const after = await save(admin.token, 'SESSION_TTL_DAYS', '1');

		expect(losses.SESSION_TTL_DAYS['1']).toEqual({ sessions: 1, own: true });
		expect(await readSessionUser(after.token)).toBeNull();
	});

	it('reaches a session another process moved past it before reading the change', async () => {
		const admin = await seed();
		const member = await seed('USER');
		await save(admin.token, 'BP_SESSION_IDLE_TIMEOUT_HOURS', '1');
		// What a process still holding a week does when it serves the member once more.
		const { sessionId } = (await readSessionUser(member.token))!;
		await prisma.session.update({
			where: { id: sessionId },
			data: { expiresAt: new Date(Date.now() + 168 * HOUR_MS) }
		});

		await refreshStoredSettings();

		const { expiresAt } = await prisma.session.findUniqueOrThrow({ where: { id: sessionId } });
		expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + HOUR_MS);
	});

	it('is applied by a process that only read it', async () => {
		const member = await seed('USER');
		const idle = await idleSession(member.id, 13);
		// Saved by another process: the row is there and nothing here has read it.
		await prisma.instanceSetting.create({
			data: { name: 'BP_SESSION_IDLE_TIMEOUT_HOURS', value: '12' }
		});

		await refreshStoredSettings();

		expect(await readSessionUser(idle)).toBeNull();
	});
});

describe('the size of a backup, under a lower BODY_SIZE_LIMIT', () => {
	const shown = () => readPanelSettings().BP_BACKUP_MAX_MB;

	it('is the one the server takes, and is not offered for a change', () => {
		vi.stubEnv('BODY_SIZE_LIMIT', '10000000');
		vi.stubEnv('BP_BACKUP_MAX_MB', '40');
		expect(shown()).toMatchObject({ value: '9', fixed: true, capped: true });
		vi.stubEnv('BP_BACKUP_MAX_MB', undefined);
		expect(shown()).toMatchObject({ value: '9', capped: true });
		vi.stubEnv('BODY_SIZE_LIMIT', '41000000');
		expect(shown()).toMatchObject({ value: '20', fixed: false, most: 40 });
		vi.stubEnv('BODY_SIZE_LIMIT', undefined);
	});
});

describe('the start', () => {
	it('puts the stored values in force and logs each, one .env overrides included', async () => {
		await prisma.instanceSetting.createMany({
			data: [
				{ name: 'CSV_MAX_COLUMNS', value: '1024' },
				{ name: 'SESSION_TTL_DAYS', value: '7' },
				{ name: 'BP_PASSWORD_MIN_LENGTH', value: '8' }
			]
		});
		vi.stubEnv('SESSION_TTL_DAYS', '45');
		try {
			await loadStoredSettingsAtStart();
			expect(readIntegerSetting('SESSION_TTL_DAYS')).toBe(45);
		} finally {
			vi.stubEnv('SESSION_TTL_DAYS', undefined);
		}

		const lines = logged.filter(({ event }) => event === E.configSettingStored);
		expect(
			Object.fromEntries(
				lines.map(({ attributes }) => [
					attributes[A.configName],
					attributes[A.configSettingApplied]
				])
			)
		).toEqual({ CSV_MAX_COLUMNS: true, SESSION_TTL_DAYS: false, BP_PASSWORD_MIN_LENGTH: false });
	});
});

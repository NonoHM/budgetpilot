import type { Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { m } from '$lib/paraglide/messages';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	commitWithLiveSession,
	commitWithRotatedToken,
	createSession,
	hashSessionToken,
	revokeSession,
	revokeSessionsOtherThan,
	SESSION_COOKIE,
	type TransactionClient
} from '$lib/server/auth';
import { restoreBackup } from '$lib/server/backup/import';
import { buildBackupExport } from '$lib/server/backup/export';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { fakeBrowser } from '$lib/testing/fakeBrowser';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions } from '../../../routes/settings/alerts/+page.server';
import { POST as logout } from '../../../routes/logout/+server';
import { ALERT_DEVICE_COOKIE, countDeviceMembers, MAX_ALERT_DEVICES } from './devices';
import {
	pushAllNewAlerts,
	readSending,
	setPushDetails,
	turnDeviceOff,
	turnDeviceOn,
	turnPushOff,
	turnPushOn
} from './push';
import { saveAlertSettings } from './settings';

/**
 * Alerts shown by the member's browsers (#1734) on a real engine: which browsers are written to, for
 * how long, and what each can read. The network is the one thing replaced.
 *
 * See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}

const NOW = new Date('2026-12-16T12:00:00.000Z');
const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
const EUR = { currency: 'EUR', exponent: 2 };

type Browser = ReturnType<typeof fakeBrowser>;
let browsers: Map<string, Browser>;
/** What each address was sent, opened with that browser's own key. */
let shown: Array<{ endpoint: string; body: string }>;
let answers: Map<string, number>;
let ntfy: string[];
const fetchImpl = (async (url: string, init: RequestInit) => {
	const status = answers.get(url);
	if (status === 0) throw new TypeError('fetch failed');
	if (url === 'https://ntfy.sh/') {
		if (!status) ntfy.push(JSON.parse(String(init.body)).message);
		return new Response('{}', { status: status ?? 200 });
	}
	if (!status) {
		const { title, body } = browsers.get(url)!.open(init.body as Uint8Array);
		expect(title).toBe('BudgetPilot');
		shown.push({ endpoint: url, body });
	}
	return new Response(null, { status: status ?? 201 });
}) as unknown as typeof fetch;

function browserAt(name: string): Browser {
	const browser = fakeBrowser(`https://fcm.googleapis.com/fcm/send/${name}-${crypto.randomUUID()}`);
	browsers.set(browser.endpoint, browser);
	return browser;
}

const createdUserIds: string[] = [];
interface Member {
	id: string;
	sessionId: string;
}
let member: Member;

const signIn = async (id: string, token: string = crypto.randomUUID()): Promise<Member> => ({
	id,
	sessionId: (
		await prisma.session.create({
			data: {
				userId: id,
				tokenHash: hashSessionToken(token),
				expiresAt: new Date(Date.now() + 86_400_000)
			}
		})
	).id
});

async function makeMember(): Promise<Member> {
	const { id } = await prisma.user.create({
		data: {
			email: `device-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash',
			baseCurrency: 'EUR'
		},
		select: { id: true }
	});
	createdUserIds.push(id);
	await saveAlertSettings(id, {
		consentExpiry: false,
		weeklyDigest: false,
		budgetLimit: false,
		largeCharge: null,
		lowBalance: '50',
		currency: 'EUR'
	});
	return signIn(id);
}

const low = (userId: string, name: string) =>
	prisma.netWorthAccount.create({
		data: { userId, name, type: 'checking', balanceCents: 1234n, ...EUR },
		select: { id: true }
	});

/** For a test whose point is not the session. */
const plainly = <T>(change: (tx: TransactionClient) => Promise<T>) => prisma.$transaction(change);

/** Each in a sign-in of its own, unless the session is the point. */
async function turnOn(browser: Browser, as?: Member, previous?: string): Promise<string> {
	as ??= (await rows()).length === 0 ? member : await signIn(member.id);
	const done = await turnDeviceOn(as, browser.subscription, previous, 'en', null, plainly, {
		fetchImpl,
		now: NOW
	});
	if ('refused' in done) throw new Error(`refused: ${done.refused}`);
	return done.id;
}
const run = (hours = 1) => pushAllNewAlerts({ fetchImpl, now: later(hours) });
const rows = (userId = member.id) =>
	prisma.alertDevice.findMany({ where: { userId }, orderBy: { id: 'asc' } });
/** What was shown since the last call, by the address it went to. */
const shownNow = () => shown.splice(0);

/** The cookies of one browser, kept between requests. */
function jar(initial: Record<string, string> = {}) {
	const held = new Map(Object.entries(initial));
	const written: string[] = [];
	const cookies = {
		get: (name: string) => held.get(name),
		set: (name: string, value: string) => {
			written.push(name);
			held.set(name, value);
		},
		delete: (name: string) => void held.delete(name)
	} as unknown as Cookies;
	return { held, cookies, written };
}

let address = 0;
beforeEach(async () => {
	delete env.BP_ALERT_BROWSER;
	delete env.BP_ALERT_BROWSER_ORIGINS;
	delete env.BP_ALERT_PUSH_ORIGINS;
	env.RATE_LIMIT_HASH_SECRET = 'b6'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'a7'.repeat(32);
	env.ORIGIN = 'https://budget.example.test';
	// The runner goes through every member, so another test's must not be there.
	await prisma.alertPush.deleteMany({});
	await prisma.alertDevice.deleteMany({});
	await prisma.loginAttempt.deleteMany({ where: { kind: 'ALERT_PUSH' } });
	address += 1;
	browsers = new Map();
	shown = [];
	ntfy = [];
	answers = new Map();
	member = await makeMember();
});

afterAll(async () => {
	await prisma.netWorthAccount.deleteMany({ where: { userId: { in: createdUserIds } } });
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

describe('turning a browser on', () => {
	it('shows a test, keeps the address unreadable, and announces no older alert', async () => {
		await low(member.id, 'Old');
		const phone = browserAt('phone');
		const id = await turnOn(phone);
		expect(shownNow()).toEqual([{ endpoint: phone.endpoint, body: 'Alerts will show up here.' }]);
		const [row] = await rows();
		expect(JSON.stringify(row)).not.toContain('googleapis');
		expect(await readSending(member.id, id, 'session')).toMatchObject({
			browser: { devices: [{ id, isCurrent: true }] },
			push: { on: false },
			details: false
		});

		await run();
		expect(shownNow()).toEqual([]);
		await low(member.id, 'New');
		await run(2);
		await run(3);
		expect(shownNow()).toEqual([{ endpoint: phone.endpoint, body: '1 new alert' }]);
	});

	it('keeps nothing when the push service does not take the test', async () => {
		const phone = browserAt('phone');
		for (const [status, refused] of [
			[0, 'network'],
			[403, 'status'],
			[410, 'gone']
		] as const) {
			answers.set(phone.endpoint, status);
			expect(
				await turnDeviceOn(member, phone.subscription, undefined, 'en', null, plainly, {
					fetchImpl
				})
			).toEqual({ refused });
		}
		expect(await rows()).toEqual([]);
		expect(await prisma.alertPush.count({ where: { userId: member.id } })).toBe(0);
	});

	it('keeps one row per browser, whoever is signed in to it', async () => {
		const first = browserAt('one');
		const id = await turnOn(first);
		// The browser subscribed again: another address, told apart by its cookie alone.
		const again = browserAt('one');
		const second = await turnOn(again, member, id);
		expect((await rows()).map((row) => row.id)).toEqual([second]);

		const other = await makeMember();
		await turnOn(again, other);
		expect(await rows()).toEqual([]);
		expect(await rows(other.id)).toHaveLength(1);
	});

	it('never takes away a row its cookie names under another member', async () => {
		const other = await makeMember();
		const theirs = await turnOn(browserAt('theirs'), other);
		await turnOn(browserAt('mine'), member, theirs);
		expect(await rows(other.id)).toHaveLength(1);
	});

	// One sign-in is one browser: a copied session cookie takes the place of the member's own browser,
	// which shows, instead of listening beside it.
	it('keeps one browser per sign-in', async () => {
		const mine = await turnOn(browserAt('mine'), member);
		const copied = await turnOn(browserAt('copied'), member);
		expect((await rows()).map((row) => row.id)).toEqual([copied]);
		expect((await readSending(member.id, mine, 'session')).browser!.devices).toMatchObject([
			{ isCurrent: false }
		]);
	});

	it('stops at the most a member can have, one already on aside', async () => {
		const ids: string[] = [];
		for (let at = 0; at < MAX_ALERT_DEVICES; at++) ids.push(await turnOn(browserAt(`b${at}`)));
		shownNow();
		const extra = browserAt('extra');
		expect(
			await turnDeviceOn(member, extra.subscription, undefined, 'en', null, plainly, { fetchImpl })
		).toEqual({ refused: 'too_many' });
		expect(shownNow()).toEqual([]);
		await turnOn(extra, undefined, ids[0]);
		expect(await rows()).toHaveLength(MAX_ALERT_DEVICES);
	});
});

describe('with several ways out', () => {
	it('shows one alert once on each, with the details asked for', async () => {
		const [phone, computer] = [browserAt('phone'), browserAt('computer')];
		await turnOn(phone);
		await low(member.id, 'Before the computer');
		await turnOn(computer);
		shownNow();
		await setPushDetails(member.id, true, 'en');
		await run();
		// What was waiting when the second one was added still goes out, to both.
		expect(shownNow().sort((a, b) => a.endpoint.localeCompare(b.endpoint))).toEqual(
			[computer, phone]
				.map(({ endpoint }) => ({ endpoint, body: 'Low balance: Before the computer' }))
				.sort((a, b) => a.endpoint.localeCompare(b.endpoint))
		);
		await run(2);
		expect(shownNow()).toEqual([]);
	});

	it('repeats nothing when only one of them fails, and forgets a browser that is gone', async () => {
		const [phone, computer] = [browserAt('phone'), browserAt('computer')];
		await turnOn(phone);
		const kept = await turnOn(computer);
		shownNow();
		await low(member.id, 'One');
		answers.set(phone.endpoint, 410);
		await run();
		expect(shownNow()).toEqual([{ endpoint: computer.endpoint, body: '1 new alert' }]);
		expect((await rows()).map(({ id }) => id)).toEqual([kept]);

		await low(member.id, 'Two');
		answers.set(computer.endpoint, 503);
		await run(2);
		expect(await rows()).toHaveLength(1);
		answers.clear();
		await run(3);
		expect(shownNow()).toEqual([{ endpoint: computer.endpoint, body: '1 new alert' }]);
	});

	it('says that a browser fails, and forgets it like a dead address', async () => {
		const phone = browserAt('phone');
		const id = await turnOn(phone);
		const devices = async () => (await readSending(member.id, id, 'session')).browser!.devices;
		expect(await devices()).toMatchObject([{ failing: false }]);
		await low(member.id, 'One');
		answers.set(phone.endpoint, 403);
		await run();
		expect(await devices()).toMatchObject([{ failing: true }]);
		answers.clear();
		await run(2);
		expect(await devices()).toMatchObject([{ failing: false }]);

		await prisma.alertDevice.update({ where: { id }, data: { failures: 71 } });
		await low(member.id, 'Two');
		answers.set(phone.endpoint, 403);
		await run(3);
		expect(await rows()).toEqual([]);
	});

	it('counts the failures of the address alone, and keeps the browsers when it stops', async () => {
		const phone = browserAt('phone');
		await turnOn(phone);
		await low(member.id, 'Waiting');
		await turnPushOn(member.id, 'https://ntfy.sh/topic', 'en', null, plainly, {
			fetchImpl,
			now: NOW
		});
		shownNow();
		await run();
		expect(shownNow()).toHaveLength(1);
		expect(ntfy).toEqual(['Alerts will show up here.', '1 new alert']);

		await prisma.alertPush.update({ where: { userId: member.id }, data: { failures: 71 } });
		answers.set('https://ntfy.sh/', 500);
		await low(member.id, 'Two');
		await run(2);
		await low(member.id, 'Three');
		await run(3);
		expect(shownNow()).toHaveLength(2);
		expect((await readSending(member.id, undefined, 'session')).push).toMatchObject({
			state: 'stopped'
		});

		await turnPushOff(member.id);
		await run(4);
		expect(shownNow()).toEqual([]);
		await low(member.id, 'Four');
		await run(5);
		expect(shownNow()).toHaveLength(1);
	});

	it('starts afresh once everything was off', async () => {
		const id = await turnOn(browserAt('phone'));
		await setPushDetails(member.id, true, 'en');
		expect(await turnDeviceOff(member.id, id)).toBe(true);
		expect(await readSending(member.id, id, 'session')).toMatchObject({ details: null });
		await low(member.id, 'While off');
		await run();
		await turnOn(browserAt('phone'));
		shownNow();
		await run(2);
		expect(shownNow()).toEqual([]);
		expect(await readSending(member.id, id, 'session')).toMatchObject({ details: false });
	});
});

describe('how long it lasts', () => {
	const signOut = (user: Member | null, cookies: Cookies) =>
		expect(
			(async () => logout(requestEvent({ locals: { user }, cookies }) as never))()
		).rejects.toMatchObject({ status: 303 });

	it('outlives a session that expired, not one that was ended', async () => {
		const phone = browserAt('phone');
		await turnOn(phone);
		shownNow();
		await prisma.session.update({
			where: { id: member.sessionId },
			data: { expiresAt: new Date(0) }
		});
		await low(member.id, 'One');
		await run();
		expect(shownNow()).toHaveLength(1);

		// A password change or « log out other sessions », from another device.
		const elsewhere = await signIn(member.id);
		await prisma.$transaction((tx) => revokeSessionsOtherThan(tx, elsewhere));
		expect((await readSending(member.id, undefined, 'session')).browser!.devices).toEqual([]);
		await low(member.id, 'Two');
		await run(2);
		expect(shownNow()).toEqual([]);
		expect(await rows()).toEqual([]);
	});

	it('ends for a copy of the session when a change is confirmed, and stays for the browser', async () => {
		const token = 'the-session-token';
		const mine = await signIn(member.id, token);
		const kept = await turnOn(browserAt('mine'), mine);
		const change = (device: string | undefined) =>
			commitWithRotatedToken(
				mine,
				jar({
					[SESSION_COOKIE]: token,
					...(device && { [ALERT_DEVICE_COOKIE]: device })
				}).cookies,
				async () => {}
			);
		await change(kept);
		expect((await rows()).map((row) => row.id)).toEqual([kept]);

		await prisma.session.update({
			where: { id: mine.sessionId },
			data: { tokenHash: hashSessionToken(token) }
		});
		// The copy put its own browser there: the member's cookie still names the row it replaced.
		await turnOn(browserAt('copy'), mine, kept);
		await change(kept);
		expect(await rows()).toEqual([]);
	});

	/** `deviceOn` as a browser presenting `token` sends it, `meanwhile` run while the service answers. */
	async function deviceOnDuring(as: Member, token: string, meanwhile: () => Promise<unknown>) {
		const { cookies } = jar({ [SESSION_COOKIE]: token });
		return turnDeviceOn(
			as,
			browserAt('late').subscription,
			undefined,
			'en',
			null,
			(change) => commitWithLiveSession(as, cookies, change),
			{
				fetchImpl: (async (...given: Parameters<typeof fetch>) => {
					await meanwhile();
					return fetchImpl(...given);
				}) as typeof fetch,
				now: NOW
			}
		);
	}
	const rotate = (as: Member, token: string) =>
		commitWithRotatedToken(as, jar({ [SESSION_COOKIE]: token }).cookies, async () => {});

	it.each([
		['given a new token', rotate],
		['ended', (as: Member) => revokeSession(as.sessionId)]
	])('is not added by a request whose session was %s meanwhile', async (_, meanwhile) => {
		const token = crypto.randomUUID();
		const mine = await signIn(member.id, token);
		await expect(deviceOnDuring(mine, token, () => meanwhile(mine, token))).rejects.toMatchObject({
			location: '/login'
		});
		expect(await rows()).toEqual([]);
	});

	it('is added on a session nothing happened to, which keeps its token', async () => {
		const token = crypto.randomUUID();
		const mine = await signIn(member.id, token);
		expect(await deviceOnDuring(mine, token, async () => {})).toHaveProperty('id');
		expect(await rows()).toHaveLength(1);
		await rotate(mine, token);
	});

	// Still committing when the change starts: PostgreSQL and MariaDB let the two overlap, so the
	// change must look for copied browsers only once it holds the session.
	it('is dropped by a change confirmed while it was being written', async () => {
		const token = crypto.randomUUID();
		const mine = await signIn(member.id, token);
		let written = () => {};
		const isWritten = new Promise<void>((resolve) => (written = resolve));
		const adding = turnDeviceOn(
			mine,
			browserAt('copy').subscription,
			undefined,
			'en',
			null,
			(change) =>
				commitWithLiveSession(mine, jar({ [SESSION_COOKIE]: token }).cookies, async (tx) => {
					const done = await change(tx);
					written();
					await new Promise((resolve) => setTimeout(resolve, 400));
					return done;
				}),
			{ fetchImpl, now: NOW }
		);
		await isWritten;
		await Promise.all([adding, rotate(mine, token)]);
		expect(await rows()).toEqual([]);
	});

	it('is left out the moment its session ends, before any run removed it', async () => {
		const phone = browserAt('phone');
		await turnOn(phone);
		const other = browserAt('other');
		await turnOn(other, await signIn(member.id));
		await revokeSession(member.sessionId);
		expect(await rows()).toHaveLength(2);
		expect((await readSending(member.id, undefined, 'session')).browser!.devices).toHaveLength(1);
	});

	it('follows the member to their next sign-in, and leaves when another member signs in', async () => {
		const phone = browserAt('phone');
		const id = await turnOn(phone);
		const { cookies, held, written } = jar({ [ALERT_DEVICE_COOKIE]: id });
		await createSession(member.id, cookies, null);
		// Written again, or a browser that lives longer than its cookie could no longer be told apart.
		expect(written).toContain(ALERT_DEVICE_COOKIE);
		await revokeSession(member.sessionId);
		expect((await readSending(member.id, id, 'session')).browser!.devices).toHaveLength(1);

		held.delete('budgetpilot_session');
		const other = await makeMember();
		await createSession(other.id, cookies, null);
		expect(await rows()).toEqual([]);
		expect(await rows(other.id)).toEqual([]);
	});

	it('ends at sign-out, on this browser only', async () => {
		const id = await turnOn(browserAt('phone'));
		const kept = await turnOn(browserAt('computer'), await signIn(member.id));
		const { cookies, held } = jar({ [ALERT_DEVICE_COOKIE]: id });
		await signOut(member, cookies);
		expect(
			(await readSending(member.id, id, 'session')).browser!.devices.map((row) => row.id)
		).toEqual([kept]);
		expect(held.has(ALERT_DEVICE_COOKIE)).toBe(false);
	});

	it('ends at sign-out even when the session had expired', async () => {
		const id = await turnOn(browserAt('phone'));
		const { cookies, held } = jar({ [ALERT_DEVICE_COOKIE]: id });
		await signOut(null, cookies);
		expect(await rows()).toEqual([]);
		expect(held.has(ALERT_DEVICE_COOKIE)).toBe(false);
	});

	it('is not in an export, and a restore announces nothing old', async () => {
		const phone = browserAt('phone');
		await turnOn(phone);
		await low(member.id, 'Exported');
		const file = JSON.parse(JSON.stringify(await buildBackupExport(member.id)));
		expect(JSON.stringify(file)).not.toContain('subscription');
		await restoreBackup(member.id, backupExportSchema.parse(file));
		shownNow();
		await run();
		expect(shownNow()).toEqual([]);
		await low(member.id, 'After');
		await run(2);
		expect(shownNow()).toHaveLength(1);
	});
});

describe('what the operator decides', () => {
	it('sends nothing to browsers while they are off, and resumes with what is new', async () => {
		const phone = browserAt('phone');
		const id = await turnOn(phone);
		shownNow();
		env.BP_ALERT_BROWSER = 'off';
		await low(member.id, 'Meanwhile');
		await run();
		expect(shownNow()).toEqual([]);
		expect(await readSending(member.id, id, 'session')).toMatchObject({
			browser: null,
			details: null
		});
		env.BP_ALERT_BROWSER = 'on';
		await run(2);
		expect(shownNow()).toEqual([]);
		await low(member.id, 'Now');
		await run(3);
		expect(shownNow()).toEqual([{ endpoint: phone.endpoint, body: '1 new alert' }]);
	});

	// #1737: what the admin page says before browsers are turned off there.
	it('counts members, not browsers, and leaves out the ones signed out', async () => {
		expect(await countDeviceMembers()).toBe(0);
		await turnOn(browserAt('phone'));
		await turnOn(browserAt('laptop'));
		expect(await countDeviceMembers()).toBe(1);
		await prisma.session.updateMany({
			where: { userId: member.id },
			data: { revokedAt: NOW }
		});
		expect(await countDeviceMembers()).toBe(0);
	});

	it('announces nothing old through another app set up while browsers are off', async () => {
		await turnOn(browserAt('phone'));
		env.BP_ALERT_BROWSER = 'off';
		await low(member.id, 'Old');
		await run();
		await turnPushOn(member.id, 'https://ntfy.sh/topic', 'en', null, plainly, {
			fetchImpl,
			now: NOW
		});
		await run(2);
		expect(ntfy).toEqual(['Alerts will show up here.']);
	});

	it('does not show as on a browser it cannot write to, and gets it back', async () => {
		const id = await turnOn(browserAt('phone'));
		const devices = async () => (await readSending(member.id, id, 'session')).browser!.devices;
		// What another encryption key leaves: a row that does not open.
		const [{ subscriptionEncrypted }] = await rows();
		const store = (text: string) =>
			prisma.alertDevice.update({ where: { id }, data: { subscriptionEncrypted: text } });
		await store('unreadable');
		await low(member.id, 'One');
		await run();
		expect(await devices()).toEqual([]);
		await store(subscriptionEncrypted);
		expect(await devices()).toHaveLength(1);
		env.BP_ALERT_BROWSER_ORIGINS = 'https://push.example.test';
		expect(await devices()).toEqual([]);
	});

	it('writes to no push service since taken off the list', async () => {
		await turnOn(browserAt('phone'));
		shownNow();
		env.BP_ALERT_BROWSER_ORIGINS = 'https://push.example.test';
		await low(member.id, 'One');
		await run();
		expect(shownNow()).toEqual([]);
		expect(await rows()).toHaveLength(1);
	});
});

describe('from the settings screen', () => {
	async function act(name: string, fields: Record<string, string>, cookies: Cookies) {
		const body = new FormData();
		for (const [key, value] of Object.entries(fields)) body.set(key, value);
		return (actions as Record<string, (given: unknown) => unknown>)[name](
			requestEvent({
				locals: { user: { ...member, baseCurrency: 'EUR' } },
				getClientAddress: () => `198.51.100.${address}`,
				cookies,
				request: new Request('http://localhost/settings/alerts', { method: 'POST', body })
			})
		);
	}

	it('calls no address outside the list, whatever the browser sent', async () => {
		const { cookies, held } = jar();
		const inside = fakeBrowser('https://192.168.1.1/admin').subscription;
		expect(await act('deviceOn', { subscription: inside }, cookies)).toMatchObject({
			status: 400,
			data: { deviceError: expect.stringContaining('https://192.168.1.1') }
		});
		expect(await act('deviceOn', { subscription: '{}' }, cookies)).toMatchObject({ status: 400 });
		env.BP_ALERT_BROWSER = 'off';
		expect(
			await act('deviceOn', { subscription: browserAt('x').subscription }, cookies)
		).toMatchObject({ status: 403 });
		expect(held.size).toBe(0);
		// None of them counted as a test.
		expect(await prisma.loginAttempt.count({ where: { kind: 'ALERT_PUSH' } })).toBe(0);
	});

	it('says too many tries, not too many tests, to someone who asked for none', async () => {
		vi.stubGlobal('fetch', fetchImpl);
		const token = crypto.randomUUID();
		member = await signIn(member.id, token);
		try {
			const press = () =>
				act(
					'deviceOn',
					{ subscription: browserAt('again').subscription },
					jar({ [SESSION_COOKIE]: token }).cookies
				);
			for (let tries = 0; tries < 5; tries++) expect(await press()).toEqual({ deviceOn: true });
			expect(await press()).toEqual({
				status: 429,
				data: { deviceError: m.alert_device_error_rate() }
			});
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('removes a browser of the member and of nobody else', async () => {
		const mine = await turnOn(browserAt('mine'));
		const other = await makeMember();
		const theirs = await turnOn(browserAt('theirs'), other);
		const { cookies, held } = jar({ [ALERT_DEVICE_COOKIE]: mine });
		expect(await act('deviceOff', { device: theirs }, cookies)).toMatchObject({ status: 404 });
		expect(await rows(other.id)).toHaveLength(1);
		expect(held.size).toBe(1);
		expect(await act('deviceOff', { device: mine }, cookies)).toBeUndefined();
		expect(await rows()).toEqual([]);
		expect(held.size).toBe(0);
	});
});

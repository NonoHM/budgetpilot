import { env } from '$env/dynamic/private';
import type { Cookies } from '@sveltejs/kit';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import {
	hashPassword,
	hashSessionToken,
	SESSION_COOKIE,
	type TransactionClient
} from '$lib/server/auth';
import { reactivateMember, suspendMember } from '$lib/server/auth/suspension';
import { prisma } from '$lib/server/db';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { markAlertsSeen, readInbox } from './inbox';
import { PUSH_MAX_FAILURES } from './channels';
import {
	countPushMembers,
	pushAllNewAlerts,
	readPushStatus,
	setPushDetails,
	testPush,
	turnPushOff,
	turnPushOn
} from './push';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions, load } from '../../../routes/settings/alerts/+page.server';
import { saveAlertSettings } from './settings';

/**
 * Alerts sent outside the app (#1458) on a real engine: what leaves, for whom, and how often. The
 * network is the one thing replaced, by `service`, which keeps each message it was given.
 *
 * See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}

const NOW = new Date('2026-12-16T12:00:00.000Z');
const HOUR = 3_600_000;
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
const EUR = { currency: 'EUR', exponent: 2 };
const ADDRESS = 'https://ntfy.sh/topic-of-the-member';

type Sent = { topic: string; message: string; click?: string };
let messages: Sent[];
let answer: () => Response | Promise<Response>;
const fetchImpl = (async (_url: string, init: RequestInit) => {
	messages.push(JSON.parse(String(init.body)));
	return answer();
}) as unknown as typeof fetch;
const bodies = () => messages.map(({ message }) => message);

const PASSWORD = 'push-smoke-password';
let passwordHash: string | undefined;
const createdUserIds: string[] = [];
let member: string;

async function makeMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `push-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: (passwordHash ??= await hashPassword(PASSWORD)),
			baseCurrency: 'EUR'
		},
		select: { id: true }
	});
	createdUserIds.push(id);
	await saveAlertSettings(id, {
		consentExpiry: false,
		weeklyDigest: false,
		budgetLimit: false,
		largeCharge: '100',
		lowBalance: '50',
		currency: 'EUR'
	});
	return id;
}

const low = (userId: string, name: string) =>
	prisma.netWorthAccount.create({
		data: { userId, name, type: 'checking', balanceCents: 1234n, ...EUR },
		select: { id: true }
	});

async function charge(userId: string, label: string) {
	const account = await prisma.account.create({
		data: { userId, name: 'Main', nameKey: computeNameKey('Main'), source: 'csv', ...EUR },
		select: { id: true }
	});
	const category = await prisma.category.upsert({
		where: { userId_nameKey: { userId, nameKey: computeNameKey('Food') } },
		update: {},
		create: { userId, name: 'Food', nameKey: computeNameKey('Food') },
		select: { id: true }
	});
	await prisma.transaction.create({
		data: {
			userId,
			accountId: account.id,
			categoryId: category.id,
			date: new Date('2026-12-15T00:00:00.000Z'),
			label,
			amountCents: -45_900n,
			...EUR,
			type: 'expense',
			source: 'csv'
		}
	});
}

const SECRET = { [REAUTH_FIELDS.password]: PASSWORD };
/** A sign-in of the member's own. */
async function signIn(): Promise<{ sessionId: string; token: string }> {
	const token = crypto.randomUUID();
	const { id: sessionId } = await prisma.session.create({
		data: {
			userId: member,
			tokenHash: hashSessionToken(token),
			expiresAt: new Date(Date.now() + 24 * HOUR)
		},
		select: { id: true }
	});
	return { sessionId, token };
}

let address = 0;
/** One action of the settings screen, as the member and from an address of its own. */
async function act(name: string, fields: Record<string, string> = {}): Promise<unknown> {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	const { sessionId, token } = await signIn();
	const event = requestEvent({
		locals: { user: { id: member, sessionId, baseCurrency: 'EUR' } },
		cookies: {
			get: (cookie: string) => (cookie === SESSION_COOKIE ? token : undefined),
			set: () => {}
		} as unknown as Cookies,
		getClientAddress: () => `203.0.113.${address}`,
		request: new Request('http://localhost/settings/alerts', { method: 'POST', body })
	});
	return (actions as Record<string, (given: unknown) => unknown>)[name](event);
}

const turnOn = (userId = member, address = ADDRESS, now = NOW) =>
	turnPushOn(userId, address, 'en', null, (change) => prisma.$transaction(change), {
		fetchImpl,
		now
	});
const run = (hours = 1) => pushAllNewAlerts({ fetchImpl, now: later(hours) });
const rowOf = (userId = member) => prisma.alertPush.findUnique({ where: { userId } });
const sentKeys = async (userId = member) =>
	(await prisma.alertSent.findMany({ where: { userId } })).map(({ alertKey }) => alertKey);

beforeEach(async () => {
	delete env.BP_ALERT_PUSH_ORIGINS;
	delete env.BP_ALERT_NTFY;
	env.RATE_LIMIT_HASH_SECRET = 'b6'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'a7'.repeat(32);
	env.ORIGIN = 'https://budget.example.test';
	// The runner goes through every member, so another test's must not be there.
	await prisma.alertPush.deleteMany({});
	// So that the file can run twice on one database within the limit's window.
	await prisma.loginAttempt.deleteMany({ where: { kind: 'ALERT_PUSH' } });
	address += 1;
	messages = [];
	answer = () => new Response('{}');
	member = await makeMember();
});

afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	await prisma.$disconnect();
});

describe('turning it on', () => {
	it('sends nothing for a member who never asked', async () => {
		await low(member, 'Everyday');
		expect(await readPushStatus(member, 'session')).toEqual({
			on: false,
			proposed: expect.stringMatching(/^https:\/\/ntfy\.sh\/budgetpilot-/),
			services: ['ntfy']
		});
		await run();
		expect(messages).toEqual([]);
	});

	it('tests the address first, then keeps it encrypted and announces no older alert', async () => {
		await low(member, 'Everyday');
		expect(await turnOn()).toBeNull();
		expect(bodies()).toEqual(['Alerts will show up here.']);
		const row = await rowOf();
		expect(row!.addressEncrypted).not.toContain('topic-of-the-member');
		expect(await readPushStatus(member, 'session')).toEqual({
			on: true,
			proposed: expect.any(String),
			services: ['ntfy'],
			service: 'ntfy',
			host: 'ntfy.sh',
			state: 'working'
		});
		await run();
		expect(messages).toHaveLength(1);
		expect(
			await prisma.securityEvent.findMany({ where: { userId: member }, select: { kind: true } })
		).toMatchObject([{ kind: 'alert_push_enabled' }]);
	});

	it('keeps nothing of an address that is refused or does not answer', async () => {
		answer = () => new Response(null, { status: 403 });
		expect(await turnOn()).toEqual({ refused: 'status' });
		messages = [];
		expect(await turnOn(member, 'http://127.0.0.1/topic')).toEqual({
			refused: 'origin',
			origin: 'http://127.0.0.1'
		});
		expect(messages).toEqual([]);
		expect(await rowOf()).toBeNull();
	});

	it('keeps the working address when a new one fails', async () => {
		await turnOn();
		const before = await rowOf();
		answer = () => new Response(null, { status: 500 });
		await turnOn(member, 'https://ntfy.sh/another');
		expect((await rowOf())!.addressEncrypted).toBe(before!.addressEncrypted);
	});
});

describe('from the settings screen', () => {
	// Whoever kept a topic would read every message sent to it again.
	it('never proposes a topic that was in use', async () => {
		const proposed = async () => (await readPushStatus(member, 'session'))!.proposed!;
		const topics = [await proposed()];
		await turnOn(member, topics[0]);
		topics.push(await proposed());
		await turnPushOff(member);
		topics.push(await proposed());
		expect(await proposed()).toBe(topics[2]);
		await turnOn(member, topics[2]);
		topics.push(await proposed());
		expect(new Set(topics).size).toBe(4);
	});

	it('proposes a topic that no other sign-in was shown', async () => {
		const shownTo = async ({ sessionId, token }: { sessionId: string; token: string }) => {
			const data = await (load as (given: unknown) => Promise<Record<string, unknown>>)(
				requestEvent({
					locals: { user: { id: member, sessionId, baseCurrency: 'EUR' } },
					cookies: {
						get: (cookie: string) => (cookie === SESSION_COOKIE ? token : undefined)
					} as unknown as Cookies
				})
			);
			return (data.sending as { push: { proposed: string } }).push.proposed;
		};
		const mine = await signIn();
		const topic = await shownTo(mine);
		expect(await shownTo(mine)).toBe(topic);
		expect(await shownTo(await signIn())).not.toBe(topic);
		expect(await shownTo({ ...mine, token: 'given-anew' })).not.toBe(topic);
	});

	// The address keeps receiving after the session that gave it has ended, so a session alone is not
	// enough. Two states apart each time: refused for the proof, and nothing sent, stored or counted.
	it('asks for the password before an address is called or kept', async () => {
		vi.stubGlobal('fetch', fetchImpl);
		try {
			expect(await act('pushOn', { address: ADDRESS })).toEqual({
				status: 400,
				data: { needsProofFor: 'ntfy.sh' }
			});
			expect(await act('pushOn', { address: ADDRESS, [REAUTH_FIELDS.password]: 'wrong' })).toEqual({
				status: 400,
				data: { pushError: m.reauth_error_password() }
			});
			expect(messages).toEqual([]);
			expect(await rowOf()).toBeNull();
			expect(await prisma.loginAttempt.count({ where: { kind: 'ALERT_PUSH' } })).toBe(0);

			expect(await act('pushOn', { address: ADDRESS, ...SECRET })).toEqual({ tested: true });
			expect((await rowOf())!.addressEncrypted).not.toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('keeps the address in use when a change of address is not proved', async () => {
		await turnOn();
		const before = await rowOf();
		await act('pushOn', { address: 'https://ntfy.sh/another' });
		expect((await rowOf())!.addressEncrypted).toBe(before!.addressEncrypted);
	});

	// No field of the dialog can change such an answer, so it offers to close rather than to retry.
	it('says that a refused test is not about the password', async () => {
		vi.stubGlobal('fetch', fetchImpl);
		answer = () => new Response(null, { status: 403 });
		try {
			expect(await act('pushOn', { address: ADDRESS, ...SECRET })).toEqual({
				status: 400,
				data: { pushError: m.alert_push_error_refused(), field: null }
			});
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('sends five tests a quarter of an hour, even all at once, and counts no mistyped address', async () => {
		vi.stubGlobal('fetch', fetchImpl);
		try {
			for (let typo = 0; typo < 6; typo++)
				expect(await act('pushOn', { address: 'nothing' })).toMatchObject({ status: 400 });
			expect(await act('pushOn', { address: ADDRESS, ...SECRET })).toEqual({ tested: true });
			// A burst can be refused more than it needs, never let more through.
			await Promise.all(Array.from({ length: 9 }, () => act('pushTest')));
			expect(messages.length).toBeLessThanOrEqual(5);
			for (let left = messages.length; left < 5; left++)
				expect(await act('pushTest')).toEqual({ tested: true });
			expect(await act('pushTest')).toMatchObject({ status: 429 });
			expect(messages).toHaveLength(5);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('what leaves', () => {
	it('is one message with how many alerts are new, once each', async () => {
		await turnOn();
		messages = [];
		await low(member, 'Everyday');
		await low(member, 'Joint');
		await run(1);
		await run(2);
		expect(messages).toEqual([
			{ topic: 'topic-of-the-member', title: 'BudgetPilot', message: '2 new alerts' }
		]);
		await low(member, 'Third');
		await run(3);
		expect(bodies().at(-1)).toBe('1 new alert');
		expect(messages).toHaveLength(2);
	});

	// The label of a charge comes from the bank and can quote an amount.
	it('names the alerts once asked to, with a link, and no amount or bank label', async () => {
		await turnOn();
		await setPushDetails(member, true, 'fr');
		messages = [];
		await low(member, 'Everyday');
		await charge(member, 'CARD 459,00 EUR KINO');
		await run();
		expect(messages).toEqual([
			{
				topic: 'topic-of-the-member',
				title: 'BudgetPilot',
				message: 'Solde bas : Everyday\nGrosse dépense',
				click: 'https://budget.example.test/alerts'
			}
		]);
	});

	it('leaves out an alert already seen in the app', async () => {
		await turnOn();
		messages = [];
		await low(member, 'Everyday');
		const { alerts } = await readInbox(member, NOW);
		await markAlertsSeen(
			member,
			alerts.map(({ alert }) => alert.key),
			NOW
		);
		await run();
		expect(messages).toEqual([]);
	});

	it('goes to each member for their own alerts only', async () => {
		const other = await makeMember();
		await turnOn();
		await turnOn(other, 'https://ntfy.sh/topic-of-the-other');
		messages = [];
		await low(other, 'Theirs');
		await run();
		expect(messages.map(({ topic }) => topic)).toEqual(['topic-of-the-other']);
		await setPushDetails(other, true, 'fr');
		await turnPushOff(other);
		expect(await rowOf()).toMatchObject({ details: false, locale: 'en' });
		expect(await rowOf(other)).toMatchObject({ addressEncrypted: null });
		expect(await sentKeys(other)).toEqual([]);
	});

	// On the real clock, which the action reads: a budget alert is this month's, a charge recent.
	it('leaves out what a change of settings brought up, not what was already waiting', async () => {
		await turnOn(member, ADDRESS, new Date());
		messages = [];
		await low(member, 'Waiting');
		await prisma.netWorthAccount.create({
			data: {
				userId: member,
				name: 'Above for now',
				type: 'checking',
				balanceCents: 9_000n,
				...EUR
			}
		});
		expect(await act('save', { lowBalance: '100', currency: 'EUR' })).toEqual({ saved: true });
		await setPushDetails(member, true, 'en');
		await pushAllNewAlerts({ fetchImpl });
		expect(bodies()).toEqual(['Low balance: Waiting']);
	});

	// #1739: on by default, so a page opened before the update must not turn it off by not knowing it.
	it('saves the unusual spending choice from the form, and keeps it when the form has none', async () => {
		const form = { largeCharge: '100', lowBalance: '50', currency: 'EUR' };
		const chosen = { ...form, unusual: 'on', unusualPercent: '50', unusualFrom: '75' };
		const shown = async () => {
			const event = requestEvent({ locals: { user: { id: member, baseCurrency: 'EUR' } } });
			return ((await load(event)) as { unusual: unknown }).unusual;
		};
		const seen = [await shown()];
		for (const fields of [chosen, form, { ...form, unusual: 'off' }]) {
			expect(await act('save', fields)).toEqual({ saved: true });
			seen.push(await shown());
		}
		expect(seen).toEqual([
			{ on: true, percent: '30', amount: '20.00' },
			{ on: true, percent: '50', amount: '75.00' },
			{ on: true, percent: '50', amount: '75.00' },
			{ on: false, percent: '30', amount: '20.00' }
		]);
		await act('save', chosen);
		expect(await act('save', { ...chosen, unusualFrom: '0' })).toMatchObject({
			status: 400,
			data: { errors: { unusualFrom: expect.stringContaining('above 0') } }
		});
		for (const wrong of [{ unusualPercent: '31' }, { unusualPercent: '' }])
			expect(await act('save', { ...chosen, ...wrong })).toMatchObject({ status: 400 });
		expect(await act('save', { ...form, unusual: 'on' })).toMatchObject({ status: 400 });
		expect(await shown()).toEqual({ on: true, percent: '50', amount: '75.00' });
	});

	it('sends one alert once when two servers run at the same moment', async () => {
		await turnOn();
		messages = [];
		await low(member, 'Everyday');
		await Promise.all([run(), run(), run()]);
		expect(bodies()).toEqual(['1 new alert']);
	});
});

describe('when it fails', () => {
	it('tries the same alerts again, and says so on the screen until one goes through', async () => {
		await turnOn();
		messages = [];
		await low(member, 'Everyday');
		answer = () => Promise.reject(new TypeError('fetch failed'));
		await run(1);
		expect(await readPushStatus(member, 'session')).toMatchObject({ state: 'failing' });
		answer = () => new Response('{}');
		await run(2);
		await run(3);
		expect(bodies()).toEqual(['1 new alert', '1 new alert']);
		expect(await readPushStatus(member, 'session')).toMatchObject({ state: 'working' });
	});

	// The old server answers late: what the new address was told already existed stays recorded.
	it('takes back only its own records when the address changed meanwhile', async () => {
		await turnOn();
		await low(member, 'Everyday');
		const other = 'https://ntfy.sh/another';
		answer = async () => {
			answer = () => new Response('{}');
			await turnOn(member, other, later(2));
			return new Response(null, { status: 500 });
		};
		await run(1);
		messages = [];
		await run(3);
		expect(messages).toEqual([]);
	});

	it('stops after too many failures in a row, until a test goes through', async () => {
		await turnOn();
		await low(member, 'Everyday');
		await prisma.alertPush.updateMany({
			where: { userId: member },
			data: { failures: PUSH_MAX_FAILURES - 1 }
		});
		answer = () => new Response(null, { status: 500 });
		await run(1);
		messages = [];
		await run(2);
		expect(messages).toEqual([]);
		expect(await readPushStatus(member, 'session')).toMatchObject({ state: 'stopped' });

		expect(await testPush(member, 'en', { fetchImpl })).toEqual({ refused: 'status' });
		answer = () => new Response('{}');
		expect(await testPush(member, 'en', { fetchImpl })).toBeNull();
		messages = [];
		await run(3);
		expect(bodies()).toEqual(['1 new alert']);
	});

	it('calls no server the operator has since removed, nor any once off', async () => {
		await turnOn();
		messages = [];
		await low(member, 'Everyday');
		env.BP_ALERT_PUSH_ORIGINS = 'https://ntfy.example.test';
		await run(1);
		expect(await testPush(member, 'en', { fetchImpl })).toEqual({ refused: 'address' });
		expect(await readPushStatus(member, 'session')).toMatchObject({ host: null, state: 'failing' });
		env.BP_ALERT_PUSH_ORIGINS = 'off';
		await run(2);
		expect(await readPushStatus(member, 'session')).toBeNull();
		expect(messages).toEqual([]);
	});

	// #1737: closed, nothing leaves and nothing counts as a failure; open again, the member does nothing.
	it('waits while the operator closes the service, then sends what is new', async () => {
		await turnOn();
		expect(await countPushMembers()).toEqual({ ntfy: 1, gotify: 0, apprise: 0 });
		messages = [];
		await low(member, 'Everyday');
		env.BP_ALERT_PUSH_ORIGINS = 'https://ntfy.sh,https://gotify.example.test';
		env.BP_ALERT_NTFY = 'off';
		await run(1);
		expect(await testPush(member, 'en', { fetchImpl })).toMatchObject({ refused: 'channel' });
		expect(await readPushStatus(member, 'session')).toMatchObject({
			service: 'ntfy',
			host: 'ntfy.sh',
			state: 'closed',
			services: ['gotify', 'apprise'],
			proposed: null
		});
		expect(await countPushMembers()).toEqual({ ntfy: 0, gotify: 0, apprise: 0 });
		expect((await rowOf())?.failures).toBe(0);
		expect(messages).toEqual([]);
		env.BP_ALERT_NTFY = 'on';
		await run(2);
		expect(messages).toEqual([]);
		await low(member, 'Savings');
		await run(3);
		expect(bodies()).toEqual(['1 new alert']);
	});

	// ntfy is the only server of a default install: closed, the member still reads why and can erase.
	it('keeps the card of a member whose only service is closed, and offers no setup to others', async () => {
		const other = await makeMember();
		await turnOn();
		env.BP_ALERT_NTFY = 'off';
		expect(await readPushStatus(member, 'session')).toMatchObject({
			state: 'closed',
			services: []
		});
		expect(await readPushStatus(other, 'session')).toBeNull();
	});

	it('does not count a member whose sending has already stopped', async () => {
		await turnOn();
		await prisma.alertPush.updateMany({ data: { failures: PUSH_MAX_FAILURES } });
		expect((await countPushMembers()).ntfy).toBe(0);
	});

	// The first member's address no longer decrypts; the second's alert still leaves.
	it('keeps one member’s failure from the next', async () => {
		const other = await makeMember();
		await turnOn();
		await turnOn(other, 'https://ntfy.sh/topic-of-the-other');
		await low(member, 'Mine');
		await low(other, 'Theirs');
		for (const broken of [member, other]) {
			await prisma.alertSent.deleteMany({});
			await prisma.alertPush.updateMany({ data: { failures: 0 } });
			const { addressEncrypted } = (await rowOf(broken))!;
			await prisma.alertPush.updateMany({
				where: { userId: broken },
				data: { addressEncrypted: 'not:a:secret' }
			});
			messages = [];
			await run();
			expect(messages).toHaveLength(1);
			await prisma.alertPush.updateMany({ where: { userId: broken }, data: { addressEncrypted } });
		}
	});
});

describe('while the member changes something', () => {
	/** Runs `change` once the runner has read the member's row and before it records anything. */
	async function during(change: () => Promise<unknown>) {
		const read = vi.spyOn(prisma.alertRead, 'findMany');
		read.mockImplementationOnce((async () => {
			await change();
			return [];
		}) as never);
		try {
			await run(1);
			expect(read).toHaveBeenCalled();
		} finally {
			read.mockRestore();
		}
	}

	it.each([
		['turned it off', () => turnPushOff(member)],
		['asked for no detail', () => setPushDetails(member, false, 'en')]
	])('sends nothing under what the member just %s', async (_, change) => {
		await turnOn();
		await setPushDetails(member, true, 'en');
		await low(member, 'Everyday');
		messages = [];
		await during(change);
		expect(messages).toEqual([]);
	});

	it('announces nothing old after a restore, whenever it lands, then what is new', async () => {
		await low(member, 'Everyday');
		await charge(member, 'Shop');
		await turnOn();
		const file = backupExportSchema.parse(
			JSON.parse(JSON.stringify(await buildBackupExport(member)))
		);
		// The export holds neither where alerts are sent nor what was.
		expect(JSON.stringify(file)).not.toMatch(/alertPush|alertSent|addressEncrypted/);
		messages = [];
		await during(() => restoreBackup(member, file));
		await run(2);
		await run(3);
		expect(messages).toEqual([]);
		await low(member, 'After');
		await run(4);
		expect(bodies()).toEqual(['1 new alert']);
	});
});

describe('a suspended member (#2032)', () => {
	const inTransaction = (change: (tx: TransactionClient) => Promise<unknown>) =>
		prisma.$transaction(change);

	it('is sent nothing, and on the return nothing that came up meanwhile', async () => {
		await turnOn();
		await run();
		messages = [];
		await inTransaction((tx) => suspendMember(tx, member));
		await low(member, 'Everyday');
		await run(2);
		// A second run: the first would record without sending, suspended or not.
		await low(member, 'Joint');
		await run(3);
		expect(messages).toEqual([]);

		await inTransaction((tx) => reactivateMember(tx, member));
		await run(4);
		expect(messages).toEqual([]);
		// Calibration: what comes up from then on is sent.
		await low(member, 'Savings');
		await run(5);
		expect(messages).toHaveLength(1);
	});

	it('suspended while a run is under way, is not sent what it had found', async () => {
		await turnOn();
		await run();
		messages = [];
		await low(member, 'Everyday');
		const row = await rowOf();
		await inTransaction((tx) => suspendMember(tx, member));
		// What the run compares before it sends anything.
		expect(
			await prisma.alertPush.count({ where: { userId: member, updatedAt: row!.updatedAt } })
		).toBe(0);
	});
});

import { env } from '$env/dynamic/private';
import type { Cookies } from '@sveltejs/kit';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import { hashPassword, hashSessionToken, SESSION_COOKIE } from '$lib/server/auth';
import { claimMailTest } from '$lib/server/auth/rateLimit';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { readMailServer } from '$lib/server/mail/server';
import {
	makeCertificate,
	readMail,
	startSmtpServer,
	type SmtpScript,
	type SmtpServer
} from '$lib/server/mail/smtpServer.testing';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions, load } from '../../../routes/settings/alerts/+page.server';
import { PUSH_MAX_FAILURES } from './channels';
import type { Commit } from './commit';
import { countMailMembers, MAIL_CODE_TRIES, readMailStatus, sendMailCode } from './mail';
import { pushAllNewAlerts, readSending, setPushDetails, turnPushOff, turnPushOn } from './push';
import { saveAlertSettings } from './settings';

/**
 * Alerts by mail (#1735) on a real engine and through a real SMTP exchange: only the server at the
 * other end is ours. See vitest.db.config.ts for how to run this.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}

const NOW = new Date('2026-12-16T12:00:00.000Z');
const HOUR = 3_600_000;
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
const EUR = { currency: 'EUR', exponent: 2 };
const PASSWORD = 'mail-smoke-password';
const SECRET = { [REAUTH_FIELDS.password]: PASSWORD };
const OTHER = 'elsewhere@example.test';
const SETTINGS = {
	BP_SMTP_HOST: '127.0.0.1',
	BP_SMTP_SECURITY: 'off',
	BP_SMTP_FROM: 'budget@example.test'
};

const certificate = makeCertificate();
let smtp: SmtpServer;
let passwordHash: string;
let member: { id: string; email: string };
let address = 0;
const createdUserIds: string[] = [];

async function serve(script: SmtpScript = {}): Promise<void> {
	await smtp?.close();
	smtp = await startSmtpServer(certificate, { offersStartTls: false, ...script });
	process.env.BP_SMTP_PORT = String(smtp.port);
}

/** What the mailbox shows. */
const mails = () => smtp.messages.map(readMail);
const lastCode = () => /\b\d{6}\b/.exec(mails().at(-1)!.text)![0];
const otherCode = (code: string) => (code === '000000' ? '000001' : '000000');

async function makeMember(): Promise<typeof member> {
	const user = await prisma.user.create({
		data: {
			email: `mail-${crypto.randomUUID()}@example.test`,
			passwordHash,
			baseCurrency: 'EUR'
		},
		select: { id: true, email: true }
	});
	createdUserIds.push(user.id);
	await saveAlertSettings(user.id, {
		consentExpiry: false,
		weeklyDigest: false,
		budgetLimit: false,
		largeCharge: null,
		lowBalance: '50',
		currency: 'EUR'
	});
	return { id: user.id, email: user.email };
}

const low = (userId: string, name: string) =>
	prisma.netWorthAccount.create({
		data: { userId, name, type: 'checking', balanceCents: 1234n, ...EUR },
		select: { id: true }
	});

/** The settings screen as `user`, from an address of its own. */
async function eventOf(user = member, fields: Record<string, string> = {}, revoked = false) {
	const token = crypto.randomUUID();
	const { id: sessionId } = await prisma.session.create({
		data: {
			userId: user.id,
			tokenHash: hashSessionToken(token),
			expiresAt: new Date(Date.now() + 24 * HOUR),
			revokedAt: revoked ? new Date() : null
		},
		select: { id: true }
	});
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return requestEvent({
		locals: { user: { ...user, sessionId, baseCurrency: 'EUR' } },
		cookies: {
			get: (cookie: string) => (cookie === SESSION_COOKIE ? token : undefined),
			set: () => {}
		} as unknown as Cookies,
		getClientAddress: () => `203.0.113.${address}`,
		request: new Request('http://localhost/settings/alerts', { method: 'POST', body })
	});
}

async function act(name: string, fields: Record<string, string> = {}, user = member) {
	const event = await eventOf(user, fields);
	return (actions as Record<string, (given: unknown) => unknown>)[name](event);
}

/** Turned on for the account's own address, as the screen does it. */
async function turnOn(user = member): Promise<void> {
	expect(await act('mailCode', {}, user)).toEqual({ codeSent: true });
	expect(await act('mailOn', { code: lastCode() }, user)).toEqual({ mailOn: true });
	smtp.messages.length = 0;
}

const run = (hours = 1, fetchImpl?: typeof fetch) =>
	pushAllNewAlerts({ now: later(hours), fetchImpl });
const rowOf = (user = member) => prisma.alertMail.findUnique({ where: { userId: user.id } });
const status = (user = member) => readMailStatus(user.id);
const settle = () =>
	prisma.loginAttempt.deleteMany({ where: { kind: { in: ['MAIL_TEST', 'MAIL_CODE'] } } });
const quarterPassed = () => prisma.loginAttempt.deleteMany({ where: { kind: 'MAIL_TEST' } });

beforeAll(async () => {
	passwordHash = await hashPassword(PASSWORD);
});

beforeEach(async () => {
	Object.assign(process.env, SETTINGS);
	delete process.env.BP_ALERT_MAIL;
	env.RATE_LIMIT_HASH_SECRET = 'b6'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'a7'.repeat(32);
	env.ORIGIN = 'https://budget.example.test';
	// The runner goes through every member, so another test's must not be there.
	await prisma.alertPush.deleteMany({});
	await prisma.alertMail.deleteMany({});
	await settle();
	address += 1;
	await serve();
	member = await makeMember();
});

afterEach(() => {
	vi.useRealTimers();
	for (const name of [...Object.keys(SETTINGS), 'BP_SMTP_PORT', 'BP_ALERT_MAIL'])
		delete process.env[name];
});

afterAll(async () => {
	await smtp.close();
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	await prisma.$disconnect();
});

describe('confirming an address', () => {
	it('sends a code to the address of the account, and nothing is on before it comes back', async () => {
		await low(member.id, 'Everyday');
		expect(await act('mailCode')).toEqual({ codeSent: true });
		expect(mails()).toEqual([
			{
				to: member.email,
				subject: m.alert_mail_code_subject({}, { locale: 'en' }),
				text: expect.stringContaining(lastCode()),
				html: expect.stringContaining(`>${lastCode()}</p>`)
			}
		]);
		expect(await status()).toEqual({
			state: 'off',
			address: null,
			pending: member.email
		});
		await run();
		expect(mails()).toHaveLength(1);

		expect(await act('mailOn', { code: lastCode() })).toEqual({ mailOn: true });
		expect(await status()).toEqual({
			state: 'working',
			address: member.email,
			pending: null
		});
		expect(
			await prisma.securityEvent.findMany({
				where: { userId: member.id },
				select: { kind: true }
			})
		).toMatchObject([{ kind: 'alert_push_enabled' }]);
	});

	it('takes the code as a person copies it, with spaces', async () => {
		await act('mailCode');
		const code = lastCode();
		expect(await act('mailOn', { code: ` ${code.slice(0, 3)} ${code.slice(3)} ` })).toEqual({
			mailOn: true
		});
	});

	it('keeps neither the code nor the pending address readable', async () => {
		await act('mailCode', { address: OTHER, ...SECRET });
		const stored = JSON.stringify(await rowOf());
		expect(stored).not.toContain(OTHER);
		expect(stored).not.toContain(lastCode());
	});

	it('takes a code once', async () => {
		await act('mailCode');
		const code = lastCode();
		await act('mailOn', { code });
		await act('mailOff');
		expect(await act('mailOn', { code })).toMatchObject({
			status: 400,
			data: { mailError: m.alert_mail_error_expired() }
		});
		expect(await rowOf()).toBeNull();
	});

	it('refuses the code after its ten minutes', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
		await act('mailCode');
		const code = lastCode();
		vi.advanceTimersByTime(10 * 60_000);
		expect(await act('mailOn', { code })).toMatchObject({
			data: { mailError: m.alert_mail_error_expired() }
		});
		expect(await status()).toMatchObject({ state: 'off', pending: null });
	});

	it('refuses the right code once enough wrong ones were typed, even all at once', async () => {
		await act('mailCode');
		const code = lastCode();
		expect(await act('mailOn', { code: 'abc' })).toMatchObject({
			data: { mailError: m.alert_mail_error_code() }
		});
		const wrong = await Promise.all(
			Array.from({ length: MAIL_CODE_TRIES }, () => act('mailOn', { code: otherCode(code) }))
		);
		expect(wrong).toHaveLength(5);
		expect(await act('mailOn', { code })).toMatchObject({
			data: { mailError: m.alert_mail_error_expired() }
		});
		expect((await rowOf())!.address).toBeNull();
	});

	it('takes only the last code sent', async () => {
		await act('mailCode');
		const first = lastCode();
		do await act('mailCode');
		while (lastCode() === first);
		expect(await act('mailOn', { code: first })).toMatchObject({ status: 400 });
		expect(await act('mailOn', { code: lastCode() })).toEqual({ mailOn: true });
	});

	// Its answer was lost, not the mail: the newest code is the one the member reads.
	it('takes the code of a mail that may have arrived', async () => {
		await act('mailCode');
		const first = lastCode();
		await serve({ answersLostAt: 'END' });
		expect(await act('mailCode')).toEqual({ codeSent: true });
		expect(lastCode()).not.toBe(first);
		expect(await act('mailOn', { code: lastCode() })).toEqual({ mailOn: true });
	});

	it('takes a first code asked for twice at once', async () => {
		expect(await Promise.all([act('mailCode'), act('mailCode')])).toEqual([
			{ codeSent: true },
			{ codeSent: true }
		]);
	});

	// The mail has left: a code that is not stored would be refused when typed.
	it('stores the code again when two first writes collide on the row', async () => {
		let collided = false;
		const commit: Commit = (change) => {
			if (collided) return prisma.$transaction(change);
			collided = true;
			return Promise.reject(Object.assign(new Error('unique violation'), { code: 'P2002' }));
		};
		const server = readMailServer()!;
		expect(await sendMailCode(server, member.id, member.email, 'en', commit)).toBe('sent');
		expect(await act('mailOn', { code: lastCode() })).toEqual({ mailOn: true });
	});

	it('takes a code for the member it was sent to and for nobody else', async () => {
		await act('mailCode');
		const other = await makeMember();
		expect(await act('mailOn', { code: lastCode() }, other)).toMatchObject({ status: 400 });
		expect(await rowOf(other)).toBeNull();
	});

	// A session alone could otherwise send the member's alerts to somebody else for good.
	it('asks for the password before it writes to another address than the account’s', async () => {
		expect(await act('mailCode', { address: OTHER })).toEqual({
			status: 400,
			data: { needsProofFor: OTHER }
		});
		expect(await act('mailCode', { address: OTHER, [REAUTH_FIELDS.password]: 'no' })).toEqual({
			status: 400,
			data: { mailError: m.reauth_error_password() }
		});
		expect(mails()).toEqual([]);
		expect(await rowOf()).toBeNull();
		expect(await act('mailCode', { address: ` ${OTHER} `, ...SECRET })).toEqual({
			codeSent: true
		});
		expect(mails()).toMatchObject([{ to: OTHER }]);
		expect(await act('mailCode', { address: member.email.toUpperCase() })).toEqual({
			codeSent: true
		});
	});

	it.each(['nothing', 'a@example.test,b@example.test', 'a@example.test\r\nBcc: b@example.test'])(
		'writes to nobody for %j',
		async (typed) => {
			expect(await act('mailCode', { address: typed, ...SECRET })).toEqual({
				status: 400,
				data: { mailError: m.alert_mail_error_address(), field: null }
			});
			expect(smtp.commands).toEqual([]);
		}
	);

	it('keeps the address in use until the new one is confirmed', async () => {
		await turnOn();
		await act('mailCode', { address: OTHER, ...SECRET });
		expect(await status()).toMatchObject({ address: member.email, pending: OTHER });
		await act('mailCancel');
		expect(await status()).toMatchObject({ address: member.email, pending: null });
		await act('mailCode', { address: OTHER, ...SECRET });
		await act('mailOn', { code: lastCode() });
		expect(await status()).toMatchObject({ address: OTHER, pending: null });
	});

	it('keeps nothing when the mail did not leave, and says which address was refused', async () => {
		await serve({ answers: { RCPT: '550 no such user' } });
		expect(await act('mailCode')).toEqual({
			status: 400,
			data: { mailError: m.alert_mail_error_recipient({ address: member.email }), field: null }
		});
		await serve({ answers: { MAIL: '550 not you' } });
		expect(await act('mailCode')).toMatchObject({
			data: { mailError: m.alert_mail_error_failed() }
		});
		expect(await rowOf()).toBeNull();
	});

	it('writes nothing for a session that ended while the mail was leaving', async () => {
		const event = await eventOf(member, {}, true);
		await expect(
			(actions as Record<string, (given: unknown) => unknown>).mailCode(event)
		).rejects.toBeDefined();
		expect(await rowOf()).toBeNull();
	});

	it('sends five mails a quarter of an hour, codes and tests together', async () => {
		await turnOn();
		for (let left = 0; left < 4; left++) expect(await act('mailTest')).toEqual({ tested: true });
		expect(await act('mailTest')).toMatchObject({ status: 429 });
		expect(await act('mailCode')).toMatchObject({ status: 429 });
		expect(mails()).toHaveLength(4);
	});

	it('sends ten codes a day, however long the member waits between them', async () => {
		for (let sent = 0; sent < 10; sent++) {
			expect(await act('mailCode')).toEqual({ codeSent: true });
			await quarterPassed();
		}
		expect(await act('mailCode')).toEqual({
			status: 429,
			data: { mailError: m.alert_mail_error_daily(), field: null }
		});
		expect(mails()).toHaveLength(10);
		await prisma.loginAttempt.updateMany({
			where: { kind: 'MAIL_CODE' },
			data: { createdAt: new Date(Date.now() - 23 * HOUR) }
		});
		// A wrong sign-in anywhere clears the old attempts, and must leave these.
		await claimMailTest('somebody-else', '203.0.113.250');
		await quarterPassed();
		expect(await act('mailCode')).toMatchObject({ status: 429 });
	});

	it('sends ten codes a day to one address, whoever asks', async () => {
		const askers = [member, await makeMember()];
		for (let sent = 0; sent < 10; sent++) {
			await act('mailCode', { address: OTHER, ...SECRET }, askers[sent % 2]);
			await quarterPassed();
		}
		expect(mails()).toHaveLength(10);
		const third = await makeMember();
		expect(await act('mailCode', { address: OTHER, ...SECRET }, third)).toMatchObject({
			status: 429
		});
		expect(await act('mailCode', {}, third)).toEqual({ codeSent: true });
	});
});

describe('what leaves', () => {
	it('is one mail with how many alerts are new, once each, and no older one', async () => {
		// Turning mail on skips the alerts of the clock's month, which must be the month of the runs.
		vi.useFakeTimers({ toFake: ['Date'], now: NOW });
		await low(member.id, 'Everyday');
		await turnOn();
		await run();
		expect(mails()).toEqual([]);
		await low(member.id, 'Savings');
		await low(member.id, 'Holidays');
		await run(2);
		await run(3);
		expect(mails()).toEqual([
			{
				to: member.email,
				subject: '2 new alerts',
				text: `2 new alerts\n\n-- \n${m.alert_mail_footer({}, { locale: 'en' })}`,
				html: expect.any(String)
			}
		]);
		expect(mails()[0].html).not.toMatch(/Savings|Holidays|12\.34|https:/);
	});

	it('names the alerts once asked to, with a link and no amount', async () => {
		await turnOn();
		await setPushDetails(member.id, true, 'en');
		await low(member.id, 'Savings');
		await run();
		expect(mails()).toMatchObject([{ subject: '1 new alert' }]);
		expect(mails()[0].text).toContain('Savings');
		expect(mails()[0].text).toContain('https://budget.example.test/alerts');
		expect(mails()[0].html).toContain('href="https://budget.example.test/alerts"');
		expect(mails()[0].html).toContain('Savings');
		for (const version of [mails()[0].text, mails()[0].html])
			expect(version).not.toContain('12.34');
	});

	// Who can read the messages there is another question for each address.
	it('asks for the names again for each address', async () => {
		await turnOn();
		await setPushDetails(member.id, true, 'en');
		await turnPushOn(
			member.id,
			'https://ntfy.sh/topic-of-the-member',
			'en',
			null,
			(change) => prisma.$transaction(change),
			{ fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch, now: NOW }
		);
		await setPushDetails(member.id, true, 'en');
		await act('mailCode', { address: OTHER, ...SECRET });
		await act('mailOn', { code: lastCode() });
		expect(await readSending(member.id, 'none', 'session')).toMatchObject({ details: false });
	});

	it('goes to each member for their own alerts only', async () => {
		const other = await makeMember();
		await turnOn();
		await turnOn(other);
		await low(other.id, 'Savings');
		await run();
		expect(mails()).toMatchObject([{ to: other.email }]);
	});

	it('goes beside another app, and one that fails repeats nothing on the other', async () => {
		let pushed = 0;
		const fetchImpl = (async () => {
			pushed += 1;
			return new Response('{}');
		}) as unknown as typeof fetch;
		await turnOn();
		await turnPushOn(
			member.id,
			'https://ntfy.sh/topic-of-the-member',
			'en',
			null,
			(change) => prisma.$transaction(change),
			{ fetchImpl, now: NOW }
		);
		pushed = 0;
		await low(member.id, 'Savings');
		await run(1, fetchImpl);
		expect([pushed, mails().length]).toEqual([1, 1]);

		await serve({ answers: { RCPT: '550 no' } });
		await low(member.id, 'Holidays');
		await run(2, fetchImpl);
		await run(3, fetchImpl);
		expect(pushed).toBe(2);

		// One of the two turned off, what was sent stays known for the other.
		await turnPushOff(member.id);
		await serve();
		await run(4);
		expect(mails()).toEqual([]);
	});

	it('announces nothing old after a restore', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		const backup = backupExportSchema.parse(
			JSON.parse(JSON.stringify(await buildBackupExport(member.id)))
		);
		expect(JSON.stringify(backup)).not.toContain('alertMail');
		await restoreBackup(member.id, backup);
		await run();
		expect(mails()).toEqual([]);
		expect(await status()).toMatchObject({ state: 'working' });
	});
});

describe('when it fails', () => {
	it('tries the same alerts again, and says so until one goes through', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		await serve({ answers: { RCPT: '451 later' } });
		await run();
		expect(await status()).toMatchObject({ state: 'failing' });
		await serve();
		await run(2);
		expect(mails()).toHaveLength(1);
		expect(await status()).toMatchObject({ state: 'working' });
	});

	// The server may have taken it before the line was cut: a second copy each hour is worse than none.
	it('does not repeat a mail that may have arrived', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		await serve({ hangsUpAt: 'END' });
		await run();
		expect(await status()).toMatchObject({ state: 'failing' });
		await serve();
		await run(2);
		expect(mails()).toEqual([]);
	});

	it.each<SmtpScript>([{ hangsUpAt: 'RCPT' }, { hangsUpAt: 'DATA' }])(
		'tries again a mail that never left, with a server that %o',
		async (script) => {
			await turnOn();
			await low(member.id, 'Savings');
			await serve(script);
			await run();
			await serve();
			await run(2);
			expect(mails()).toHaveLength(1);
		}
	);

	it('stops on an address that keeps refusing, until a test goes through', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		await prisma.alertMail.update({
			where: { userId: member.id },
			data: { failures: PUSH_MAX_FAILURES - 1 }
		});
		await serve({ answers: { RCPT: '550 gone' } });
		await run();
		expect(await status()).toMatchObject({ state: 'stopped' });
		expect(await countMailMembers()).toBe(0);
		await serve();
		await run(2);
		expect(smtp.commands).toEqual([]);
		expect(await act('mailTest')).toEqual({ tested: true });
		await run(3);
		expect(mails()).toHaveLength(2);
	});

	// The operator's own server being down is not the address's fault, and mending it is enough.
	it('never stops because the mail server itself does not work', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		await smtp.close();
		for (let hour = 1; hour < 4; hour++) await run(hour);
		expect((await rowOf())!.failures).toBe(1);
		for (const [at, answer] of [
			['MAIL', '451 later'],
			['GREETING', '554 no'],
			['END', '554 spam']
		]) {
			await serve({ answers: { [at]: answer } });
			await run(4);
		}
		expect((await rowOf())!.failures).toBe(1);
		await serve();
		await run(5);
		expect(mails()).toHaveLength(1);
	});
});

describe('turning it off', () => {
	it('forgets the address', async () => {
		await turnOn();
		await act('mailOff');
		expect(await rowOf()).toBeNull();
		await low(member.id, 'Savings');
		await run();
		expect(mails()).toEqual([]);
	});

	it('stops a message that was about to leave', async () => {
		await turnOn();
		await low(member.id, 'Savings');
		// Between the moment the run reads the address and the one it takes the alerts.
		const read = prisma.alertRead.findMany.bind(prisma.alertRead);
		const spy = vi.spyOn(prisma.alertRead, 'findMany').mockImplementationOnce((async (
			given: never
		) => {
			await act('mailOff');
			return read(given);
		}) as never);
		await run();
		expect(spy).toHaveBeenCalled();
		spy.mockRestore();
		expect(mails()).toEqual([]);
	});

	it('forgets an address that was never confirmed', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
		await act('mailCode');
		await pushAllNewAlerts();
		expect(await rowOf()).not.toBeNull();
		vi.advanceTimersByTime(10 * 60_000);
		await pushAllNewAlerts();
		expect(await rowOf()).toBeNull();
	});
});

describe('what the operator decides', () => {
	it.each([
		['no mail server', () => delete process.env.BP_SMTP_HOST],
		['the channel closed', () => (process.env.BP_ALERT_MAIL = 'off')]
	])('offers nothing with %s, and sends nothing', async (_, close) => {
		await turnOn();
		expect(await countMailMembers()).toBe(1);
		const other = await makeMember();
		close();
		expect(await status(other)).toBeNull();
		expect(await act('mailCode', {}, other)).toMatchObject({
			status: 403,
			data: { mailError: m.alert_mail_closed() }
		});
		expect(await status()).toMatchObject({ state: 'closed', address: member.email });
		await low(member.id, 'Savings');
		await run();
		Object.assign(process.env, SETTINGS);
		delete process.env.BP_ALERT_MAIL;
		await run(2);
		expect(mails()).toEqual([]);
		await low(member.id, 'Holidays');
		await run(3);
		expect(mails()).toHaveLength(1);
	});
});

it('shows the details choice once mail is on', async () => {
	const read = async () =>
		((await load((await eventOf()) as never)) as { sending: { details: boolean | null } }).sending
			.details;
	expect(await read()).toBeNull();
	await turnOn();
	expect(await read()).toBe(false);
});

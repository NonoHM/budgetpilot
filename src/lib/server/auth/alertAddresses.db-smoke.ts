import { randomUUID } from 'node:crypto';
import { env } from '$env/dynamic/private';
import type { Cookies } from '@sveltejs/kit';
import * as OTPAuth from 'otpauth';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NEW_TOTP_CODE_FIELD, REAUTH_FIELDS } from '$lib/domain/reauthFields';
import { hashPassword, hashSessionToken, SESSION_COOKIE } from '$lib/server/auth';
import { encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { turnMailOn } from '../alerts/push';
import * as settings from '../../../routes/settings/+page.server';
import * as forced from '../../../routes/force-password-change/+page.server';
import * as required from '../../../routes/two-factor-setup/+page.server';
import { setTemporaryPassword } from './temporaryPassword';
import { encryptTotpSecret, generateTotpSecretBase32 } from './totp';
import { resetTwoFactor } from './twoFactorReset';

/**
 * A new password, or a change of second factor, ends the alerts sent anywhere but to the account's
 * own mailbox (#1886), on a real engine and through the routes that change it. The command run on the server has its own spec.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database. Set DATABASE_URL to a throwaway one.');
}

const PASSWORD = 'alert-addresses-old-password';
const NEW_PASSWORD = 'alert-addresses-new-password';
const EARLIER = new Date('2026-12-01T00:00:00.000Z');
const created: string[] = [];
let passwordHash: string;
let calls = 0;

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	passwordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

type Mail = 'own' | 'other' | 'pending' | 'own, another pending';

async function seedMember({ push = false, mail }: { push?: boolean; mail?: Mail } = {}) {
	const email = `alert-addresses-${randomUUID()}@example.test`;
	const { id } = await prisma.user.create({ data: { email, passwordHash }, select: { id: true } });
	created.push(id);
	await prisma.alertPush.create({
		data: {
			userId: id,
			addressEncrypted: push ? encryptSecret('https://ntfy.sh/topic-of-the-member') : null,
			topicSeed: 'seed',
			details: false,
			locale: 'en',
			primed: true,
			failures: 0,
			updatedAt: EARLIER
		}
	});
	if (mail) {
		const waits = mail.includes('pending');
		await prisma.alertMail.create({
			data: {
				userId: id,
				address: mail.startsWith('own') ? email : mail === 'other' ? 'other@example.test' : null,
				failures: 0,
				codeTries: 0,
				...(waits && {
					pendingEncrypted: encryptSecret('{"address":"other@example.test","code":"123456"}'),
					codeExpiresAt: new Date(Date.now() + 600_000)
				})
			}
		});
	}
	return { id, email };
}
type Member = Awaited<ReturnType<typeof seedMember>>;

/** Where alerts go, a code still waiting, and what the member's activity says. */
async function stateOf({ id, email }: Member) {
	const [push, mail, events] = await Promise.all([
		prisma.alertPush.findUniqueOrThrow({ where: { userId: id } }),
		prisma.alertMail.findUnique({ where: { userId: id } }),
		prisma.securityEvent.findMany({ where: { userId: id }, select: { kind: true } })
	]);
	return {
		push: push.addressEncrypted !== null,
		mail: mail?.address === email ? 'own' : (mail?.address ?? null),
		waiting: Boolean(mail?.pendingEncrypted),
		events: events.map(({ kind }) => kind).sort()
	};
}

async function eventOf(
	member: Member,
	forcePasswordChange: boolean,
	fields: Record<string, string> = {}
) {
	const token = randomUUID();
	const { id: sessionId } = await prisma.session.create({
		data: {
			userId: member.id,
			tokenHash: hashSessionToken(token),
			expiresAt: new Date(Date.now() + 86_400_000)
		},
		select: { id: true }
	});
	const body = new FormData();
	body.set(REAUTH_FIELDS.password, PASSWORD);
	body.set('newPassword', NEW_PASSWORD);
	body.set('confirmPassword', NEW_PASSWORD);
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	calls += 1;
	return requestEvent({
		locals: { user: { ...member, sessionId, baseCurrency: 'EUR', forcePasswordChange } },
		cookies: {
			get: (cookie: string) => (cookie === SESSION_COOKIE ? token : undefined),
			set: () => {}
		} as unknown as Cookies,
		getClientAddress: () => `203.0.113.${calls}`,
		request: new Request('http://localhost/settings', { method: 'POST', body })
	});
}

const changePassword = async (member: Member) =>
	(settings.actions.changePassword as (event: unknown) => Promise<unknown>)(
		await eventOf(member, false)
	);
const reset = (member: Member) =>
	prisma.$transaction((tx) =>
		setTemporaryPassword(
			tx,
			member.id,
			{ passwordHash, expiresAt: new Date(Date.now() + 86_400_000) },
			'password_reset_by_admin'
		)
	);
const forcedPage = async (member: Member) =>
	(forced.load as (event: unknown) => Promise<unknown>)(await eventOf(member, true));

const codeOf = (secret: string) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

/** Every way a member changes their second factor, with what its form posts. */
const FACTOR_CHANGES = {
	two_factor_enabled: async (member: Member) => {
		const secretBase32 = generateTotpSecretBase32();
		const fields = { secretBase32, [REAUTH_FIELDS.code]: codeOf(secretBase32) };
		return (settings.actions.confirmTotpSetup as (event: unknown) => Promise<unknown>)(
			await eventOf(member, false, fields)
		);
	},
	two_factor_replaced: async (member: Member) => {
		const [secretBase32, current] = [generateTotpSecretBase32(), await turnFactorOn(member)];
		const fields = {
			secretBase32,
			[NEW_TOTP_CODE_FIELD]: codeOf(secretBase32),
			[REAUTH_FIELDS.code]: codeOf(current)
		};
		return (settings.actions.replaceTotp as (event: unknown) => Promise<unknown>)(
			await eventOf(member, false, fields)
		);
	},
	two_factor_disabled: async (member: Member) => {
		const fields = { [REAUTH_FIELDS.code]: codeOf(await turnFactorOn(member)) };
		return (settings.actions.disableTotp as (event: unknown) => Promise<unknown>)(
			await eventOf(member, false, fields)
		);
	}
};

async function turnFactorOn({ id }: Member) {
	const secret = generateTotpSecretBase32();
	await prisma.user.update({
		where: { id },
		data: {
			totpEnabled: true,
			totpEnabledAt: EARLIER,
			totpSecretEncrypted: encryptTotpSecret(secret)
		}
	});
	return secret;
}

const CHANGED = 'password_changed';
const ERASED = 'alert_address_erased';

describe('a member who changes their password', () => {
	it.each([
		['the address of another app', { push: true }],
		['a mailbox that is not the account’s', { mail: 'other' }],
		['both', { push: true, mail: 'other' }]
	] as const)('no longer sends alerts to %s, and is told', async (_, ways) => {
		const member = await seedMember(ways);
		const bystander = await seedMember({ push: true, mail: 'other' });

		expect(await changePassword(member)).toMatchObject({ alertAddressErased: true });

		expect(await stateOf(member)).toEqual({
			push: false,
			mail: null,
			waiting: false,
			events: [ERASED, CHANGED]
		});
		expect(await stateOf(bystander)).toEqual({
			push: true,
			mail: 'other@example.test',
			waiting: false,
			events: []
		});
	});

	// A run that read the member before the change records its alerts against this date, and sends
	// nothing once it has moved (`claim` in `alerts/push.ts`).
	it('stops a run already under way', async () => {
		const member = await seedMember({ mail: 'other' });
		await changePassword(member);
		const { updatedAt } = await prisma.alertPush.findUniqueOrThrow({
			where: { userId: member.id }
		});
		expect(updatedAt.getTime()).toBeGreaterThan(EARLIER.getTime());
	});

	// In two tabs of one session, which the change does not end. PostgreSQL alone could miss it: a delete
	// that waited for the other side judges only the row it had found (contradiction pass).
	it('leaves none confirmed in the same instant', async () => {
		const member = await seedMember({ mail: 'pending' });
		await prisma.alertPush.delete({ where: { userId: member.id } });
		let written = () => {};
		const confirmed = new Promise<void>((done) => (written = done));
		const confirming = turnMailOn(member.id, '123456', 'en', null, (change) =>
			prisma.$transaction(async (tx) => {
				const result = await change(tx);
				written();
				await new Promise((done) => setTimeout(done, 1500));
				return result;
			})
		);
		await confirmed;
		expect(await changePassword(member)).toMatchObject({ alertAddressErased: true });
		expect(await confirming).toBeNull();
		expect(await prisma.alertMail.count({ where: { userId: member.id } })).toBe(0);
	});

	it('is never proposed the topic that was in use', async () => {
		const member = await seedMember({ push: true });
		await changePassword(member);
		const row = await prisma.alertPush.findUniqueOrThrow({ where: { userId: member.id } });
		expect(row.topicSeed).toMatch(/^[0-9a-f]{32}$/);
	});

	it('keeps the mailbox of the account, and drops only the code another one waits for', async () => {
		const member = await seedMember({ mail: 'own, another pending' });
		expect(await changePassword(member)).toMatchObject({ alertAddressErased: false });
		expect(await stateOf(member)).toEqual({
			push: false,
			mail: 'own',
			waiting: false,
			events: [CHANGED]
		});
	});

	// MariaDB's collation finds the two equal.
	it('loses a mailbox that only looks like the account’s', async () => {
		const member = await seedMember({ mail: 'own' });
		const email = member.email.replace('addresses', 'addrésses');
		await prisma.user.update({ where: { id: member.id }, data: { email } });
		expect(await changePassword(member)).toMatchObject({ alertAddressErased: true });
		expect(await prisma.alertMail.count({ where: { userId: member.id } })).toBe(0);
	});

	it('is told nothing when only a code was waiting, which is dropped', async () => {
		const member = await seedMember({ mail: 'pending' });
		expect(await changePassword(member)).toMatchObject({ alertAddressErased: false });
		expect(await prisma.alertMail.count({ where: { userId: member.id } })).toBe(0);
	});

	it('hears of it before, only when there is one', async () => {
		const page = async (ways: Parameters<typeof seedMember>[0]) => {
			const event = await eventOf(await seedMember(ways), false);
			return (settings.load as (event: unknown) => Promise<unknown>)({
				...event,
				url: new URL('http://localhost/settings?view=account')
			});
		};
		expect(await page({ push: true })).toMatchObject({ otherAlertAddress: true });
		expect(await page({ mail: 'other' })).toMatchObject({ otherAlertAddress: true });
		expect(await page({ mail: 'own' })).toMatchObject({ otherAlertAddress: false });
	});
});

describe('a password reset by somebody else', () => {
	it('erases the address at once, and the member reads it when choosing a new password', async () => {
		const member = await seedMember({ push: true, mail: 'other' });
		await reset(member);
		expect(await stateOf(member)).toEqual({
			push: false,
			mail: null,
			waiting: false,
			events: [ERASED, 'password_reset_by_admin']
		});
		expect(await forcedPage(member)).toMatchObject({ alertAddressErased: true });
		// The temporary password was lost and a second one given: the notice is still owed.
		await reset(member);
		expect(await forcedPage(member)).toMatchObject({ alertAddressErased: true });
	});

	it('says nothing of an address the member’s own earlier change had erased', async () => {
		const member = await seedMember({ push: true });
		await changePassword(member);
		// The two rows of one change can share their millisecond; the id then decides, in either order.
		const at = { occurredAt: new Date() };
		await prisma.securityEvent.updateMany({ where: { userId: member.id }, data: at });
		await prisma.securityEvent.updateMany({
			where: { userId: member.id, kind: ERASED },
			data: { id: `zz-${member.id}` }
		});
		await reset(member);
		expect(await forcedPage(member)).toMatchObject({ alertAddressErased: false });
	});

	it('is finished by the forced change, for an address an earlier version left', async () => {
		const member = await seedMember({ push: true });
		await expect(
			(forced.actions.default as (event: unknown) => Promise<unknown>)(await eventOf(member, true))
		).rejects.toMatchObject({ status: 303 });
		expect(await stateOf(member)).toEqual({
			push: false,
			mail: null,
			waiting: false,
			events: [ERASED, CHANGED]
		});
	});
});

// The owner's ruling of 2026-12-30: like the sessions and the access tokens, on both changes.
describe('a member who changes their second factor', () => {
	const kinds = Object.keys(FACTOR_CHANGES) as (keyof typeof FACTOR_CHANGES)[];

	it.each(kinds)('%s: no longer sends alerts elsewhere, and is told', async (kind) => {
		const member = await seedMember({ push: true, mail: 'other' });
		const bystander = await seedMember({ push: true, mail: 'other' });

		expect(await FACTOR_CHANGES[kind](member)).toMatchObject({ alertAddressErased: true });

		expect(await stateOf(member)).toEqual({
			push: false,
			mail: null,
			waiting: false,
			events: [ERASED, kind]
		});
		expect(await stateOf(bystander)).toMatchObject({ push: true, mail: 'other@example.test' });
	});

	it.each(kinds)('%s: keeps the mailbox of the account, and says nothing', async (kind) => {
		const member = await seedMember({ mail: 'own' });
		expect(await FACTOR_CHANGES[kind](member)).toMatchObject({ alertAddressErased: false });
		expect(await stateOf(member)).toMatchObject({ mail: 'own', events: [kind] });
	});

	it('is told on the page that requires two-factor, before and after', async () => {
		const member = await seedMember({ push: true });
		const secretBase32 = generateTotpSecretBase32();
		const code = codeOf(secretBase32);
		const event = await eventOf(member, false, { secretBase32, [REAUTH_FIELDS.code]: code });
		vi.stubEnv('BP_REQUIRE_TWO_FACTOR', 'everyone');
		try {
			expect(await (required.load as (event: unknown) => Promise<unknown>)(event)).toMatchObject({
				endsAlerts: true
			});
			expect(
				await (required.actions.default as (event: unknown) => Promise<unknown>)(event)
			).toMatchObject({ alertAddressErased: true });
		} finally {
			vi.unstubAllEnvs();
		}
		expect(await stateOf(member)).toMatchObject({ push: false });
	});

	it('loses them too when it is removed on the server', async () => {
		const member = await seedMember({ push: true, mail: 'other' });
		await turnFactorOn(member);
		expect(await prisma.$transaction((tx) => resetTwoFactor(tx, member.id))).toBe(true);
		expect(await stateOf(member)).toEqual({
			push: false,
			mail: null,
			waiting: false,
			events: [ERASED, 'two_factor_reset_on_server']
		});
	});

	it('is not told of that one at a later password reset, once alerts were set up again', async () => {
		const member = await seedMember({ push: true });
		await turnFactorOn(member);
		await prisma.$transaction((tx) => resetTwoFactor(tx, member.id));
		await prisma.securityEvent.updateMany({
			where: { userId: member.id },
			data: { occurredAt: EARLIER }
		});
		// Set up again since, then stopped by the member.
		await prisma.securityEvent.create({
			data: { userId: member.id, kind: 'alert_push_enabled', occurredAt: new Date() }
		});
		await reset(member);
		expect(await forcedPage(member)).toMatchObject({ alertAddressErased: false });
	});

	it('keeps them when the server finds it off already', async () => {
		const member = await seedMember({ push: true });
		expect(await prisma.$transaction((tx) => resetTwoFactor(tx, member.id))).toBe(false);
		expect(await stateOf(member)).toMatchObject({ push: true, events: [] });
	});
});

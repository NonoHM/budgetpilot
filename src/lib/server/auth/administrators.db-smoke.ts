import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isHttpError, isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { createSession, hashPassword, readSessionUser, SESSION_COOKIE } from '$lib/server/auth';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { prisma } from '$lib/server/db';
import { EVENT } from '$lib/server/logging/names';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import { DEFAULT_PDF_STYLE } from '$lib/pdf/style';
import { refreshStoredSettings } from '$lib/server/instance/settings';
import * as m from '$lib/paraglide/messages';
import { requestEvent } from '$lib/testing/requestEvent';
import { isLastAdministrator, UNCLAIMED } from '$lib/server/auth/administrators';
import { lockMember } from '$lib/server/database/lockMember';
import { createInvitation } from '$lib/server/auth/invitations';
import { actions as adminActions } from '../../../routes/admin/+page.server';
import { actions as invitationActions } from '../../../routes/admin/invitations/+page.server';
import { actions as pdfActions } from '../../../routes/admin/pdf/+page.server';
import { actions as panelActions } from '../../../routes/admin/settings/[[category=adminSettings]]/+page.server';
import { actions as registerActions } from '../../../routes/register/+page.server';
import { actions as settingsActions } from '../../../routes/settings/+page.server';

/**
 * #438 and #1045 against a real engine: an instance that has members never loses its last
 * administrator, whichever door is used and whoever else is using one at the same moment. Every test
 * drives the real route actions and reads the rows, since a fake would decide both what an engine's
 * collation finds and what a concurrent transaction sees.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const written = vi.hoisted(() => ({ events: [] as { event: string; attributes: object }[] }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: { event: string; attributes: object }) => void written.events.push(event)
}));

/** The first thing a deletion does after the check on the administrators: a place to step in. */
const beforeDeletion = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>) }));
vi.mock('$lib/server/receipts/removals', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/receipts/removals')>();
	return {
		...real,
		queueReceiptFiles: async (...args: Parameters<typeof real.queueReceiptFiles>) => {
			await beforeDeletion.run?.();
			return real.queueReceiptFiles(...args);
		}
	};
});

const PASSWORD = 'administrators-smoke-password';
/** The races are run this many times: one round can miss the overlap. */
const ROUNDS = 8;
let passwordHash: string;
/** Random, since the limits on sign-ups outlive a run. */
const address = () => `10.${[...crypto.getRandomValues(new Uint8Array(3))].join('.')}`;

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	env.ORIGIN = 'http://localhost';
	passwordHash = await hashPassword(PASSWORD);
	// « Alone » is about every account there is, and other files leave made-up ones behind.
	for (const domain of ['@budgetpilot.invalid', '@example.test']) {
		const user = { email: { endsWith: domain } };
		// A split transaction goes before its categories, or PostgreSQL refuses.
		await prisma.transaction.deleteMany({ where: { user } });
		await prisma.user.deleteMany({ where: user });
	}
});

afterEach(async () => {
	await removeEveryone();
	await prisma.invitation.deleteMany();
	beforeDeletion.run = null;
	written.events.length = 0;
});

const removeEveryone = () =>
	prisma.user.deleteMany({ where: { email: { startsWith: 'administrators-' } } });

interface Person {
	id: string;
	token: string;
}

const freshEmail = () => `administrators-${crypto.randomUUID()}@budgetpilot.invalid`;

async function person(role: 'ADMIN' | 'USER'): Promise<Person> {
	const { id } = await prisma.user.create({
		data: {
			email: freshEmail(),
			passwordHash,
			role
		},
		select: { id: true }
	});
	let token = '';
	const cookies = { get: () => undefined, set: (_: string, value: string) => (token = value) };
	await createSession(id, cookies as unknown as Cookies, null);
	return { id, token };
}

const roleOf = async (id: string) =>
	(await prisma.user.findUnique({ where: { id }, select: { role: true } }))?.role ?? null;

/** The administrators somebody can sign in as: SQLite's placeholder account is none. */
const administrators = () =>
	prisma.user.count({ where: { role: 'ADMIN', passwordHash: { not: UNCLAIMED } } });

/** What the action answered, in one word a test can compare. */
async function answerOf(run: () => unknown): Promise<unknown> {
	try {
		const answer = (await run()) as { status?: number; data?: object } | undefined;
		return answer?.status ? { status: answer.status, ...answer.data } : answer;
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		if (isHttpError(thrown)) return { error: thrown.status };
		throw thrown;
	}
}

/** One request, its session resolved first as the hook does, so two can overlap. */
async function request(
	actions: object,
	action: string,
	{ token }: Person,
	fields: Record<string, string>
): Promise<() => Promise<unknown>> {
	const user = await readSessionUser(token);
	const body = new FormData();
	body.set(REAUTH_FIELDS.password, PASSWORD);
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const event = requestEvent({
		cookies: {
			get: (name: string) => (name === SESSION_COOKIE ? token : undefined),
			set: () => {},
			delete: () => {}
		} as unknown as Cookies,
		getClientAddress: address,
		request: new Request('http://localhost/admin', { method: 'POST', body }),
		locals: { user }
	});
	return () => answerOf(() => (actions as Record<string, (e: unknown) => unknown>)[action](event));
}

/** Somebody without an account signing up, through an invitation link or on an open instance. */
function signUp(token?: string): () => Promise<unknown> {
	const url = new URL(`http://localhost/register${token ? `?invite=${token}` : ''}`);
	const body = new FormData();
	body.set('email', freshEmail());
	body.set('password', 'a-long-enough-password');
	const event = requestEvent({
		url,
		cookies: { get: () => undefined, set: () => {}, delete: () => {} } as unknown as Cookies,
		getClientAddress: address,
		request: new Request(url, { method: 'POST', body })
	});
	return () => answerOf(() => (registerActions.default as (e: unknown) => unknown)(event));
}

/** For a request nothing overlaps. */
const now = async (prepared: Promise<() => Promise<unknown>>) => (await prepared)();

const setRole = (by: Person, targetUserId: string, role: string) =>
	request(adminActions, 'setRole', by, { targetUserId, role });
const deleteUser = (by: Person, targetUserId: string) =>
	request(adminActions, 'deleteUser', by, { targetUserId });
const resetPassword = (by: Person, targetUserId: string) =>
	request(adminActions, 'resetPassword', by, { targetUserId });
const leave = (who: Person) =>
	request(settingsActions, 'deleteAccount', who, {
		confirmation: m.settings_delete_confirmation_phrase()
	});

const adminLines = () => written.events.filter(({ event }) => event === EVENT.authzAdmin);

describe('the last administrator of an instance that has members', () => {
	it('starts with none but the ones it makes, or every figure below is about another file', async () => {
		expect(await administrators()).toBe(0);
	});

	it('cannot delete their own account', async () => {
		const [admin] = [await person('ADMIN'), await person('USER')];

		const answer = await now(leave(admin));

		expect.soft(await administrators()).toBe(1);
		expect.soft(answer).toEqual({ status: 400, deleteError: m.settings_error_last_admin() });
		// Refused inside the commit, so the session it had claimed is still the member's.
		expect.soft(await readSessionUser(admin.token)).not.toBeNull();
	});

	it('can, once another is named', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];
		await now(setRole(admin, member.id, 'ADMIN'));
		// The change replaced the token it came with.
		const again = { ...admin, token: await freshToken(admin.id) };

		expect(await now(leave(again))).toEqual({ redirect: '/login' });
		expect(await roleOf(admin.id)).toBeNull();
		expect(await roleOf(member.id)).toBe('ADMIN');
	});

	it('can when nobody else is left: the next sign-up is then the first account again', async () => {
		const admin = await person('ADMIN');
		// Calibration: another file's leftover member would make the refusal the right answer.
		expect(
			await prisma.user.count({
				where: { id: { not: admin.id }, passwordHash: { not: UNCLAIMED } }
			})
		).toBe(0);

		expect(await now(leave(admin))).toEqual({ redirect: '/login' });
		expect(await roleOf(admin.id)).toBeNull();
	});
});

/** An account that an invitation opens is a member's, so it needs an administrator to be there. */
describe('an invitation and the only administrator, alone on the instance', () => {
	const people = () => prisma.user.count({ where: { email: { startsWith: 'administrators-' } } });

	it('ends with them: nobody joins an instance that has no administrator', async () => {
		const admin = await person('ADMIN');
		const { token } = await createInvitation(admin.id, null);
		expect(await now(leave(admin))).toEqual({ redirect: '/login' });
		// Or it would work again once the next first account is there.
		expect(await prisma.invitation.count({ where: { revokedAt: null } })).toBe(0);

		expect(await signUp(token)()).toEqual({
			status: 410,
			error: m.register_error_invitation_invalid()
		});
		expect(await people()).toBe(0);
	});

	it('made while they leave, ends too', async () => {
		const admin = await person('ADMIN');
		const late: Promise<unknown>[] = [];
		// Between the two halves of the departure, from another device. MySQL makes it wait, then fail.
		let wait = () => Promise.resolve();
		if (resolveDatabaseProvider(process.env) === 'postgresql')
			wait = async () => void (await createInvitation(admin.id, null));
		beforeDeletion.run = () => {
			late.push(wait());
			return late[0];
		};
		expect(await now(leave(admin))).toEqual({ redirect: '/login' });
		expect(late).toHaveLength(1);
		expect(await prisma.invitation.count({ where: { revokedAt: null } })).toBe(0);
	});

	it('opens no account where members have no administrator, and neither does an open instance', async () => {
		const [admin] = [await person('ADMIN'), await person('USER')];
		const { token } = await createInvitation(admin.id, null);
		// As an older version could leave it.
		await prisma.user.delete({ where: { id: admin.id } });

		expect(await signUp(token)()).toEqual({
			status: 410,
			error: m.register_error_invitation_invalid()
		});
		env.REGISTRATION_MODE = 'open';
		try {
			expect(await signUp()()).toMatchObject({
				status: 409,
				error: m.register_error_unavailable()
			});
		} finally {
			delete env.REGISTRATION_MODE;
		}
		expect(await people()).toBe(1);
	});

	it('used while they leave: both stay, or neither', async () => {
		const ends: string[] = [];
		for (let round = 0; round < ROUNDS; round += 1) {
			const admin = await person('ADMIN');
			const { token } = await createInvitation(admin.id, null);
			const leaving = await leave(admin);
			await Promise.all([leaving(), signUp(token)()]);
			ends.push(`${await administrators()} of ${await people()}`);
			await removeEveryone();
		}
		expect(ends.filter((end) => end !== '1 of 2' && end !== '0 of 0')).toEqual([]);
	}, 60_000);
});

describe('giving and taking back the role', () => {
	it('names an administrator, who keeps the role until another takes it back', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];

		expect(await now(setRole(admin, member.id, 'ADMIN'))).toEqual({
			roleSuccess: m.admin_role_success()
		});
		expect(await roleOf(member.id)).toBe('ADMIN');
		// The session the member already had carries the new role on its next request (v5.0.0-8.3.2).
		expect((await readSessionUser(member.token))?.role).toBe('ADMIN');

		const other = await person('ADMIN');
		await now(setRole(other, member.id, 'USER'));
		expect((await readSessionUser(member.token))?.role).toBe('USER');
		expect(adminLines()).toMatchObject([
			{ attributes: { 'budgetpilot.admin.action': 'grant_admin' } },
			{ attributes: { 'budgetpilot.admin.action': 'revoke_admin' } }
		]);
	});

	it('sent twice, changes and logs once', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];
		await now(setRole(admin, member.id, 'ADMIN'));
		const again = { ...admin, token: await freshToken(admin.id) };

		expect(await now(setRole(again, member.id, 'ADMIN'))).toEqual({
			roleSuccess: m.admin_role_success()
		});
		expect(await roleOf(member.id)).toBe('ADMIN');
		expect(adminLines()).toHaveLength(1);
	});

	it('refuses a role that does not exist, and an account that does not', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];

		expect(await now(setRole(admin, member.id, 'OWNER'))).toEqual({
			status: 400,
			roleError: m.admin_error_invalid_user()
		});
		expect(await now(setRole(admin, 'no-such-account', 'ADMIN'))).toEqual({
			status: 404,
			roleError: m.admin_error_user_not_found()
		});
		expect(await roleOf(member.id)).toBe('USER');
	});

	it('says so when the account is gone by the time it commits', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];
		const second = { ...admin, token: await freshToken(admin.id) };
		const name = await setRole(admin, member.id, 'ADMIN');
		const remove = await deleteUser(second, member.id);
		const third = { ...admin, token: await freshToken(admin.id) };
		const reset = await resetPassword(third, member.id);
		await prisma.user.delete({ where: { id: member.id } });
		// The action's own first read still finds it: it left between that read and the commit.
		const { findUnique } = prisma.user;
		const stillRead = vi
			.spyOn(prisma.user, 'findUnique')
			.mockImplementation(((args: Parameters<typeof findUnique>[0]) =>
				args.where.id === member.id
					? Promise.resolve({ id: member.id, email: 'gone@budgetpilot.invalid' })
					: findUnique(args)) as never);
		const answers = [await name(), await remove(), await reset()];
		stillRead.mockRestore();

		expect(answers).toEqual([
			{ status: 404, roleError: m.admin_error_user_not_found() },
			{ status: 404, deleteError: m.admin_error_user_not_found() },
			{ status: 404, resetError: m.admin_error_user_not_found() }
		]);
		expect(adminLines()).toEqual([]);
	});

	it('is refused to a member', async () => {
		const [member, other] = [await person('USER'), await person('USER')];
		expect(await now(setRole(member, member.id, 'ADMIN'))).toEqual({ error: 403 });
		expect(await now(setRole(member, other.id, 'ADMIN'))).toEqual({ error: 403 });
		expect(await administrators()).toBe(0);
	});

	it('asks for the password', async () => {
		const [admin, member] = [await person('ADMIN'), await person('USER')];
		const fields = { targetUserId: member.id, role: 'ADMIN', [REAUTH_FIELDS.password]: 'wrong' };
		expect(await now(request(adminActions, 'setRole', admin, fields))).toMatchObject({
			status: 400,
			roleError: expect.any(String)
		});
		expect(await roleOf(member.id)).toBe('USER');
	});
});

async function freshToken(userId: string): Promise<string> {
	let token = '';
	const cookies = { get: () => undefined, set: (_: string, value: string) => (token = value) };
	await createSession(userId, cookies as unknown as Cookies, null);
	return token;
}

/**
 * #1045. MariaDB and MySQL find a row whatever the capitals of its id and the spaces after it, so the
 * account found, not the id posted, says whether it is the administrator's own. The other two engines
 * find nothing under those spellings.
 */
describe("the administrator's own account, however its id is spelled", () => {
	const SPELLINGS: [string, (id: string) => string][] = [
		['as it is', (id) => id],
		['in capitals', (id) => id.toUpperCase()],
		['with a trailing space', (id) => `${id} `]
	];
	const folds = resolveDatabaseProvider(process.env) === 'mysql';

	for (const [name, spelled] of SPELLINGS) {
		const found = folds || name === 'as it is';
		const refusal = (key: string, own: string) =>
			found ? { status: 400, [key]: own } : { status: 404, [key]: m.admin_error_user_not_found() };

		it(`${name}: is not deleted, reset or demoted`, async () => {
			// Another administrator, so the rule on the last one is not what answers.
			const [admin] = [await person('ADMIN'), await person('ADMIN')];
			const before = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });

			expect
				.soft(await now(resetPassword(admin, spelled(admin.id))))
				.toEqual(refusal('resetError', m.admin_error_self_reset()));
			expect
				.soft(await now(setRole(admin, spelled(admin.id), 'USER')))
				.toEqual(refusal('roleError', m.admin_error_self_role()));
			expect
				.soft(await now(deleteUser(admin, spelled(admin.id))))
				.toEqual(refusal('deleteError', m.admin_error_self_delete()));
			const after = await prisma.user.findUnique({ where: { id: admin.id } });
			expect.soft(after?.passwordHash).toBe(before.passwordHash);
			expect.soft(after?.role).toBe('ADMIN');
		});
	}
});

/** Each pair overlaps: both sessions are resolved before either action runs. */
describe('two administrators at the same moment', () => {
	const RACES: [string, (one: Person, two: Person) => Promise<(() => Promise<unknown>)[]>][] = [
		[
			'demote each other',
			async (one, two) => [await setRole(one, two.id, 'USER'), await setRole(two, one.id, 'USER')]
		],
		[
			'delete each other',
			async (one, two) => [await deleteUser(one, two.id), await deleteUser(two, one.id)]
		],
		['delete their own accounts', async (one, two) => [await leave(one), await leave(two)]],
		[
			'one demotes the other on a device and leaves from a second one',
			async (one, two) => [
				await setRole(one, two.id, 'USER'),
				await leave({ ...one, token: await freshToken(one.id) })
			]
		],
		[
			'one leaves while the other deletes that account',
			async (one, two) => [await leave(one), await deleteUser(two, one.id)]
		]
	];

	for (const [name, race] of RACES) {
		it(`${name}: one is left`, async () => {
			const left: number[] = [];
			for (let round = 0; round < ROUNDS; round += 1) {
				const [one, two] = [await person('ADMIN'), await person('ADMIN'), await person('USER')];
				const runs = await race(one, two);
				await Promise.all(runs.map((run) => run()));
				left.push(await administrators());
				await removeEveryone();
			}
			expect(left).toEqual(Array(ROUNDS).fill(1));
		}, 60_000);
	}

	it('the one who lost the role before the commit changes nothing', async () => {
		const [one, two, three] = [await person('ADMIN'), await person('ADMIN'), await person('ADMIN')];
		const demote = await setRole(two, three.id, 'USER');
		const remove = await deleteUser(two, three.id);
		const reset = await resetPassword(two, three.id);
		await prisma.user.update({ where: { id: two.id }, data: { role: 'USER' } });

		expect(await demote()).toEqual({ error: 403 });
		expect(await remove()).toEqual({ error: 403 });
		expect(await reset()).toEqual({ error: 403 });
		expect(await roleOf(three.id)).toBe('ADMIN');
		expect(await roleOf(one.id)).toBe('ADMIN');
	});
});

/**
 * The role is read when a request arrives, and its body may take minutes to follow: whoever sends it
 * slowly acts long after the role, or the session, was taken from them.
 */
describe('a request whose body ends after its sender lost the right to it', () => {
	const style = JSON.stringify(DEFAULT_PDF_STYLE);
	type Act = (by: Person, invitationId: string, other: string) => Promise<() => Promise<unknown>>;
	const ACTIONS: [string, Act][] = [
		['createInvitation', (by) => request(invitationActions, 'createInvitation', by, {})],
		[
			'revokeInvitation',
			(by, invitationId) => request(invitationActions, 'revokeInvitation', by, { invitationId })
		],
		[
			'saveSecuritySetting',
			(by) =>
				request(panelActions, 'saveSecuritySetting', by, {
					name: 'REGISTRATION_MODE',
					value: 'open'
				})
		],
		[
			'saveInstanceSetting',
			(by) =>
				request(panelActions, 'saveInstanceSetting', by, {
					name: 'BP_EXCHANGE_RATES',
					value: 'off'
				})
		],
		['liftInferenceHalt', (by) => request(panelActions, 'liftInferenceHalt', by, {})],
		['the instance style of the PDF', (by) => request(pdfActions, 'save', by, { style })],
		[
			'the account of somebody else',
			(by) =>
				request(registerActions, 'default', by, {
					email: freshEmail(),
					password: 'a-long-enough-password'
				})
		],
		['setRole', (by, _, other) => setRole(by, other, 'USER')]
	];

	const traces = async (other: string) => ({
		role: await roleOf(other),
		people: await prisma.user.count(),
		open: await prisma.invitation.count({ where: { revokedAt: null } }),
		settings: await prisma.instanceSetting.count(),
		halts: await prisma.inferenceHalt.count(),
		styles: await prisma.pdfStyle.count()
	});

	afterEach(async () => {
		await prisma.inferenceHalt.deleteMany();
		await prisma.instanceSetting.deleteMany();
		await prisma.pdfStyle.deleteMany();
		await refreshStoredSettings();
	});

	const LOSSES: [string, (two: Person) => Promise<unknown>][] = [
		['the role', ({ id }) => prisma.user.update({ where: { id }, data: { role: 'USER' } })],
		['the session', ({ id }) => prisma.session.deleteMany({ where: { userId: id } })]
	];

	for (const [lost, lose] of LOSSES) {
		it.each(ACTIONS)(`%s changes nothing without ${lost}`, async (_, act) => {
			const [one, two] = [await person('ADMIN'), await person('ADMIN')];
			const { id } = await createInvitation(one.id, null);
			await prisma.inferenceHalt.create({
				data: { id: 1, haltedAt: new Date(), haltedById: one.id }
			});
			const before = await traces(one.id);
			const run = await act(two, id, one.id);
			await lose(two);

			const answer = await run();
			expect(await traces(one.id)).toEqual(before);
			expect(answer).toSatisfy(
				(a: { error?: number; redirect?: string; status?: number }) =>
					a.error === 403 || a.redirect !== undefined || a.status === 400
			);
			if (lost === 'the role') {
				expect(written.events.map(({ event }) => event)).toContain(EVENT.authzFail);
			}
		});
	}

	it.each(ACTIONS)('calibration: %s changes something with both', async (_, act) => {
		const [one, two] = [await person('ADMIN'), await person('ADMIN')];
		const { id } = await createInvitation(one.id, null);
		await prisma.inferenceHalt.create({
			data: { id: 1, haltedAt: new Date(), haltedById: one.id }
		});
		const before = await traces(one.id);
		await (
			await act(two, id, one.id)
		)();
		expect(await traces(one.id)).not.toEqual(before);
	});
});

it('what the screen says follows who is there', async () => {
	const admin = await person('ADMIN');
	expect(await isLastAdministrator(admin.id)).toBe(false);
	const member = await person('USER');
	expect(await isLastAdministrator(admin.id)).toBe(true);
	expect(await now(setRole(admin, member.id, 'ADMIN'))).toMatchObject({
		roleSuccess: expect.any(String)
	});
	expect(await isLastAdministrator(admin.id)).toBe(false);
});

/** A restore holds its member's row for as long as it lasts, far longer than these would wait. */
it.skipIf(resolveDatabaseProvider(process.env) === 'sqlite')(
	'nobody waits for the long write of a member they do not concern',
	async () => {
		const admin = await person('ADMIN');
		const [member, other, busy] = [
			await person('USER'),
			await person('USER'),
			await person('USER')
		];
		const { token } = await createInvitation(admin.id, null);
		let held = () => {};
		const holding = new Promise<void>((done) => (held = done));
		let release = () => {};
		const released = new Promise<void>((done) => (release = done));
		const restore = prisma.$transaction(
			async (tx) => {
				await lockMember(tx, busy.id);
				held();
				await released;
			},
			{ timeout: 30_000 }
		);
		await holding;
		const answers = await Promise.race([
			(async () => [
				await now(setRole(admin, member.id, 'ADMIN')),
				await signUp(token)(),
				await now(leave(other)),
				await now(leave({ ...admin, token: await freshToken(admin.id) }))
			])(),
			// Well past the four actions on a loaded runner (over 4 s seen), well short of the 30 s held.
			new Promise((done) => setTimeout(() => done('waited'), 15_000))
		]).finally(release);
		await restore;
		expect(answers).toEqual([
			{ roleSuccess: m.admin_role_success() },
			{ redirect: '/' },
			{ redirect: '/login' },
			{ redirect: '/login' }
		]);
	},
	40_000
);

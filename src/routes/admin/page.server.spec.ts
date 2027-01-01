import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';

// SvelteKit 3 exports `env` as a read-only module namespace, so a test cannot assign a
// secret to it. A mutable copy of the real values, seen by the code under test too (#1336).
vi.mock('$env/dynamic/private', async (importOriginal) => ({
	env: { ...(await importOriginal<typeof import('$env/dynamic/private')>()).env }
}));

const tx = vi.hoisted(() => ({
	session: {
		// Live still: `auth/administrators.db-smoke.ts` ends it.
		count: vi.fn(async () => 1),
		deleteMany: vi.fn()
	},
	pendingMfaChallenge: {
		deleteMany: vi.fn(async () => ({ count: 0 }))
	},
	personalAccessToken: {
		updateMany: vi.fn(async () => ({ count: 0 }))
	},
	apiDeletion: {
		deleteMany: vi.fn(async () => ({ count: 0 }))
	},
	transaction: {
		deleteMany: vi.fn()
	},
	inferenceHalt: {
		deleteMany: vi.fn(async () => ({ count: 1 }))
	},
	// The consents a deletion withdraws are `banking/sync/withdrawnConsent.db-smoke.ts`'s: none here.
	bankConnection: {
		findMany: vi.fn(async () => [])
	},
	instanceSetting: {
		findUnique: vi.fn(async () => null),
		updateMany: vi.fn(async () => ({ count: 0 })),
		create: vi.fn()
	},
	securityEvent: {
		create: vi.fn()
	},
	// What a suspension also ends: `auth/suspension.db-smoke.ts`'s, on an engine.
	invitation: { updateMany: vi.fn(async () => ({ count: 0 })) },
	alertPush: { updateMany: vi.fn(async () => ({ count: 0 })) },
	user: {
		findUniqueOrThrow: vi.fn(async () => ({ id: 'user-b' })),
		delete: vi.fn(),
		update: vi.fn(),
		// The role changed, and the lock before it: `auth/administrators.db-smoke.ts`'s, on an engine.
		updateMany: vi.fn(async (_: { where: object; data: object }) => ({ count: 1 }))
	}
}));

const db = vi.hoisted(() => ({
	prisma: {
		user: {
			findUnique: vi.fn(),
			// The step a valid code records (#818): accepted. The engine's answer is
			// `totpSingleUse.db-smoke.ts`'s; here the re-authentication's outcome is what is tested.
			updateMany: vi.fn(async () => ({ count: 1 }))
		},
		// The halt's read for the page (#986); its writes are on `tx`, its engine answers in
		// `ai/inferenceHalt.db-smoke.ts`.
		inferenceHalt: {
			findUnique: vi.fn(async () => null)
		},
		instanceSetting: {
			findMany: vi.fn(async () => [])
		},
		// Read for the time left on an access confirmation: none here.
		session: {
			findFirst: vi.fn(async () => null)
		},
		$transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
	}
}));
const invitations = vi.hoisted(() => ({
	createInvitation: vi.fn(),
	revokeInvitation: vi.fn(),
	readInvitationFilter: vi.fn(() => 'the filter'),
	listPendingInvitations: vi.fn()
}));
/** What the lists hold and in which order is `auth/adminLists.db-smoke.ts`'s, on a real engine. */
const members = vi.hoisted(() => ({
	readMemberFilter: vi.fn(() => 'the filter'),
	listMembers: vi.fn()
}));
vi.mock('$lib/server/auth/members', () => members);

// The shared re-auth limiter, mocked as in settings/page.server.spec.ts: these specs cover the
// ORCHESTRATION of the two gated admin actions, and the limiter's SQL is rateLimit.spec.ts's.
const rateLimit = vi.hoisted(() => ({
	isReauthRateLimited: vi.fn(async () => false),
	recordReauthAttempt: vi.fn(async () => {}),
	claimMailTest: vi.fn(async (): Promise<{ counter: string } | null> => null)
}));
const mail = vi.hoisted(() => ({
	sendMail: vi.fn(async (): Promise<{ outcome: string; reply?: number }> => ({ outcome: 'sent' }))
}));
vi.mock('$lib/server/mail/send', () => mail);
// What a change would end is `instance/settings`' own subject, on tables this fake does not have.
vi.mock('$lib/server/instance/settings', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/instance/settings')>()),
	readSettingLosses: vi.fn(async () => ({}))
}));

/** The files a deletion leaves behind are `receipts.db-smoke.ts`'s subject, on a real engine. */
const { cancelAssistant } = vi.hoisted(() => ({ cancelAssistant: vi.fn() }));
vi.mock('$lib/server/assistant/answer', () => ({ cancelAssistant }));
vi.mock('$lib/server/receipts/removals', () => ({
	queueReceiptFiles: vi.fn(),
	flushReceiptRemovals: vi.fn()
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));
// The access tokens an ending of the sessions revokes are asserted in `sessionRotation.db-smoke.ts`;
// this fake has no such table either.
vi.mock('$lib/server/auth/accessTokens', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/accessTokens')>()),
	countLiveAccessTokens: async () => 0
}));
// What a new password does to the alert addresses is `alertAddresses.db-smoke.ts`'s.
vi.mock('$lib/server/auth/alertAddresses', () => ({
	eraseOtherAlertAddresses: async () => false
}));
vi.mock('$lib/server/database/lockMember', () => ({ lockMember: async () => true }));

// #1192: the member's security rows are asserted against a real engine in
// `securityEvents.db-smoke.ts`; this fake has no such table, so the writer is stubbed here.
vi.mock('$lib/server/auth/securityEvents', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/securityEvents')>()),
	recordSecurityEvent: vi.fn(async () => {}),
	isNewBrowser: vi.fn(async () => false),
	noteFailedSignIn: vi.fn(),
	pruneSecurityEvents: vi.fn(async () => {}),
	readSecurityActivity: vi.fn(async () => ({ rows: [], retentionDays: 180 }))
}));
vi.mock('$lib/server/auth/invitations', () => invitations);
// The L4a block reads the authorization lines; every line this module writes lands here.
vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
}));
vi.mock('$lib/server/auth/rateLimit', () => rateLimit);
// The commit rotates the ADMIN's session token in the same transaction (#249). The rotation is
// `sessionRotation.db-smoke.ts`'s, against a real engine, where both actions are driven through this
// route. Here the commit runs the change on the fake transaction and rotates nothing.
vi.mock('$lib/server/auth', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/auth')>();
	type Change = (client: typeof tx) => Promise<unknown>;
	return {
		...real,
		commitWithRotatedToken: vi.fn(async (_user: unknown, _cookies: unknown, change: Change) =>
			db.prisma.$transaction(change)
		)
	};
});
// The helper runs for real; the spy only exposes the REASON it decided, which no response carries.
vi.mock('$lib/server/auth/reauth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/auth/reauth')>();
	return { ...actual, reauthenticate: vi.fn(actual.reauthenticate) };
});

const { hashPassword } = await import('$lib/server/auth');
const { refuseNewPassword } = await import('$lib/server/auth/passwordPolicy');
const { actions: memberActions, load } = await import('./+page.server');
const { actions: invitationActions, load: loadInvitations } =
	await import('./invitations/+page.server');
const { actions: settingsActions, load: loadSettings } =
	await import('./settings/[[category=adminSettings]]/+page.server');
/** Every screen of /admin: every action below is an administrator's, whichever page posts it. */
const actions = { ...memberActions, ...invitationActions, ...settingsActions };
const reauth = await import('$lib/server/auth/reauth');
const { ATTRIBUTE: A, EVENT: E } = await import('$lib/server/logging/names');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
const { commitWithRotatedToken } = await import('$lib/server/auth');
const m = await import('$lib/paraglide/messages');

const ADMIN = {
	id: 'admin-a',
	email: 'admin@example.test',
	role: 'ADMIN',
	forcePasswordChange: false,
	sessionId: 'session-a'
};
const USER = {
	id: 'user-a',
	email: 'user-a@example.test',
	role: 'USER',
	forcePasswordChange: false,
	sessionId: 'session-a'
};

/** The ADMIN's own password: #229 re-authenticates the admin, never the target. */
const ADMIN_PASSWORD = 'mot-de-passe-administrateur';
const adminPasswordHash = await hashPassword(ADMIN_PASSWORD);

/**
 * `findUnique` answers two different reads on these actions: the helper's read of the admin, and
 * the action's read of the target. Routed by the id asked for, so neither can be satisfied by the
 * other's fixture.
 */
function accountsAre(target: Record<string, unknown> | null) {
	db.prisma.user.findUnique.mockImplementation((async ({ where }: { where: { id: string } }) =>
		where.id === ADMIN.id
			? {
					id: ADMIN.id,
					passwordHash: adminPasswordHash,
					totpEnabled: false,
					totpSecretEncrypted: null
				}
			: target) as never);
}

describe('/admin load', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('rejette un utilisateur non-admin avec un 403', async () => {
		expect.assertions(1);

		await expect(
			(load as unknown as (event: { locals: { user: typeof USER }; url: URL }) => Promise<unknown>)(
				{
					locals: { user: USER },
					url: new URL('http://localhost/admin')
				}
			)
		).rejects.toMatchObject({ status: 403 });
	});

	// The address of the settings before they had pages (#1878), in bookmarks and in older docs.
	it('leads the old address of the settings to their pages, and a member nowhere', async () => {
		const open = (user: typeof ADMIN | typeof USER) =>
			(load as unknown as (event: unknown) => Promise<unknown>)({
				locals: { user },
				url: new URL('http://localhost/admin?view=settings')
			});
		await expect(open(ADMIN)).rejects.toMatchObject({ status: 307, location: '/admin/settings' });
		await expect(open(USER)).rejects.toMatchObject({ status: 403 });
		await expect(
			(loadSettings as unknown as (event: unknown) => Promise<unknown>)({ locals: { user: USER } })
		).rejects.toMatchObject({ status: 403 });
	});

	it('rejette un utilisateur non connecté avec une redirection /login', async () => {
		expect.assertions(1);

		await expect(
			(load as unknown as (event: { locals: { user: null }; url: URL }) => Promise<unknown>)({
				locals: { user: null },
				url: new URL('http://localhost/admin')
			})
		).rejects.toMatchObject({ status: 303, location: '/login' });
	});

	it('gives the page asked for, and who is reading it', async () => {
		accountsAre(null);
		const listed = { members: [{ id: 'user-a' }], paging: { page: 3 } };
		members.listMembers.mockResolvedValue(listed);

		const url = new URL('http://localhost/admin?q=paul&page=3');
		const result = await load({ locals: { user: ADMIN }, url } as never);

		expect(result).toEqual({
			currentUserId: 'admin-a',
			reauthAsksCode: false,
			temporaryPasswordHours: 24,
			...listed
		});
		expect(members.readMemberFilter).toHaveBeenCalledWith(url.searchParams);
		expect(members.listMembers).toHaveBeenCalledWith('the filter', '3');
	});
});

describe('/admin/invitations load', () => {
	const open = (user: typeof ADMIN | typeof USER) =>
		(loadInvitations as unknown as (event: unknown) => Promise<unknown>)({
			locals: { user },
			url: new URL('http://localhost/admin/invitations?state=expired&page=2')
		});
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('refuses a member with 403 and reads nothing', async () => {
		await expect(open(USER)).rejects.toMatchObject({ status: 403 });
		expect(invitations.listPendingInvitations).not.toHaveBeenCalled();
	});

	it('gives an administrator the page asked for', async () => {
		const listed = { invitations: [], paging: { page: 2 } };
		invitations.listPendingInvitations.mockResolvedValue(listed);
		expect(await open(ADMIN)).toEqual(listed);
		expect(invitations.listPendingInvitations).toHaveBeenCalledWith('the filter', '2');
	});
});

describe('/admin action deleteUser', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('rejette un utilisateur non-admin (garde indépendante de load)', async () => {
		expect.assertions(1);

		await expect(runDeleteUser({ targetUserId: 'user-b' }, USER)).rejects.toMatchObject({
			status: 403
		});
	});

	it("bloque l'auto-suppression avec un message explicite renvoyant vers Paramètres, sans toucher la DB", async () => {
		expect.assertions(3);

		const result = await runDeleteUser(
			{ targetUserId: ADMIN.id, currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.status).toBe(400);
		expect(result.data.deleteError).toMatch(/Paramètres/);
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	// MySQL and MariaDB find a row whatever the capitals of its id: what is compared is the row (#1045).
	it('refuses the own account under another spelling of its id', async () => {
		accountsAre({ id: ADMIN.id });

		const result = await runDeleteUser(
			{ targetUserId: `${ADMIN.id.toUpperCase()} `, currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.status).toBe(400);
		expect(result.data.deleteError).toBe(m.admin_error_self_delete());
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it("renvoie 404 si l'utilisateur cible n'existe pas", async () => {
		expect.assertions(2);

		accountsAre(null);

		const result = await runDeleteUser(
			{ targetUserId: 'inconnu', currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.status).toBe(404);
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it("supprime les sessions puis le compte de l'utilisateur cible", async () => {
		expect.assertions(5);

		accountsAre({ id: 'user-b' });
		tx.session.deleteMany.mockResolvedValue({ count: 1 });
		tx.transaction.deleteMany.mockResolvedValue({ count: 3 });
		tx.user.delete.mockResolvedValue({ id: 'user-b' });

		const result = await runDeleteUser(
			{ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-b' } });
		expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: 'user-b' } });
		expect(result).toEqual({ deleteSuccess: expect.any(String) });

		// Transactions BEFORE the user, and the ORDER is the assertion rather than the call.
		// Deleting a user cascades into Category and Transaction in whatever order the engine
		// picks, and TransactionSplit is RESTRICT on Category — so on PostgreSQL the bare
		// `user.delete` fails outright for anyone who has ever split a transaction. Measured on
		// three engines in transactions/splits.db-smoke.ts; pinned here so the line cannot be
		// removed as redundant.
		expect(tx.transaction.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-b' } });
		expect(tx.transaction.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
			tx.user.delete.mock.invocationCallOrder[0]
		);
	});
});

describe('/admin action resetPassword', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('rejette un utilisateur non-admin (garde indépendante de load)', async () => {
		expect.assertions(1);

		await expect(runResetPassword({ targetUserId: 'user-b' }, USER)).rejects.toMatchObject({
			status: 403
		});
	});

	it("renvoie 404 si l'utilisateur cible n'existe pas", async () => {
		expect.assertions(2);

		accountsAre(null);

		const result = await runResetPassword(
			{ targetUserId: 'inconnu', currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.status).toBe(404);
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it("bloque l'auto-réinitialisation avec un message explicite renvoyant vers Paramètres, sans toucher la DB", async () => {
		expect.assertions(3);

		const result = await runResetPassword(
			{ targetUserId: ADMIN.id, currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.status).toBe(400);
		expect(result.data.resetError).toMatch(/Paramètres/);
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it('réinitialise le mot de passe : passwordHash bcrypt stocké en DB (jamais le mot de passe en clair), forcePasswordChange activé, sessions révoquées, mot de passe en clair renvoyé une seule fois', async () => {
		expect.assertions(9);

		accountsAre({ id: 'user-b', email: 'user-b@example.test' });
		tx.user.update.mockResolvedValue({ id: 'user-b' });
		tx.session.deleteMany.mockResolvedValue({ count: 3 });
		const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const result = await runResetPassword(
			{ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		expect(result.resetTargetUserId).toBe('user-b');
		expect(result.resetTargetEmail).toBe('user-b@example.test');
		expect(typeof result.temporaryPassword).toBe('string');
		expect(
			refuseNewPassword(String(result.temporaryPassword), { email: 'user-b@example.test' })
		).toBeNull();

		const updateArgs = tx.user.update.mock.calls[0][0];
		expect(updateArgs.where).toEqual({ id: 'user-b' });
		expect(updateArgs.data.passwordHash).toMatch(/^\$2[aby]\$/);
		expect(updateArgs.data.passwordHash).not.toBe(result.temporaryPassword);
		expect(updateArgs.data.forcePasswordChange).toBe(true);
		expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-b' } });

		consoleLogSpy.mockRestore();
		consoleWarnSpy.mockRestore();
		consoleErrorSpy.mockRestore();
	});

	it('ne logge jamais le mot de passe temporaire en clair sur la console', async () => {
		expect.assertions(1);

		accountsAre({ id: 'user-b', email: 'user-b@example.test' });
		tx.user.update.mockResolvedValue({ id: 'user-b' });
		tx.session.deleteMany.mockResolvedValue({ count: 0 });
		const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const result = await runResetPassword(
			{ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD },
			ADMIN
		);

		const allLoggedArgs = [
			...consoleLogSpy.mock.calls,
			...consoleWarnSpy.mock.calls,
			...consoleErrorSpy.mock.calls
		]
			.flat()
			.map((arg) => JSON.stringify(arg))
			.join('\n');

		expect(allLoggedArgs).not.toContain(result.temporaryPassword);

		consoleLogSpy.mockRestore();
		consoleWarnSpy.mockRestore();
		consoleErrorSpy.mockRestore();
	});
});

// Pinned for every test in the file: `$env/dynamic/private` loads the developer's `.env` here, and
// CI has none, so an invitation test would pass or refuse depending on the machine (#1147).
const originalOrigin = env.ORIGIN;
beforeEach(() => {
	env.ORIGIN = 'https://budget.example.test';
});
afterEach(() => {
	env.ORIGIN = originalOrigin;
});

describe('/admin action createInvitation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('rejette un utilisateur non-admin', async () => {
		expect.assertions(1);

		await expect(runCreateInvitation({}, USER)).rejects.toMatchObject({ status: 403 });
	});

	it('crée un lien générique (email vide) et retourne une URL contenant /register?invite=', async () => {
		expect.assertions(4);

		invitations.createInvitation.mockResolvedValue({
			id: 'invite-a',
			token: 'the-raw-token',
			email: null,
			expiresAt: new Date('2026-07-11T00:00:00.000Z')
		});

		const result = await runCreateInvitation({}, ADMIN);

		expect(invitations.createInvitation).toHaveBeenCalledWith('admin-a', null, tx);
		expect(result.inviteUrl).toContain('/register?invite=the-raw-token');
		expect(result.inviteEmail).toBeNull();
		expect(result.inviteExpiresAt).toBe('2026-07-11T00:00:00.000Z');
	});

	it('crée une invitation nominative avec un email valide', async () => {
		expect.assertions(1);

		invitations.createInvitation.mockResolvedValue({
			id: 'invite-b',
			token: 'tok',
			email: 'cible@example.test',
			expiresAt: new Date()
		});

		await runCreateInvitation({ email: 'Cible@Example.TEST' }, ADMIN);

		expect(invitations.createInvitation).toHaveBeenCalledWith('admin-a', 'cible@example.test', tx);
	});

	it('rejette un email invalide sans appeler createInvitation', async () => {
		expect.assertions(2);

		const result = await runCreateInvitation({ email: 'pas-un-email' }, ADMIN);

		expect(result.status).toBe(400);
		expect(invitations.createInvitation).not.toHaveBeenCalled();
	});

	// #1147: the link carries the token, so its origin is the configured one. With ORIGIN unset,
	// adapter-node builds request.url from the Host header; the request here arrives as evil.test.
	describe('the origin of the link', () => {
		beforeEach(() => {
			invitations.createInvitation.mockResolvedValue({
				id: 'invite-c',
				token: 'the-raw-token',
				email: null,
				expiresAt: new Date('2026-07-11T00:00:00.000Z')
			});
		});

		it('is the configured ORIGIN, not the host the request arrived with', async () => {
			expect.assertions(1);
			env.ORIGIN = 'https://budget.example.test';

			const result = await invokeAction('createInvitation', {}, ADMIN, 'http://evil.test/admin');

			expect(result.inviteUrl).toBe('https://budget.example.test/register?invite=the-raw-token');
		});

		// The credentials are what separates "the origin" from "the value as written": `new URL` drops
		// a base's path on its own, but carries its user:password into the link.
		it('keeps only the origin of an ORIGIN written with credentials, a path and spaces', async () => {
			expect.assertions(1);
			env.ORIGIN = ' https://admin:secret@budget.example.test/some/path/ ';

			const result = await invokeAction('createInvitation', {}, ADMIN, 'http://evil.test/admin');

			expect(result.inviteUrl).toBe('https://budget.example.test/register?invite=the-raw-token');
		});

		// Unset is the `node build` case. Empty and invalid values reach this code only under `vite
		// dev` and `preview`: adapter-node's parse_origin refuses them at boot.
		for (const [label, value] of [
			['unset', undefined],
			['empty', '  '],
			['not http(s)', 'ftp://budget.example.test'],
			['not a URL', 'budget.example.test']
		] as const) {
			it(`refuses before creating anything when ORIGIN is ${label}`, async () => {
				expect.assertions(3);
				if (value === undefined) Reflect.deleteProperty(env, 'ORIGIN');
				else env.ORIGIN = value;

				const result = await invokeAction('createInvitation', {}, ADMIN, 'http://evil.test/admin');

				expect(invitations.createInvitation).not.toHaveBeenCalled();
				expect(result.inviteUrl).toBeUndefined();
				expect({ status: result.status, reason: result.data?.inviteError }).toEqual({
					status: 503,
					reason: m.admin_error_invite_origin_unset()
				});
			});
		}
	});
});

describe('/admin action revokeInvitation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('rejette un utilisateur non-admin', async () => {
		expect.assertions(1);

		await expect(runRevokeInvitation({ invitationId: 'invite-a' }, USER)).rejects.toMatchObject({
			status: 403
		});
	});

	it('révoque une invitation existante', async () => {
		expect.assertions(1);

		invitations.revokeInvitation.mockResolvedValue(true);

		const result = await runRevokeInvitation({ invitationId: 'invite-a' }, ADMIN);

		expect(result.revokeInviteSuccess).toEqual(expect.any(String));
	});

	it("renvoie 404 si l'invitation est introuvable ou déjà consommée/révoquée", async () => {
		expect.assertions(1);

		invitations.revokeInvitation.mockResolvedValue(false);

		const result = await runRevokeInvitation({ invitationId: 'invite-b' }, ADMIN);

		expect(result.status).toBe(404);
	});
});

/**
 * #229: the admin's two actions on ANOTHER account, through the real action, with every refusal
 * reason. The admin here has a second factor, so all four reasons are reachable; the target's
 * secrets are never asked for, and a test below proves the helper read the ADMIN's row.
 *
 * Same four observations as the settings block (reason, one sentence, no write, attempt counted
 * only for a wrong factor), and the same calibration that makes « no write » able to fail.
 */
describe('#229: the admin re-authenticates before acting on another account', () => {
	type AdminReauthAction =
		| 'setRole'
		| 'deleteUser'
		| 'resetPassword'
		| 'suspendUser'
		| 'reactivateUser'
		| 'endSessions'
		| 'liftInferenceHalt'
		| 'saveSecuritySetting';
	const ACTIONS: AdminReauthAction[] = [
		'deleteUser',
		'resetPassword',
		'setRole',
		'suspendUser',
		'reactivateUser',
		'endSessions',
		'liftInferenceHalt',
		'saveSecuritySetting'
	];
	/** What the settings and the role need beside the secrets; the others ignore it. */
	const SETTING = { name: 'BP_PASSWORD_MIN_LENGTH', value: '15', role: 'ADMIN' };
	const REASONS = ['wrong-password', 'missing-password', 'missing-totp', 'wrong-totp'] as const;
	const ROWS = ACTIONS.flatMap((action) => REASONS.map((reason) => [action, reason]));
	const ERROR_KEY = {
		setRole: 'roleError',
		deleteUser: 'deleteError',
		resetPassword: 'resetError',
		suspendUser: 'accessError',
		reactivateUser: 'accessError',
		endSessions: 'accessError',
		liftInferenceHalt: 'haltError',
		saveSecuritySetting: 'settingError'
	} as const;

	let secret = '';
	let secretEncrypted = '';

	async function totpCode(offsetSteps = 0): Promise<string> {
		const OTPAuth = await import('otpauth');
		return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({
			timestamp: Date.now() + offsetSteps * 30_000
		});
	}

	async function credentials(
		reason: 'right' | (typeof REASONS)[number]
	): Promise<Record<string, string>> {
		switch (reason) {
			case 'right':
				return { currentPassword: ADMIN_PASSWORD, code: await totpCode() };
			case 'wrong-password':
				return { currentPassword: 'pas-le-bon', code: await totpCode() };
			case 'missing-password':
				return { code: await totpCode() };
			case 'missing-totp':
				return { currentPassword: ADMIN_PASSWORD };
			case 'wrong-totp':
				return { currentPassword: ADMIN_PASSWORD, code: await totpCode(10) };
		}
	}

	function writes() {
		return [
			tx.user.delete,
			tx.user.update,
			tx.user.updateMany,
			tx.session.deleteMany,
			tx.transaction.deleteMany,
			tx.inferenceHalt.deleteMany,
			tx.instanceSetting.create
		];
	}

	beforeAll(async () => {
		const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
		secret = generateTotpSecretBase32();
		secretEncrypted = encryptTotpSecret(secret);
	});

	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
		rateLimit.isReauthRateLimited.mockReset();
		rateLimit.isReauthRateLimited.mockResolvedValue(false);
		rateLimit.recordReauthAttempt.mockReset();
		rateLimit.recordReauthAttempt.mockResolvedValue(undefined);
		db.prisma.user.findUnique.mockImplementation((async ({ where }: { where: { id: string } }) =>
			where.id === ADMIN.id
				? {
						passwordHash: adminPasswordHash,
						totpEnabled: true,
						totpSecretEncrypted: secretEncrypted
					}
				: { id: 'user-b', email: 'user-b@example.test' }) as never);
	});

	it('covers exactly the registry entries that are actions of these routes', () => {
		expect(Object.keys(reauth.REAUTH_FACTORS).filter((name) => name in actions)).toEqual([
			...ACTIONS,
			// One factor: `instance/settings.db-smoke.ts` drives it.
			'saveInstanceSetting'
		]);
	});

	it('refuses a setting that asks for more through the action that asks for less', async () => {
		const result = await invokeAction(
			'saveInstanceSetting',
			{ ...SETTING, ...(await credentials('right')) },
			ADMIN
		);

		expect(result).toMatchObject({ status: 400 });
		expect(vi.mocked(reauth.reauthenticate)).not.toHaveBeenCalled();
		expect(tx.instanceSetting.create).not.toHaveBeenCalled();
	});

	it('refuses a setting that .env decides', async () => {
		vi.stubEnv('BP_PASSWORD_MIN_LENGTH', '20');
		try {
			const result = await invokeAction(
				'saveSecuritySetting',
				{ ...SETTING, ...(await credentials('right')) },
				ADMIN
			);

			expect(result).toMatchObject({
				status: 409,
				data: { settingError: m.admin_settings_error_fixed() }
			});
			expect(tx.instanceSetting.create).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it.each(ACTIONS)('calibration: %s with the right secrets reaches its write', async (action) => {
		await invokeAction(
			action,
			{ targetUserId: 'user-b', ...SETTING, ...(await credentials('right')) },
			ADMIN
		);

		await expect(vi.mocked(reauth.reauthenticate).mock.results[0]?.value).resolves.toEqual({
			ok: true
		});
		expect(writes().some((write) => write.mock.calls.length > 0)).toBe(true);
	});

	// The secrets checked are the ADMIN's: the helper is handed the admin's id, never the target's.
	it.each(ACTIONS)('%s proves the admin, not the target', async (action) => {
		await invokeAction(
			action,
			{ targetUserId: 'user-b', ...SETTING, ...(await credentials('right')) },
			ADMIN
		);

		expect(vi.mocked(reauth.reauthenticate).mock.calls[0]?.[1]).toMatchObject({
			user: { id: ADMIN.id, sessionId: ADMIN.sessionId }
		});
	});

	it.each(ROWS)('%s refuses %s with its reason, one sentence, and no write', async (a, r) => {
		const action = a as AdminReauthAction;
		const reason = r as (typeof REASONS)[number];

		const result = await invokeAction(
			action,
			{ targetUserId: 'user-b', ...SETTING, ...(await credentials(reason)) },
			ADMIN
		);

		const decided = await vi.mocked(reauth.reauthenticate).mock.results[0]?.value;
		expect(decided).toMatchObject({ ok: false, reason });
		expect(result.status).toBe(400);
		expect(result.data[ERROR_KEY[action]]).toBe(reauth.reauthRefusalMessage(decided));
		for (const write of writes()) expect(write.mock.calls).toEqual([]);
		expect(rateLimit.recordReauthAttempt).toHaveBeenCalledTimes(reason.startsWith('wrong') ? 1 : 0);
		if (reason.startsWith('wrong')) {
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.20');
		}
	});

	it.each(ACTIONS)('%s says the same sentence whatever failed', async (action) => {
		const sentences = new Set<string | undefined>();
		for (const reason of REASONS) {
			const result = await invokeAction(
				action,
				{ targetUserId: 'user-b', ...SETTING, ...(await credentials(reason)) },
				ADMIN
			);
			sentences.add(result.data[ERROR_KEY[action]]);
		}

		expect(sentences.size).toBe(1);
	});

	// Ahead of the target lookup: a session alone cannot learn whether an id names an account.
	it.each(ACTIONS)('%s refuses before it reads the target', async (action) => {
		await invokeAction(
			action,
			{ targetUserId: 'user-b', ...SETTING, currentPassword: 'pas-le-bon' },
			ADMIN
		);

		const idsRead = db.prisma.user.findUnique.mock.calls.map(
			(call) => (call[0] as { where: { id: string } }).where.id
		);
		expect(idsRead).toEqual([ADMIN.id]);
	});
});

async function runDeleteUser(input: Record<string, string>, user: typeof ADMIN | typeof USER) {
	return invokeAction('deleteUser', input, user);
}

async function runResetPassword(input: Record<string, string>, user: typeof ADMIN | typeof USER) {
	return invokeAction('resetPassword', input, user);
}

async function runCreateInvitation(
	input: Record<string, string>,
	user: typeof ADMIN | typeof USER
) {
	return invokeAction('createInvitation', input, user);
}

async function runRevokeInvitation(
	input: Record<string, string>,
	user: typeof ADMIN | typeof USER
) {
	return invokeAction('revokeInvitation', input, user);
}

async function invokeAction(
	name: keyof typeof actions,
	input: Record<string, string>,
	user: typeof ADMIN | typeof USER,
	url = 'http://localhost/admin'
) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions[name] as unknown as (event: {
			getClientAddress: () => string;
			locals: { user: typeof ADMIN | typeof USER };
			request: Request;
		}) => Promise<unknown>
	)({
		getClientAddress: () => '203.0.113.20',
		locals: { user },
		request: new Request(url, { method: 'POST', body: formData })
	})) as {
		status: number;
		data: {
			roleError?: string;
			accessError?: string;
			deleteError?: string;
			resetError?: string;
			inviteError?: string;
			revokeInviteError?: string;
			haltError?: string;
			settingError?: string;
		};
		deleteSuccess?: string;
		resetTargetUserId?: string;
		resetTargetEmail?: string;
		temporaryPassword: string;
		inviteUrl?: string;
		inviteEmail?: string | null;
		inviteExpiresAt?: string;
		revokeInviteSuccess?: string;
	};
}

/**
 * Every action on these routes refuses a non-admin, ENUMERATED FROM THE MODULE.
 *
 * Each action already has its own hand-written 403 test above, and all of them pass. This block
 * is not for the actions that exist: it is for the one somebody adds next. `requireAdmin` is
 * called per action rather than enforced by a hook (#246), so an action written without the call
 * is open to any signed-in user, and nothing in the suite would redden.
 *
 * `Object.keys(actions)` is the whole point, and a literal list here would be the same manual
 * maintenance one level up: it would need updating by exactly the person who just forgot the
 * guard. An anti-drift test that has to be edited to cover a new case does not guard the new
 * case.
 *
 * `load` is deliberately absent: it has its own 403 test in "/admin load" above, and it takes a
 * different event shape (url, no request), so folding it in here would mean a second invocation
 * path and a cast per branch for no coverage gain.
 *
 * Seen red before being trusted: with `requireAdmin` removed from `revokeInvitation`, this block
 * fails on that action alone and every other case stays green.
 */
describe('/admin action guards, enumerated', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	// The calibration, and it runs first. `it.each` over an empty array registers no cases and
	// reports a green file, which is indistinguishable from every action being guarded.
	it('finds the actions on the module rather than an empty object', () => {
		expect(Object.keys(actions).length).toBeGreaterThanOrEqual(4);
	});

	it.each(Object.keys(actions))('%s refuses a non-admin with 403', async (name) => {
		expect.assertions(1);

		// Empty input on purpose: the guard must fire before anything reads the form, so a missing
		// field must not be what produces the failure. An action that validated first would return
		// a 400 here and fail this assertion, which is the correct outcome — the check belongs
		// ahead of the parse.
		await expect(invokeAction(name as keyof typeof actions, {}, USER)).rejects.toMatchObject({
			status: 403
		});
	});
});

/**
 * L4a on /admin. A member reaching an admin-only door writes one `authz_fail` with `role_required`
 * and no reference, inside `requireAdmin` before its throw, and the answer is the 403 it was before.
 * An admin action writes one `authz_admin` after its commit returns, on success only: a refused
 * re-authentication writes only what already exists, and a missing target or invitation is not an
 * authorization failure (admin power is unscoped by design), so it writes neither event.
 */
describe('L4a: authorization events on /admin', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const lines = () => logWriter.log.mock.calls.map(([line]) => line as unknown as Line);
	const named = (event: string) => lines().filter((line) => line.event === event);
	const authzLines = () =>
		lines().filter((line) => line.event === E.authzFail || line.event === E.authzAdmin);
	/** The call order of the first line with this event name, or -Infinity when none was written,
	 *  so an absent line can never read as « after ». */
	const orderOf = (event: string) => {
		const index = lines().findIndex((line) => line.event === event);
		return index === -1 ? -Infinity : logWriter.log.mock.invocationCallOrder[index];
	};

	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	describe('role_required', () => {
		async function loadAs(user: typeof ADMIN | typeof USER | null) {
			return (
				load as unknown as (event: { locals: { user: unknown }; url: URL }) => Promise<unknown>
			)({ locals: { user }, url: new URL('http://localhost/admin') }).then(
				() => 'returned',
				(thrown: { status?: number; body?: unknown }) => ({
					status: thrown.status,
					body: thrown.body
				})
			);
		}

		// Separates « the refusal is recorded » from « refused silently » (today), and pins the answer.
		it('the admin load as a member: one authz_fail role_required with no reference, then the same 403', async () => {
			const answer = await loadAs(USER);
			expect({ answer, lines: named(E.authzFail) }).toEqual({
				// SvelteKit 3 adds the status to an error body (#1336).
				answer: { status: 403, body: { message: m.admin_error_forbidden(), status: 403 } },
				lines: [
					{
						event: E.authzFail,
						attributes: {
							[A.userPseudonym]: logUserPseudonym(USER.id),
							[A.authzReason]: 'role_required'
						}
					}
				]
			});
		});

		// Negatives: green today. Red if requireAdmin logs before its role check, or for a visitor
		// with no session (requireUser redirects first, and there is no user to name).
		it('the admin load as an admin, or with no session, writes no authz_fail', async () => {
			members.listMembers.mockResolvedValue({ members: [], paging: {} });
			accountsAre(null);
			const asAdmin = await loadAs(ADMIN);
			const signedOut = await loadAs(null);
			expect({
				asAdmin,
				signedOut,
				lines: named(E.authzFail)
			}).toEqual({
				asAdmin: 'returned',
				signedOut: { status: 303, body: undefined },
				lines: []
			});
		});
	});

	describe('authz_admin', () => {
		const adminLine = (action: string, target?: string) => ({
			event: E.authzAdmin,
			attributes: {
				[A.userPseudonym]: logUserPseudonym(ADMIN.id),
				[A.adminAction]: action,
				...(target === undefined ? {} : { [A.targetUserPseudonym]: logUserPseudonym(target) })
			}
		});

		// Separates « recorded after the commit » from « not recorded » (today) and from « recorded
		// before the delete ran », by the call order against the delete inside the commit.
		it('deleteUser that succeeds: one authz_admin delete_user naming the target, after the delete', async () => {
			accountsAre({ id: 'user-b' });
			tx.session.deleteMany.mockResolvedValue({ count: 1 });
			tx.transaction.deleteMany.mockResolvedValue({ count: 0 });
			tx.user.delete.mockResolvedValue({ id: 'user-b' });

			const result = await runDeleteUser(
				{ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD },
				ADMIN
			);
			expect({
				result,
				lines: authzLines(),
				afterTheDelete: orderOf(E.authzAdmin) > tx.user.delete.mock.invocationCallOrder[0]
			}).toEqual({
				result: { deleteSuccess: m.admin_delete_success() },
				lines: [adminLine('delete_user', 'user-b')],
				afterTheDelete: true
			});
		});

		it('resetPassword that succeeds: one authz_admin reset_password naming the target, after the update', async () => {
			accountsAre({ id: 'user-b', email: 'user-b@example.test' });
			tx.user.update.mockResolvedValue({ id: 'user-b' });
			tx.session.deleteMany.mockResolvedValue({ count: 0 });

			const result = await runResetPassword(
				{ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD },
				ADMIN
			);
			expect({
				resetTarget: result.resetTargetUserId,
				lines: authzLines(),
				afterTheUpdate: orderOf(E.authzAdmin) > tx.user.update.mock.invocationCallOrder[0]
			}).toEqual({
				resetTarget: 'user-b',
				lines: [adminLine('reset_password', 'user-b')],
				afterTheUpdate: true
			});
		});

		// The MySQL collation (`utf8mb4_unicode_ci`, PAD SPACE) finds `user-b` for `USER-B `, and the
		// fake answers any non-admin id with the target row the same way. Separates « the line names
		// the account acted on » from « the line names what the admin typed », which on MySQL let a
		// re-authenticated admin choose a target that matched none of that account's lines (code
		// contradiction pass on L4a).
		it('deleteUser and resetPassword name the row found, not the posted spelling of its id', async () => {
			accountsAre({ id: 'user-b', email: 'user-b@example.test' });
			tx.session.deleteMany.mockResolvedValue({ count: 0 });
			tx.transaction.deleteMany.mockResolvedValue({ count: 0 });
			tx.user.delete.mockResolvedValue({ id: 'user-b' });
			tx.user.update.mockResolvedValue({ id: 'user-b' });

			await runDeleteUser({ targetUserId: 'USER-B ', currentPassword: ADMIN_PASSWORD }, ADMIN);
			const deleteLines = authzLines();
			await runResetPassword({ targetUserId: 'USER-B ', currentPassword: ADMIN_PASSWORD }, ADMIN);
			expect({ deleteLines, resetLine: authzLines().slice(deleteLines.length) }).toEqual({
				deleteLines: [adminLine('delete_user', 'user-b')],
				resetLine: [adminLine('reset_password', 'user-b')]
			});
		});

		// Separates « the invitation actions name no target » from a line that always carries one.
		it('createInvitation that succeeds: one authz_admin create_invitation with no target attribute', async () => {
			invitations.createInvitation.mockResolvedValue({
				id: 'invite-a',
				token: 'the-raw-token',
				email: null,
				expiresAt: new Date('2026-07-11T00:00:00.000Z')
			});
			const result = await runCreateInvitation({}, ADMIN);
			expect({ url: typeof result.inviteUrl, lines: authzLines() }).toEqual({
				url: 'string',
				lines: [adminLine('create_invitation')]
			});
		});

		it('revokeInvitation that succeeds: one authz_admin revoke_invitation with no target attribute', async () => {
			invitations.revokeInvitation.mockResolvedValue(true);
			const result = await runRevokeInvitation({ invitationId: 'invite-a' }, ADMIN);
			expect({ result, lines: authzLines() }).toEqual({
				result: { revokeInviteSuccess: m.admin_invitation_revoked() },
				lines: [adminLine('revoke_invitation')]
			});
		});

		// Negatives: green today. Each turns red if authz_admin is written before the action's
		// outcome is known (a refused re-authentication, a missing target, a missing invitation), or
		// if a missing target is logged as an authorization failure. The first figure calibrates
		// the capture: the refused re-authentication's own line is read through the same mock.
		it('a refused re-authentication, a missing target or a missing invitation writes no authz event', async () => {
			accountsAre({ id: 'user-b' });
			await runDeleteUser({ targetUserId: 'user-b', currentPassword: 'wrong-password' }, ADMIN);
			const reauthFailLines = named(E.authnReauthFail).length;

			accountsAre(null);
			const deleteMissing = await runDeleteUser(
				{ targetUserId: 'user-unknown', currentPassword: ADMIN_PASSWORD },
				ADMIN
			);
			const resetMissing = await runResetPassword(
				{ targetUserId: 'user-unknown', currentPassword: ADMIN_PASSWORD },
				ADMIN
			);
			invitations.revokeInvitation.mockResolvedValue(false);
			const revokeMissing = await runRevokeInvitation({ invitationId: 'invite-b' }, ADMIN);

			expect({
				reauthFailLines,
				statuses: [deleteMissing.status, resetMissing.status, revokeMissing.status],
				authz: authzLines()
			}).toEqual({ reauthFailLines: 1, statuses: [404, 404, 404], authz: [] });
		});
	});
});

/**
 * L4b-2 (#250): an admin's delete of another account writes `sensitive_delete` beside `authz_admin`,
 * with the bucket of transactions destroyed and the deleted account as its target. Wire names as
 * literals, as in `logging/data.spec.ts`.
 */
describe('L4b-2: deleteUser writes sensitive_delete', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const deletes = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as unknown as Line)
			.filter((line) => line.event === 'sensitive_delete');

	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('one line naming the admin, the target and the bucket of transactions deleted', async () => {
		accountsAre({ id: 'user-b' });
		tx.session.deleteMany.mockResolvedValue({ count: 1 });
		tx.transaction.deleteMany.mockResolvedValue({ count: 3 });
		tx.user.delete.mockResolvedValue({ id: 'user-b' });
		await runDeleteUser({ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD }, ADMIN);
		expect(cancelAssistant.mock.calls).toEqual([['user-b']]);
		expect(deletes()).toEqual([
			{
				event: 'sensitive_delete',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym(ADMIN.id),
					'budgetpilot.data.operation': 'delete_user',
					'budgetpilot.data.scope': 'account',
					'budgetpilot.data.transactions_deleted': '2-9',
					'budgetpilot.target.user_pseudonym': logUserPseudonym('user-b')
				}
			}
		]);
	});

	// Separates « after the commit returns » from « inside the change » (contradiction pass F3):
	// the admin's own session was revoked elsewhere, so the commit runs the change and rolls back.
	it('a commit that rolls back after the change writes none', async () => {
		accountsAre({ id: 'user-b' });
		tx.transaction.deleteMany.mockResolvedValue({ count: 3 });
		vi.mocked(commitWithRotatedToken).mockImplementationOnce(async (_user, _cookies, change) => {
			await change(tx as never);
			throw new Error('rolled back');
		});
		await expect(
			runDeleteUser({ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD }, ADMIN)
		).rejects.toThrow('rolled back');
		expect(deletes()).toEqual([]);
		expect(cancelAssistant).not.toHaveBeenCalled();
	});

	// Separates « the committed attempt's own answer » from « a count gathered across attempts »:
	// the commit retries whole, the aborted attempt saw 900, the committed one 3.
	it('a commit retried after an abort logs the committed attempt count', async () => {
		accountsAre({ id: 'user-b' });
		tx.transaction.deleteMany
			.mockResolvedValueOnce({ count: 900 })
			.mockResolvedValueOnce({ count: 3 });
		vi.mocked(commitWithRotatedToken).mockImplementationOnce(async (_user, _cookies, change) => {
			await change(tx as never);
			return change(tx as never);
		});
		await runDeleteUser({ targetUserId: 'user-b', currentPassword: ADMIN_PASSWORD }, ADMIN);
		expect(
			deletes().map((line) => line.attributes['budgetpilot.data.transactions_deleted'])
		).toEqual(['2-9']);
	});

	// Green today; red if the line is written before the target resolves.
	it('a missing target writes none', async () => {
		accountsAre(null);
		await runDeleteUser({ targetUserId: 'inconnu', currentPassword: ADMIN_PASSWORD }, ADMIN);
		expect(deletes()).toEqual([]);
	});
});

describe('/admin test mail (#1735)', () => {
	const run = (user: typeof ADMIN | null = ADMIN, form = new FormData()) =>
		(actions.sendTestMail as unknown as (event: unknown) => Promise<unknown>)({
			locals: { user },
			request: new Request('http://localhost/admin', { method: 'POST', body: form }),
			getClientAddress: () => '192.0.2.1'
		});
	const panel = async () =>
		(
			(await (loadSettings as unknown as (event: unknown) => Promise<unknown>)({
				locals: { user: ADMIN }
			})) as { settings: { mail: unknown } }
		).settings;

	beforeEach(() => {
		vi.clearAllMocks();
		members.listMembers.mockResolvedValue({ members: [], paging: {} });
		accountsAre(null);
		vi.stubEnv('BP_SMTP_HOST', 'smtp.example.test');
		vi.stubEnv('BP_SMTP_USER', 'app@example.test');
		vi.stubEnv('BP_SMTP_PASSWORD', 'letter-box');
	});
	afterEach(() => vi.unstubAllEnvs());

	it('shows which server and sender are in use, and never the password or its user', async () => {
		vi.stubEnv('BP_SMTP_FROM', 'budget@example.test');
		const shown = await panel();
		expect(shown?.mail).toEqual({
			server: 'smtp.example.test:587',
			encrypted: true,
			from: 'budget@example.test',
			to: ADMIN.email
		});
		expect(JSON.stringify(shown)).not.toMatch(/letter-box|app@example\.test/);
	});

	it('says when the operator chose to send in the clear', async () => {
		vi.stubEnv('BP_SMTP_SECURITY', 'off');
		vi.stubEnv('BP_SMTP_USER', '');
		vi.stubEnv('BP_SMTP_PASSWORD', '');
		vi.stubEnv('BP_SMTP_FROM', 'budget@example.test');
		expect((await panel())?.mail).toMatchObject({ encrypted: false });
	});

	it('shows none where no server is set', async () => {
		vi.stubEnv('BP_SMTP_HOST', '');
		expect((await panel())?.mail).toBeNull();
	});

	it('writes to the administrator who asks, whatever address is posted', async () => {
		const form = new FormData();
		for (const name of ['to', 'email', 'recipient', 'host']) form.set(name, 'other@example.test');
		await expect(run(ADMIN, form)).resolves.toEqual({ mailSent: true });
		expect(mail.sendMail).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ host: 'smtp.example.test' }),
			{
				to: ADMIN.email,
				locale: 'fr',
				subject: m.admin_mail_subject(),
				picture: 'mail',
				lines: [m.admin_mail_line()],
				aside: m.admin_mail_aside()
			},
			'test'
		);
	});

	it('is closed to a member', async () => {
		await expect(run(USER)).rejects.toMatchObject({ status: 403 });
		expect(mail.sendMail).not.toHaveBeenCalled();
	});

	it('sends nothing, and counts nothing, where no server is set', async () => {
		vi.stubEnv('BP_SMTP_HOST', '');
		await expect(run()).resolves.toMatchObject({ status: 409 });
		expect(rateLimit.claimMailTest).not.toHaveBeenCalled();
		expect(mail.sendMail).not.toHaveBeenCalled();
	});

	it('stops at the limit, before anything leaves', async () => {
		rateLimit.claimMailTest.mockResolvedValueOnce({ counter: 'subject' });
		await expect(run()).resolves.toMatchObject({
			status: 429,
			data: { mailError: m.alert_push_error_rate() }
		});
		expect(rateLimit.claimMailTest).toHaveBeenCalledWith(ADMIN.id, '192.0.2.1');
		expect(mail.sendMail).not.toHaveBeenCalled();
		expect(logWriter.log.mock.calls.flat()).toEqual([
			expect.objectContaining({
				attributes: expect.objectContaining({ 'budgetpilot.ratelimit.kind': 'MAIL_TEST' })
			})
		]);
	});

	it.each([
		['unreachable', m.admin_mail_error_unreachable()],
		['no_answer', m.admin_mail_error_no_answer()],
		['encryption', m.admin_mail_error_encryption()],
		['certificate', m.admin_mail_error_certificate()],
		['login', m.admin_mail_error_login()],
		['sender', m.admin_mail_error_sender()],
		['recipient', m.admin_mail_error_recipient({ to: ADMIN.email })],
		['refused', m.admin_mail_error_refused()]
	])('says what to look at when it ends in %s', async (outcome, text) => {
		mail.sendMail.mockResolvedValueOnce({ outcome });
		await expect(run()).resolves.toMatchObject({ status: 502, data: { mailError: text } });
		mail.sendMail.mockResolvedValueOnce({ outcome, reply: 550 });
		await expect(run()).resolves.toMatchObject({
			data: { mailError: `${text} ${m.admin_mail_reply({ reply: 550 })}` }
		});
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
	user: {
		update: vi.fn()
	},
	session: {
		updateMany: vi.fn()
	},
	pendingMfaChallenge: {
		deleteMany: vi.fn(async () => ({ count: 0 }))
	}
}));

const db = vi.hoisted(() => ({
	prisma: {
		user: { findUnique: vi.fn() },
		securityEvent: { findFirst: vi.fn(async () => null) },
		$transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
	}
}));

const rateLimit = vi.hoisted(() => ({
	claimPasswordChange: vi.fn(async (): Promise<{ counter: string } | null> => null)
}));
const logRateLimited = vi.hoisted(() => vi.fn());
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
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
	eraseOtherAlertAddresses: async () => false,
	hasOtherAlertAddress: async () => false
}));
vi.mock('$lib/server/auth/endAccess', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/endAccess')>()),
	revokeAllAccessTokens: async () => 0
}));

vi.mock('$lib/server/auth/rateLimit', () => rateLimit);
vi.mock('$lib/server/logging/authn', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging/authn')>()),
	logRateLimited
}));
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
// The commit rotates the session token in the same transaction (#249); its own behaviour is
// `sessionRotation.db-smoke.ts`'s, against a real engine. Here it runs the change on the fake
// transaction, so these tests can say which session it commits for and that the writes are inside it.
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

const { commitWithRotatedToken, hashPassword, SESSION_COOKIE } = await import('$lib/server/auth');
const { actions, load } = await import('./+page.server');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
const TEMPORARY = 'kX3v-temporary-Qz81pLw';
const temporaryHash = await hashPassword(TEMPORARY);

describe('/force-password-change load', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('redirige vers /login si aucun utilisateur connecté', async () => {
		expect.assertions(1);

		await expect(
			(load as unknown as (event: { locals: { user: null } }) => Promise<unknown>)({
				locals: { user: null }
			})
		).rejects.toMatchObject({ status: 303, location: '/login' });
	});

	it('redirige vers / si forcePasswordChange est déjà false (rien à faire)', async () => {
		expect.assertions(1);

		await expect(
			(
				load as unknown as (event: {
					locals: { user: { forcePasswordChange: boolean } };
				}) => Promise<unknown>
			)({
				locals: { user: { forcePasswordChange: false } }
			})
		).rejects.toMatchObject({ status: 303, location: '/' });
	});

	it('laisse passer si forcePasswordChange est true', async () => {
		expect.assertions(1);

		const result = await (
			load as unknown as (event: {
				locals: { user: { email: string; forcePasswordChange: boolean } };
			}) => Promise<unknown>
		)({
			locals: { user: { email: 'user-a@example.test', forcePasswordChange: true } }
		});

		expect(result).toEqual({
			email: 'user-a@example.test',
			passwordMinLength: 12,
			alertAddressErased: false,
			reset: null
		});
	});
});

describe('/force-password-change action', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.user.findUnique.mockResolvedValue({ passwordHash: temporaryHash });
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
	});

	it('rejette si newPassword et confirmPassword ne correspondent pas', async () => {
		expect.assertions(2);

		const result = await runAction({
			newPassword: 'mot-de-passe-long-1',
			confirmPassword: 'mot-de-passe-different'
		});

		expect(result.status).toBe(400);
		expect(tx.user.update).not.toHaveBeenCalled();
	});

	// A refused input leaves the browser's token alone: the owner retypes on the same session.
	it('a refused new password does not rotate the token', async () => {
		expect.assertions(2);

		const result = await runAction({ newPassword: 'trop-court', confirmPassword: 'trop-court' });

		expect(result.status).toBe(400);
		expect(commitWithRotatedToken).not.toHaveBeenCalled();
	});

	it('rejette un mot de passe trop court même si confirmé correctement', async () => {
		expect.assertions(2);

		const result = await runAction({
			newPassword: 'trop-court',
			confirmPassword: 'trop-court'
		});

		expect(result.status).toBe(400);
		expect(tx.user.update).not.toHaveBeenCalled();
	});

	// Whoever passed the temporary password on would keep a working one (ASVS v5.0.0-6.4.1).
	it('refuses the temporary password as the new one', async () => {
		const result = await runAction({ newPassword: TEMPORARY, confirmPassword: TEMPORARY });

		expect(result).toMatchObject({
			status: 400,
			data: { passwordError: "C'est le mot de passe temporaire. En choisir un autre." }
		});
		expect(db.prisma.user.findUnique).toHaveBeenCalledWith({
			where: { id: 'user-a' },
			select: { passwordHash: true }
		});
		expect(commitWithRotatedToken).not.toHaveBeenCalled();
	});

	// The common password separates the order: judged first, it would be the 400 of the next test.
	it('stops a session that has asked too often, before any slow work', async () => {
		rateLimit.claimPasswordChange.mockResolvedValueOnce({ counter: 'subject' });

		const result = await runAction({
			newPassword: 'motdepasse123',
			confirmPassword: 'motdepasse123'
		});

		expect(result.status).toBe(429);
		expect(result.data.passwordError).toContain('Trop de tentatives');
		expect(rateLimit.claimPasswordChange).toHaveBeenCalledWith('session-a', '203.0.113.10');
		expect(logRateLimited).toHaveBeenCalledWith(
			'PASSWORD_CHANGE',
			{ counter: 'subject' },
			'203.0.113.10',
			'user-a'
		);
		expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
		expect(commitWithRotatedToken).not.toHaveBeenCalled();
	});

	it('refuses a common password and says why (#824)', async () => {
		const result = await runAction({
			newPassword: 'motdepasse123',
			confirmPassword: 'motdepasse123'
		});

		expect(result).toMatchObject({
			status: 400,
			data: { passwordError: 'Mot de passe trop courant. En choisir un autre.' }
		});
		expect(commitWithRotatedToken).not.toHaveBeenCalled();
	});

	it('met à jour le mot de passe, désactive forcePasswordChange, révoque les autres sessions et garde la session courante', async () => {
		expect.assertions(9);

		tx.user.update.mockResolvedValue({ id: 'user-a' });
		tx.session.updateMany.mockResolvedValue({ count: 2 });
		const currentToken = 'session-courante';

		await expect(
			runAction(
				{
					newPassword: 'nouveau-mot-de-passe-solide',
					confirmPassword: 'nouveau-mot-de-passe-solide'
				},
				currentToken
			)
		).rejects.toMatchObject({ status: 303, location: '/' });

		const updateArgs = tx.user.update.mock.calls[0][0];
		expect(updateArgs.where).toEqual({ id: 'user-a' });
		expect(updateArgs.data.forcePasswordChange).toBe(false);
		expect(updateArgs.data.passwordHash).not.toBe('nouveau-mot-de-passe-solide');
		// The current session is spared by its ROW, which the rotation in the same commit keeps; a
		// token hash would no longer match it once rotated (#249).
		expect(tx.session.updateMany).toHaveBeenCalledWith({
			where: {
				userId: 'user-a',
				revokedAt: null,
				id: { not: 'session-a' }
			},
			data: { revokedAt: expect.any(Date) }
		});
		expect(vi.mocked(commitWithRotatedToken)).toHaveBeenCalledTimes(1);
		expect(vi.mocked(commitWithRotatedToken).mock.calls[0]?.[0]).toMatchObject({
			sessionId: 'session-a'
		});
		expect(JSON.stringify(tx.user.update.mock.calls[0][0])).not.toContain(
			'nouveau-mot-de-passe-solide'
		);
		// #938: nothing else in the log said that this change took place.
		const user = { 'budgetpilot.user.pseudonym': logUserPseudonym('user-a') };
		expect(logWriter.log.mock.calls.map(([line]) => line)).toEqual([
			{
				event: 'authn_password_change',
				attributes: { ...user, 'budgetpilot.authn.change': 'temporary_password' }
			},
			{
				event: 'budgetpilot.session.revoked',
				attributes: { ...user, 'budgetpilot.session.count': 2 }
			}
		]);
	});

	// Every write is INSIDE the rotating commit, so a session that ended before it commits sets no
	// password. Separates « written inside the commit » from « written beside it », which would land
	// the new password for a session that is already over. The commit here refuses without running
	// the change, which is what the real one leaves behind: its compare-and-set rolls the change back.
	it('a session that ended during the request writes no password', async () => {
		expect.assertions(3);
		const ended = new Error('session ended');
		vi.mocked(commitWithRotatedToken).mockRejectedValueOnce(ended);

		await expect(
			runAction({
				newPassword: 'nouveau-mot-de-passe-solide',
				confirmPassword: 'nouveau-mot-de-passe-solide'
			})
		).rejects.toBe(ended);
		expect(tx.user.update).not.toHaveBeenCalled();
		expect(logWriter.log).not.toHaveBeenCalled();
	});
});

function buildCookies(token?: string) {
	return {
		get: vi.fn((name: string) => (name === SESSION_COOKIE ? token : undefined)),
		set: vi.fn(),
		delete: vi.fn()
	};
}

async function runAction(input: Record<string, string>, token = 'session-courante') {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return (await (
		actions.default as unknown as (event: {
			cookies: ReturnType<typeof buildCookies>;
			getClientAddress: () => string;
			locals: {
				user: { id: string; email: string; sessionId: string; forcePasswordChange: boolean };
			};
			request: Request;
		}) => Promise<unknown>
	)({
		cookies: buildCookies(token),
		getClientAddress: () => '203.0.113.10',
		locals: {
			user: {
				id: 'user-a',
				email: 'user-a@example.test',
				sessionId: 'session-a',
				forcePasswordChange: true
			}
		},
		request: new Request('http://localhost/force-password-change', {
			method: 'POST',
			body: formData
		})
	})) as { status: number; data: { passwordError?: string } };
}

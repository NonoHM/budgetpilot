import type { MissingReceipts } from '$lib/server/receipts/service';
import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';

vi.hoisted(() => {
	process.env.TOTP_ENCRYPTION_KEY ??=
		'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'.slice(0, 64);
	// The log pseudonyms (L3, #250) derive their keys from it, and refuse anything but 64 hex.
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});

const fs = vi.hoisted(() => ({
	existsSync: vi.fn(() => false)
}));

const tx = vi.hoisted(() => ({
	user: {
		update: vi.fn(),
		// Turning two-factor off, by its own column: `clearTwoFactor`.
		updateMany: vi.fn(async (_: { data: Record<string, unknown> }) => ({ count: 1 })),
		delete: vi.fn()
	},
	session: {
		updateMany: vi.fn(),
		deleteMany: vi.fn()
	},
	pendingMfaChallenge: {
		deleteMany: vi.fn(async () => ({ count: 0 }))
	},
	transaction: {
		deleteMany: vi.fn()
	},
	recoveryCode: {
		deleteMany: vi.fn(),
		createMany: vi.fn(),
		// #1192: the spend now runs in a transaction; it answers what the #904 tests set on the client.
		updateMany: vi.fn((...args: unknown[]) =>
			(db.prisma.recoveryCode.updateMany as (...a: unknown[]) => unknown)(...args)
		)
	}
}));

const db = vi.hoisted(() => ({
	prisma: {
		user: {
			findUnique: vi.fn(),
			findUniqueOrThrow: vi.fn(),
			update: vi.fn(),
			// The step a valid code records (#818): accepted. The engine's answer is
			// `totpSingleUse.db-smoke.ts`'s; here the action's outcome is what is tested.
			updateMany: vi.fn(async () => ({ count: 1 }))
		},
		session: {
			findMany: vi.fn(),
			findUnique: vi.fn(),
			findFirst: vi.fn(),
			updateMany: vi.fn()
		},
		recoveryCode: {
			deleteMany: vi.fn(),
			createMany: vi.fn(),
			// Read and spent only by a re-authentication that accepts a recovery code (#904). The
			// #904 describe gives them the sign-in route's semantics; elsewhere they answer nothing.
			findMany: vi.fn(),
			updateMany: vi.fn()
		},
		// The Comptes section's read. Defaulted to an empty list in every `beforeEach` rather than
		// left undefined: an absent mock makes the whole `load` throw, and every test in this file
		// then fails for a reason that has nothing to do with what it asserts.
		account: {
			findMany: vi.fn(),
			// The base change moves an empty manual bucket (#1478), in the same batch as the base.
			updateMany: vi.fn(async () => ({ count: 0 }))
		},
		$transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
	}
}));

const netWorthService = vi.hoisted(() => ({
	readLinkableNetWorthAccounts: vi.fn(async () => [] as { id: string; name: string }[])
}));

const backupImport = vi.hoisted(() => {
	// The production shape since L4b-2: a closed reason for the log, then the sentence for the screen.
	class BackupImportError extends Error {
		constructor(
			readonly reason: string,
			message: string
		) {
			super(message);
		}
	}
	return {
		restoreBackup: vi.fn(),
		BackupImportError
	};
});

// Mocked at the service boundary, not at Prisma: renameTag/recolorTag/deleteTag/
// listTagsWithCounts are already covered by server/tags/service.spec.ts, including the
// userId-scoping and the not-found-vs-another-user's-tag equivalence. This file only needs to
// prove the ACTION maps each service outcome to the right response, not re-derive the service's
// own guarantees.
const tagsService = vi.hoisted(() => ({
	listTagsWithCounts: vi.fn(),
	renameTag: vi.fn(),
	recolorTag: vi.fn(),
	deleteTag: vi.fn()
}));

// Same boundary, same reasoning: `store.db-smoke.ts` covers the userId scoping of
// `deleteColumnMapping` and `listColumnMappings` against a real database on all three engines,
// including a user naming another user's id. This file proves only that the ACTION maps each
// outcome to the right response and that the LOAD shapes the rows for the page.
const mappingStore = vi.hoisted(() => ({
	// Typed WIDE on purpose. `vi.fn(async () => [])` infers `never[]`, so a test that supplied a
	// realistic row would fail to compile against its own fixture, and the usual repair is to cast
	// the fixture — which is how a spec stops asserting the shape the page actually receives.
	listColumnMappings: vi.fn<() => Promise<Record<string, unknown>[]>>(async () => []),
	deleteColumnMapping: vi.fn<() => Promise<'deleted' | 'not-found'>>(async () => 'deleted'),
	resolveColumnMappingsPerUser: vi.fn<() => number>(() => 50)
}));

// The shared re-auth limiter is mocked here so this file tests the ORCHESTRATION (does each
// sensitive action check the limiter and record on a wrong secret), not the limiter's SQL, which
// lives in rateLimit.spec.ts. Default: never limited. Tests that need a tripped counter override
// isReauthRateLimited.mockResolvedValueOnce(true).
const rateLimit = vi.hoisted(() => ({
	isReauthRateLimited: vi.fn(async () => false),
	recordReauthAttempt: vi.fn(async () => {}),
	claimReauthAttempt: vi.fn(async () => ({ claim: { id: 'claim' } })),
	claimPasswordChange: vi.fn(async (): Promise<{ counter: string } | null> => null),
	settleAttempt: vi.fn(async (_claim: unknown, _wrong: boolean) => {})
}));

vi.mock('node:fs', () => fs);
/** The files a deletion leaves behind are `receipts.db-smoke.ts`'s subject, on a real engine. */
vi.mock('$lib/server/receipts/removals', () => ({
	queueReceiptFiles: vi.fn(),
	flushReceiptRemovals: vi.fn(),
	lockMember: vi.fn(async () => true)
}));
const receiptsService = vi.hoisted(() => ({
	missingReceipts: vi.fn<(userId: string) => Promise<MissingReceipts>>(async () => ({ sizes: [], transactionIds: [] })), // prettier-ignore
	returnReceiptFile: vi.fn<
		(userId: string, bytes: Uint8Array) => Promise<{ ok: true } | { ok: false; reason: string }>
	>(async () => ({ ok: true }))
}));
vi.mock('$lib/server/receipts/service', () => receiptsService);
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

// #1192: the member's security rows are asserted against a real engine in
// `securityEvents.db-smoke.ts`; this fake has no such table, so the writer is stubbed here.
vi.mock('$lib/server/auth/securityEvents', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/securityEvents')>()),
	recordSecurityEvent: vi.fn(async () => {}),
	noteFailedSignIn: vi.fn(),
	pruneSecurityEvents: vi.fn(async () => {}),
	readSecurityActivity: vi.fn(async () => ({ rows: [], retentionDays: 180 }))
}));
vi.mock('$lib/server/backup/import', () => backupImport);
vi.mock('$lib/server/tags/service', () => tagsService);
vi.mock('$lib/server/auth/rateLimit', () => rateLimit);
vi.mock('$lib/server/import/mapping/store', () => mappingStore);
// #599: the remembered accounts. Their `userId` scoping is proven on three engines in
// `import/accountMemory.db-smoke.ts` and through this route in `rememberedAccounts.db-smoke.ts`;
// here only the load's wiring and the action's mapping of outcomes to responses.
const accountMemory = vi.hoisted(() => ({
	listRememberedAccounts: vi.fn<() => Promise<Record<string, unknown>[]>>(async () => []),
	forgetRememberedAccount: vi.fn<
		(userId: string, id: string) => Promise<'forgotten' | 'not-found'>
	>(async () => 'forgotten')
}));
vi.mock('$lib/server/import/accountMemory', () => accountMemory);
vi.mock('$lib/server/net-worth/service', () => netWorthService);
const transactionAccounts = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/transactions/accountOptions', () => ({ transactionAccounts }));
// Every line the route writes, through the one writer, captured instead of printed (#904 reads the
// decryption-failure line; the other tests ignore it).
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
}));
// The re-authentication helper runs for real; the spy only lets a test read the REASON it decided,
// which no response carries (#854 class 2: the screen gets one sentence whatever failed).
// The commit a re-authenticated change goes through rotates the session token in the same
// transaction (#249). The rotation is `sessionRotation.db-smoke.ts`'s, against a real engine, where
// every action in `REAUTH_FACTORS` is driven through this route. Here the commit runs the change on
// the fake transaction and rotates nothing, so the fake needs no session row to compare-and-set.
vi.mock('$lib/server/auth', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/auth')>();
	type Change = (client: typeof tx) => Promise<unknown>;
	return {
		...real,
		commitWithRotatedToken: vi.fn(async (_user: unknown, _cookies: unknown, change: Change) =>
			db.prisma.$transaction(change)
		),
		commitEndingSession: vi.fn(async (_user: unknown, _cookies: unknown, change: Change) =>
			db.prisma.$transaction(change)
		)
	};
});
vi.mock('$lib/server/auth/reauth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/auth/reauth')>();
	return { ...actual, reauthenticate: vi.fn(actual.reauthenticate) };
});

const { commitEndingSession, commitWithRotatedToken, hashPassword, SESSION_COOKIE } =
	await import('$lib/server/auth');
const reauth = await import('$lib/server/auth/reauth');
const { actions, load } = await import('./+page.server');
const { ATTRIBUTE: A, EVENT: E } = await import('$lib/server/logging/names');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');

// Room for the largest backup allowed: unset, a request is cut at 512K.
process.env.BODY_SIZE_LIMIT = '41000000';

describe('/settings', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.unstubAllEnvs();
		delete process.env.LLM_ENABLED;
		fs.existsSync.mockReturnValue(false);
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
		// mockReset (not just clearAllMocks) so a mockResolvedValueOnce left UNCONSUMED by one test
		// cannot bleed a stale "true" into the next action's limiter check. clearAllMocks does not
		// drain the once-queue; only a reset does. Re-establish the default afterwards.
		rateLimit.isReauthRateLimited.mockReset();
		rateLimit.isReauthRateLimited.mockResolvedValue(false);
		rateLimit.recordReauthAttempt.mockReset();
		rateLimit.recordReauthAttempt.mockResolvedValue(undefined);
		mappingStore.listColumnMappings.mockResolvedValue([]);
		mappingStore.deleteColumnMapping.mockResolvedValue('deleted');
		mappingStore.resolveColumnMappingsPerUser.mockReturnValue(50);
		db.prisma.account.findMany.mockResolvedValue([]);
		netWorthService.readLinkableNetWorthAccounts.mockResolvedValue([]);
	});

	it('charge uniquement les sessions du user connecté sans exposer token hash ni passwordHash', async () => {
		expect.assertions(8);

		const token = 'session-courante';
		const sessionCreatedAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
		db.prisma.user.findUniqueOrThrow.mockResolvedValue({
			email: 'user-a@example.test',
			role: 'USER'
		});
		// Two rows, so « current » is decided rather than defaulted: the row the hook resolved
		// (`locals.user.sessionId`) is current and the other is not, whatever the cookie holds. The
		// cookie may already carry a token rotated earlier in this request (#249).
		// Which rows the predicate keeps is asserted against a real engine in
		// `auth/sessionIdle.db-smoke.ts` and `auth/sessionDevice.db-smoke.ts`; here the fake answers
		// it, so this test reads only the mapping and the query's scope.
		db.prisma.session.findMany.mockResolvedValueOnce([
			{
				id: 'session-b',
				createdAt: sessionCreatedAt,
				lastSeenAt: sessionCreatedAt,
				browser: null,
				os: null
			},
			{
				id: 'session-a',
				createdAt: sessionCreatedAt,
				lastSeenAt: sessionCreatedAt,
				browser: 'firefox',
				os: 'linux'
			}
		]);

		const result = (await load(buildLoadEvent({ token }) as never)) as {
			account: { email: string; role: string };
			security: { authMode: string; runtime: string };
			sessions: unknown[];
		};

		// Scoped to the account AND to live sessions, in the one query.
		expect(db.prisma.session.findMany.mock.calls[0][0].where).toEqual({
			userId: 'user-a',
			revokedAt: null,
			expiresAt: { gt: expect.any(Date) }
		});
		expect(db.prisma.session.findFirst.mock.calls[0][0].where).toEqual({ userId: 'user-a' });
		expect(result.account).toEqual({
			email: 'user-a@example.test',
			role: 'USER',
			name: null,
			firstName: '',
			lastName: '',
			birthDate: ''
		});
		expect(result.sessions).toEqual([
			{
				id: 'session-a',
				createdAt: sessionCreatedAt,
				lastSeenAt: sessionCreatedAt,
				browser: 'firefox',
				os: 'linux',
				isCurrent: true
			},
			{
				id: 'session-b',
				createdAt: sessionCreatedAt,
				lastSeenAt: sessionCreatedAt,
				browser: null,
				os: null,
				isCurrent: false
			}
		]);
		expect(result.security.authMode).toBe('locale');
		expect(result.security.runtime).toBe('local');
		expect(JSON.stringify(result)).not.toContain('tokenHash');
		expect(JSON.stringify(result)).not.toContain('passwordHash');
	});

	it('exposes the security card, its last session read over ended ones too', async () => {
		expect.assertions(2);

		vi.stubEnv('LLM_ENABLED', 'true');
		fs.existsSync.mockReturnValue(true);
		db.prisma.user.findUniqueOrThrow.mockResolvedValue({
			email: 'user-a@example.test',
			role: 'USER'
		});
		// No live session, and a last sign-in all the same: the two are separate reads.
		db.prisma.session.findMany.mockResolvedValueOnce([]);
		db.prisma.session.findFirst.mockResolvedValueOnce({
			createdAt: new Date('2026-06-21T10:00:00.000Z')
		});

		const result = (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
			security: {
				authMode: string;
				runtime: string;
				latestSessionCreatedAt: Date | null;
			};
		};

		expect(result.security).toEqual({
			authMode: 'locale',
			runtime: 'docker',
			// The build's own version, from package.json through a Vite define. Asserted by shape
			// rather than by a literal: pinning the number here would redden on every release and be
			// bumped mechanically, which is a rubber stamp rather than a check. That it equals
			// package.json's version is asserted once, in appVersion.spec.ts.
			version: expect.stringMatching(/^\d+\.\d+\.\d+/),
			latestSessionCreatedAt: new Date('2026-06-21T10:00:00.000Z')
		});
		expect(JSON.stringify(result)).not.toContain('tokenHash');
	});

	it('change le mot de passe, garde la session courante et révoque les autres sessions', async () => {
		expect.assertions(7);

		const oldPasswordHash = await hashPassword('mot-de-passe-actuel');
		db.prisma.user.findUnique.mockResolvedValue({ passwordHash: oldPasswordHash });
		tx.user.update.mockResolvedValue({ id: 'user-a' });
		tx.session.updateMany.mockResolvedValue({ count: 2 });

		const result = await runAction('changePassword', {
			token: 'session-courante',
			input: {
				currentPassword: 'mot-de-passe-actuel',
				newPassword: 'nouveau-mot-de-passe-solide',
				confirmPassword: 'nouveau-mot-de-passe-solide'
			}
		});

		expect(result).toEqual({
			passwordSuccess: 'Mot de passe mis à jour.',
			alertAddressErased: false
		});
		expect(db.prisma.user.findUnique).toHaveBeenCalledWith({
			where: { id: 'user-a' },
			select: { passwordHash: true, totpEnabled: true, totpSecretEncrypted: true }
		});
		expect(tx.user.update).toHaveBeenCalledWith({
			where: { id: 'user-a' },
			data: {
				passwordHash: expect.stringMatching(/^\$2[aby]\$/)
			}
		});
		expect(tx.user.update.mock.calls[0][0].data.passwordHash).not.toBe(
			'nouveau-mot-de-passe-solide'
		);
		// Spared by its ROW: the re-authentication has already rotated this session's token (#249),
		// so a hash comparison would revoke the caller's own session along with the others.
		expect(tx.session.updateMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					userId: 'user-a',
					revokedAt: null,
					id: { not: 'session-a' }
				}
			})
		);
		expect(JSON.stringify(tx.user.update.mock.calls[0][0])).not.toContain('mot-de-passe-actuel');
		expect(JSON.stringify(result)).not.toContain('passwordHash');
	});

	it('refuse un nouveau mot de passe et sa confirmation qui ne correspondent pas', async () => {
		expect.assertions(4);

		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword('mot-de-passe-actuel')
		});

		const result = (await runAction('changePassword', {
			token: 'session-courante',
			input: {
				currentPassword: 'mot-de-passe-actuel',
				newPassword: 'nouveau-mot-de-passe-solide',
				confirmPassword: 'autre-mot-de-passe-different'
			}
		})) as { status: number; data: { passwordError: string } };

		expect(result.status).toBe(400);
		expect(result.data.passwordError).toBe(m.settings_password_mismatch());
		expect(tx.user.update).not.toHaveBeenCalled();
		expect(tx.session.updateMany).not.toHaveBeenCalled();
	});

	it('refuse un nouveau mot de passe trop court (moins de 12 caractères)', async () => {
		expect.assertions(4);

		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword('mot-de-passe-actuel')
		});

		const result = (await runAction('changePassword', {
			token: 'session-courante',
			input: {
				currentPassword: 'mot-de-passe-actuel',
				newPassword: 'court12345',
				confirmPassword: 'court12345'
			}
		})) as { status: number; data: { passwordError: string } };

		expect(result.status).toBe(400);
		expect(result.data.passwordError).toBe('Au moins 12 caractères.');
		expect(tx.user.update).not.toHaveBeenCalled();
		expect(tx.session.updateMany).not.toHaveBeenCalled();
	});
	// The common password separates the order: judged first, it would be the 400 of the next test.
	it('changePassword stops a session that has asked too often, before any slow work', async () => {
		rateLimit.claimPasswordChange.mockResolvedValueOnce({ counter: 'subject' });

		const result = (await runAction('changePassword', {
			input: {
				currentPassword: 'mot-de-passe-long',
				newPassword: 'motdepasse123',
				confirmPassword: 'motdepasse123'
			}
		})) as { status: number; data: { passwordError: string } };

		expect(result.status).toBe(429);
		expect(result.data.passwordError).toContain('Trop de tentatives');
		expect(rateLimit.claimPasswordChange).toHaveBeenCalledWith('session-a', '203.0.113.10');
		expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
		expect(rateLimit.recordReauthAttempt).not.toHaveBeenCalled();
	});

	it('refuse un nouveau mot de passe courant, sans lire l’ancien (#824)', async () => {
		expect.assertions(4);

		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword('mot-de-passe-actuel')
		});

		const result = (await runAction('changePassword', {
			token: 'session-courante',
			input: {
				currentPassword: 'mot-de-passe-actuel',
				newPassword: 'motdepasse123',
				confirmPassword: 'motdepasse123'
			}
		})) as { status: number; data: { passwordError: string } };

		expect(result.status).toBe(400);
		expect(result.data.passwordError).toBe('Mot de passe trop courant. En choisir un autre.');
		expect(tx.user.update).not.toHaveBeenCalled();
		expect(tx.session.updateMany).not.toHaveBeenCalled();
	});

	it('refuse un mauvais ancien mot de passe avec un message générique', async () => {
		expect.assertions(4);

		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword('mot-de-passe-valide')
		});

		const result = (await runAction('changePassword', {
			token: 'session-courante',
			input: {
				currentPassword: 'mauvais-mot-de-passe',
				newPassword: 'nouveau-mot-de-passe-solide',
				confirmPassword: 'nouveau-mot-de-passe-solide'
			}
		})) as { status: number; data: { passwordError: string } };

		expect(result.status).toBe(400);
		expect(result.data.passwordError).toBe(m.reauth_error_password());
		expect(tx.user.update).not.toHaveBeenCalled();
		expect(tx.session.updateMany).not.toHaveBeenCalled();
	});

	it('révoque seulement les autres sessions du user courant', async () => {
		expect.assertions(2);

		tx.session.updateMany.mockResolvedValue({ count: 3 });
		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword('mot-de-passe-actuel')
		});

		const result = await runAction('revokeOtherSessions', {
			token: 'session-courante',
			input: { currentPassword: 'mot-de-passe-actuel' }
		});

		expect(result).toEqual({ sessionsSuccess: 'Les autres sessions ont été déconnectées.' });
		expect(tx.session.updateMany).toHaveBeenCalledWith({
			where: {
				userId: 'user-a',
				revokedAt: null,
				id: { not: 'session-a' }
			},
			data: {
				revokedAt: expect.any(Date)
			}
		});
	});

	describe('revokeSession', () => {
		beforeEach(async () => {
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash: await hashPassword('mot-de-passe-actuel')
			});
		});

		it('révoque une session ciblée appartenant au user courant', async () => {
			expect.assertions(3);

			db.prisma.session.findFirst.mockResolvedValue({ id: 'session-cible' });
			tx.session.updateMany.mockResolvedValue({ count: 1 });

			const result = await runAction('revokeSession', {
				token: 'session-courante',
				input: { sessionId: 'session-cible', currentPassword: 'mot-de-passe-actuel' }
			});

			expect(result).toEqual({ sessionsSuccess: 'La session a été déconnectée.' });
			// R6 on #841: the owner is IN the lookup, never compared afterwards. The real-engine
			// half, with another account's session id, is `reauth.db-smoke.ts`.
			expect(db.prisma.session.findFirst).toHaveBeenCalledWith({
				where: { id: 'session-cible', userId: 'user-a' },
				select: { id: true }
			});
			expect(tx.session.updateMany).toHaveBeenCalledWith({
				where: { id: 'session-cible', userId: 'user-a', revokedAt: null },
				data: { revokedAt: expect.any(Date) }
			});
		});

		it('refuse une révocation sans sessionId fourni', async () => {
			expect.assertions(3);

			const result = (await runAction('revokeSession', {
				token: 'session-courante',
				input: {}
			})) as { status: number; data: { sessionsError: string } };

			expect(result.status).toBe(400);
			expect(typeof result.data.sessionsError).toBe('string');
			expect(tx.session.updateMany).not.toHaveBeenCalled();
		});

		it('refuse de révoquer une session appartenant à un autre utilisateur (404, aucune mutation)', async () => {
			expect.assertions(3);

			// What the scoped lookup returns for another account's id: nothing.
			db.prisma.session.findFirst.mockResolvedValue(null);

			const result = (await runAction('revokeSession', {
				token: 'session-courante',
				input: { sessionId: 'session-user-b', currentPassword: 'mot-de-passe-actuel' }
			})) as { status: number; data: { sessionsError: string } };

			expect(result.status).toBe(404);
			expect(typeof result.data.sessionsError).toBe('string');
			expect(tx.session.updateMany).not.toHaveBeenCalled();
		});

		it('refuse de révoquer la session courante via cette action dédiée', async () => {
			expect.assertions(3);

			// The current session is the row the hook resolved, `locals.user.sessionId`, and is
			// recognised by that id: its token hash changed when the re-authentication rotated it.
			db.prisma.session.findFirst.mockResolvedValue({ id: 'session-a' });

			const result = (await runAction('revokeSession', {
				token: 'session-courante',
				input: { sessionId: 'session-a', currentPassword: 'mot-de-passe-actuel' }
			})) as { status: number; data: { sessionsError: string } };

			expect(result.status).toBe(400);
			expect(typeof result.data.sessionsError).toBe('string');
			expect(tx.session.updateMany).not.toHaveBeenCalled();
		});
	});

	describe('deleteAccount (#220: phrase confirms intent, password/TOTP authenticate)', () => {
		async function deleteWith(input: Record<string, string>) {
			return invokeAction('deleteAccount', {
				cookies: buildCookies('session-courante'),
				request: buildRequest(input),
				locals: {
					user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
				}
			});
		}

		it('supprime le compte après phrase + mot de passe corrects (TOTP désactivé)', async () => {
			expect.assertions(9);

			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: false,
				totpSecretEncrypted: null
			});
			tx.session.deleteMany.mockResolvedValue({ count: 4 });
			tx.transaction.deleteMany.mockResolvedValue({ count: 7 });
			tx.user.delete.mockResolvedValue({ id: 'user-a' });
			const cookies = buildCookies('session-courante');
			const setHeaders = vi.fn();

			await expect(
				invokeAction('deleteAccount', {
					cookies,
					setHeaders,
					request: buildRequest({
						confirmation: 'SUPPRIMER',
						currentPassword: 'mot-de-passe-long'
					}),
					locals: {
						user: {
							id: 'user-a',
							email: 'user-a@example.test',
							role: 'USER',
							sessionId: 'session-a'
						}
					}
				})
			).rejects.toMatchObject({ status: 303, location: '/login' });

			expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-a' } });
			expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: 'user-a' } });
			// Transactions BEFORE the user — see the same assertion in admin/page.server.spec.ts. A
			// bare user.delete relies on a cascade ORDER the engine chooses, and TransactionSplit is
			// RESTRICT on Category, so on PostgreSQL a user who has ever split a transaction could
			// not delete their own account at all.
			expect(tx.transaction.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-a' } });
			expect(tx.transaction.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
				tx.user.delete.mock.invocationCallOrder[0]
			);
			expect(cookies.delete).toHaveBeenCalledWith(SESSION_COOKIE, { path: '/' });
			expect(setHeaders).toHaveBeenCalledWith({ 'Clear-Site-Data': '"cache", "storage"' });
			expect(JSON.stringify(tx.user.delete.mock.calls[0][0])).not.toContain('user-b');
			// A correct secret is never recorded, so legitimate use cannot trip the limiter.
			expect(rateLimit.recordReauthAttempt).not.toHaveBeenCalled();
		});

		it('phrase correcte + MAUVAIS mot de passe : compte intact, tentative comptée', async () => {
			expect.assertions(4);

			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: false,
				totpSecretEncrypted: null
			});

			const result = (await deleteWith({
				confirmation: 'SUPPRIMER',
				currentPassword: 'mauvais-mot-de-passe'
			})) as { status: number; data: { deleteError: string } };

			expect(result.status).toBe(400);
			expect(result.data.deleteError).toBe(m.reauth_error_password());
			expect(tx.user.delete).not.toHaveBeenCalled();
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.10');
		});

		it('phrase correcte + AUCUN mot de passe : refusé, compte intact', async () => {
			expect.assertions(3);

			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: false,
				totpSecretEncrypted: null
			});

			const result = (await deleteWith({ confirmation: 'SUPPRIMER' })) as {
				status: number;
				data: { deleteError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.deleteError).toBe(m.reauth_error_password());
			expect(tx.user.delete).not.toHaveBeenCalled();
		});

		it('TOTP activé, phrase + mot de passe corrects mais MAUVAIS code : compte intact', async () => {
			expect.assertions(3);

			const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
			const secretBase32 = generateTotpSecretBase32();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secretBase32)
			});

			const result = (await deleteWith({
				confirmation: 'SUPPRIMER',
				currentPassword: 'mot-de-passe-long',
				code: '000000'
			})) as { status: number; data: { deleteError: string } };

			expect(result.status).toBe(400);
			expect(tx.user.delete).not.toHaveBeenCalled();
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.10');
		});

		it('TOTP activé, phrase + mot de passe + code corrects : supprime', async () => {
			expect.assertions(3);

			const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
			const OTPAuth = await import('otpauth');
			const secretBase32 = generateTotpSecretBase32();
			const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
			const code = totp.generate();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secretBase32)
			});
			tx.session.deleteMany.mockResolvedValue({ count: 1 });
			tx.transaction.deleteMany.mockResolvedValue({ count: 0 });
			tx.user.delete.mockResolvedValue({ id: 'user-a' });

			await expect(
				deleteWith({ confirmation: 'SUPPRIMER', currentPassword: 'mot-de-passe-long', code })
			).rejects.toMatchObject({ status: 303, location: '/login' });

			expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: 'user-a' } });
			expect(rateLimit.recordReauthAttempt).not.toHaveBeenCalled();
		});

		it('MAUVAISE phrase : erreur de confirmation, secret jamais vérifié ni compté', async () => {
			expect.assertions(4);

			const result = (await deleteWith({
				confirmation: 'NON',
				currentPassword: 'mot-de-passe-long'
			})) as { status: number; data: { deleteError: string } };

			expect(result.status).toBe(400);
			expect(result.data.deleteError).toBe('Confirmation obligatoire.');
			expect(tx.user.delete).not.toHaveBeenCalled();
			// Phrase is checked BEFORE the limiter: a mistyped confirmation must not burn an attempt,
			// nor even read the account, so the owner cannot lock themselves out by fumbling the word.
			expect(rateLimit.recordReauthAttempt).not.toHaveBeenCalled();
		});

		it('limiteur déclenché : refus immédiat, aucun accès au secret, aucune suppression', async () => {
			expect.assertions(5);

			rateLimit.isReauthRateLimited.mockResolvedValueOnce(true);

			const result = (await deleteWith({
				confirmation: 'SUPPRIMER',
				currentPassword: 'mot-de-passe-long'
			})) as { status: number; data: { deleteError: string } };

			expect(result.status).toBe(400);
			expect(result.data.deleteError).toBe(
				'Trop de tentatives. Réessayer dans quelques minutes, ou se déconnecter en cas de doute.'
			);
			// Short-circuits before the expensive verify: findUnique is never reached.
			expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
			expect(tx.user.delete).not.toHaveBeenCalled();
			expect(rateLimit.isReauthRateLimited).toHaveBeenCalledWith('session-a');
		});
	});

	// The three siblings PRE-DATE #220: they already re-verified a secret with no counter. The sweep
	// wires them into the same limiter. These prove the gate reaches each one (short-circuits when
	// tripped) and that a wrong secret is counted.
	describe('re-auth limiter wiring on the pre-existing siblings (#220 sweep)', () => {
		it('changePassword : un mauvais mot de passe compte une tentative', async () => {
			expect.assertions(2);
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({ passwordHash });

			const result = (await runAction('changePassword', {
				input: {
					currentPassword: 'faux',
					newPassword: 'nouveau-mot-de-passe',
					confirmPassword: 'nouveau-mot-de-passe'
				}
			})) as { status: number };

			expect(result.status).toBe(400);
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.10');
		});

		it('changePassword : limiteur déclenché court-circuite avant la vérification', async () => {
			expect.assertions(2);
			rateLimit.isReauthRateLimited.mockResolvedValueOnce(true);

			const result = (await runAction('changePassword', {
				input: {
					currentPassword: 'x',
					newPassword: 'nouveau-mot-de-passe',
					confirmPassword: 'nouveau-mot-de-passe'
				}
			})) as { status: number; data: { passwordError: string } };

			expect(result.data.passwordError).toBe(
				'Trop de tentatives. Réessayer dans quelques minutes, ou se déconnecter en cas de doute.'
			);
			expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
		});

		it('disableTotp : un mauvais mot de passe compte une tentative', async () => {
			expect.assertions(2);
			const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
			const secretBase32 = generateTotpSecretBase32();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secretBase32)
			});

			const result = (await runAction('disableTotp', {
				input: { currentPassword: 'faux', code: '000000' }
			})) as { status: number };

			expect(result.status).toBe(400);
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.10');
		});

		it('confirmTotpSetup : un mauvais mot de passe compte une tentative', async () => {
			expect.assertions(2);
			const { generateTotpSecretBase32 } = await import('$lib/server/auth/totp');
			const OTPAuth = await import('otpauth');
			const secretBase32 = generateTotpSecretBase32();
			const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
			const code = totp.generate();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({ passwordHash });

			const result = (await runAction('confirmTotpSetup', {
				input: { currentPassword: 'faux', secretBase32, code }
			})) as { status: number };

			expect(result.status).toBe(400);
			expect(rateLimit.recordReauthAttempt).toHaveBeenCalledWith('session-a', '203.0.113.10');
		});
	});

	describe('the receipts of a restored backup (#1459)', () => {
		const sendReceipt = async (receipt: File | string | null) => {
			const formData = new FormData();
			if (receipt !== null) formData.set('receipt', receipt);
			return (await actions.returnReceipt({
				locals: { user: { id: 'user-a' } },
				request: new Request('http://localhost/settings', { method: 'POST', body: formData })
			} as never)) as { status?: number; data?: { returnReason: string }; returned?: boolean };
		};

		it('stores a file for the signed-in member', async () => {
			expect(await sendReceipt(new File([new Uint8Array([1, 2, 3])], 'receipt'))).toEqual({
				returned: true
			});
			const [userId, bytes] = receiptsService.returnReceiptFile.mock.calls[0];
			expect(userId).toBe('user-a');
			expect([...bytes]).toEqual([1, 2, 3]);
		});

		it('refuses a member who sends too much, before reading the form', async () => {
			const form = vi.fn();
			const headers = { get: () => String(3_000_000_000) };
			const send = (request: object) => actions.returnReceipt({ locals: { user: { id: 'user-loop' } }, request } as never); // prettier-ignore
			await send({ headers, formData: async () => new FormData() });
			expect(await send({ headers, formData: form })).toMatchObject({
				status: 429,
				data: { returnReason: 'busy' }
			});
			expect(form).not.toHaveBeenCalled();
		});

		it('says why a file was not taken', async () => {
			receiptsService.returnReceiptFile.mockResolvedValueOnce({ ok: false, reason: 'full' });
			expect(await sendReceipt(new File(['a'], 'receipt'))).toMatchObject({
				status: 400,
				data: { returnReason: 'full' }
			});
		});

		it.each([
			['a file over the limit', new File([new Uint8Array(20_000_001)], 'receipt')],
			['text in place of a file', 'receipt'],
			['nothing', null]
		])('refuses %s before reading it', async (_name, receipt) => {
			expect(await sendReceipt(receipt)).toMatchObject({ status: 400 });
			expect(receiptsService.returnReceiptFile).not.toHaveBeenCalled();
		});

		it.each([
			['data', [120, 340], 1],
			['preferences', [], 0]
		])('reads what the %s tab shows, and nothing for another tab', async (view, sizes, calls) => {
			receiptsService.missingReceipts.mockResolvedValue({ sizes: [120, 340], transactionIds: ['tx-1'] }); // prettier-ignore
			db.prisma.user.findUniqueOrThrow.mockResolvedValue({
				email: 'a@example.test',
				role: 'USER'
			});
			db.prisma.session.findMany.mockResolvedValue([]);
			const event = buildLoadEvent({ token: 'session-courante' });
			event.url = new URL(`http://localhost/settings?view=${view}`);
			transactionAccounts.mockClear().mockResolvedValue([{ id: 'account-1', name: 'Livret A' }]);
			const result = (await load(event as never)) as {
				missingReceipts: MissingReceipts;
				exportAccounts: unknown[];
			};
			expect(result.exportAccounts).toHaveLength(calls);
			for (const [asked] of transactionAccounts.mock.calls) expect(asked).toBe('user-a');
			expect(result.missingReceipts.sizes).toEqual(sizes);
			expect(receiptsService.missingReceipts).toHaveBeenCalledTimes(calls);
		});
	});

	it.each([
		['?view=data&backup=limit', true],
		['?view=data', false],
		['?view=account&backup=limit', false]
	])('says whether the backup was just refused: %s', async (query, refused) => {
		db.prisma.user.findUniqueOrThrow.mockResolvedValue({ email: 'a@example.test', role: 'USER' });
		db.prisma.session.findMany.mockResolvedValue([]);
		const event = buildLoadEvent({ token: 'session-courante' });
		event.url = new URL(`http://localhost/settings${query}`);
		expect(await load(event as never)).toMatchObject({ backupRefused: refused });
	});

	describe('restoreData', () => {
		// #228 put re-authentication ahead of the parse, so every test below that reaches the parse
		// posts the right password. Without it they would all be refused by re-authentication, and a
		// test asserting that some OTHER refusal did not happen would stay green for that reason.
		beforeEach(async () => {
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash: await hashPassword(RESTORE_PASSWORD),
				totpEnabled: false,
				totpSecretEncrypted: null
			});
		});

		it('refuse un envoi sans fichier', async () => {
			expect.assertions(2);

			const result = (await runRestoreAction(new FormData())) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe('Sélectionnez un fichier de sauvegarde à restaurer.');
		});

		it('refuse un fichier trop volumineux sans même tenter de le parser', async () => {
			expect.assertions(3);

			const bigFile = buildBackupFile('x'.repeat(20_000_001), 'backup.json');

			const result = (await runRestoreAction(buildBackupFormData(bigFile))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toContain('trop volumineux');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		/**
		 * #276. Added because the break-check found the hole: replacing the comparison in the action
		 * with `if (false)` left the whole of `parseBounds.spec.ts` GREEN. That file asserts the
		 * counter is correct and that it is called before `JSON.parse`, and neither of those is an
		 * assertion that its RESULT is acted on. A build computing the count and discarding it passed
		 * every test. This is the only thing that sees it.
		 *
		 * Asserted on the REASON, not on "it was refused": the byte cap, the malformed-JSON branch
		 * and the schema all refuse this file too, and three of those four refusals would send the
		 * user to the wrong place. The bomb here is deliberately WELL UNDER the 20 MB byte cap, so a
		 * refusal cannot be the size check firing.
		 */
		it('refuse une sauvegarde trop dense avant de la parser, en le disant', async () => {
			expect.assertions(4);

			// 2,000,001 values in about 3 MB: comfortably under the 20 MB cap, so the byte check
			// cannot be what refuses it, and one value over the default bound.
			const bomb = '[' + '{},'.repeat(1_000_000) + '{}]';
			const file = buildBackupFile(bomb);

			expect(bomb.length).toBeLessThan(20_000_000);

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toContain('trop d’entrées distinctes');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		it('restaure une sauvegarde légitime de la même taille que la précédente', async () => {
			expect.assertions(2);

			// THE POSITIVE HALF, and without it the test above is satisfied by a bound that refuses
			// every backup. Same order of magnitude in bytes, real record density, must go through.
			const rows = Array.from({ length: 8_000 }, (_, i) => ({
				id: `cmsqeu119${String(i).padStart(11, '0')}xk`,
				accountId: 'cmsqeu10k00afw8klhoez9xgy',
				label: `CARTE 12/03 CARREFOUR MARKET ${String(i).padStart(6, '0')} FACTURE 4512`,
				amountCents: -100
			}));
			const legitimate = JSON.stringify({ formatVersion: 1, transactions: rows });
			expect(legitimate.length).toBeGreaterThan(1_000_000);

			const result = await runRestoreAction(buildBackupFormData(buildBackupFile(legitimate)));

			// It gets PAST the density bound. It is then refused by the schema, which is correct and
			// is a different refusal: this fixture is not a complete backup. The assertion is that
			// the density message is not what came back.
			expect(JSON.stringify(result)).not.toContain('trop d’entrées distinctes');
		});

		it('rejette un JSON mal formé sans appeler restoreBackup', async () => {
			expect.assertions(3);

			const file = buildBackupFile('{ ceci nest pas du json');

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe('Le fichier n’est pas un JSON valide.');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		it('rejette un formatVersion différent de 1 sans appeler restoreBackup', async () => {
			expect.assertions(3);

			const file = buildBackupFile(JSON.stringify({ formatVersion: 2 }));

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe('Format de sauvegarde non supporté.');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		it('rejette un payload incomplet/mal typé (échec du schéma) sans appeler restoreBackup', async () => {
			expect.assertions(3);

			const file = buildBackupFile(
				JSON.stringify({
					formatVersion: 1,
					exportedAt: 'pas-une-date',
					userEmail: 'user-a@example.test',
					accounts: [],
					categories: [],
					importBatches: [],
					transactions: [],
					monthlyBudgets: [],
					categoryRules: [],
					categorizationRules: [],
					categoryNatureMappings: []
				})
			);

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe('Fichier de sauvegarde invalide ou corrompu.');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		/**
		 * #758: a backup whose date no engine stores faithfully is refused with THAT reason, not as
		 * « corrompu ». Such a file is not corrupt: an install on SQLite accepted a year 0000 row
		 * before #758 and exported it faithfully, and « corrompu » would send its owner looking for
		 * damage that is not there. Separates the range sentence from the generic one, and « refused
		 * before any write » from « restored ».
		 */
		it('rejette une sauvegarde portant une date hors plage, en le disant, sans appeler restoreBackup', async () => {
			expect.assertions(3);

			const file = buildBackupFile(
				JSON.stringify({
					formatVersion: 1,
					exportedAt: '0999-12-31T00:00:00.000Z',
					userEmail: 'user-a@example.test',
					accounts: [],
					categories: [],
					importBatches: [],
					transactions: [],
					monthlyBudgets: [],
					categoryRules: [],
					categorizationRules: [],
					categoryNatureMappings: []
				})
			);

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe(
				'Cette sauvegarde contient une date hors des années 1000 à 9999 (date d’export). Vos données n’ont pas été modifiées.'
			);
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		/**
		 * Two kinds of record can share one label: a net worth line and its snapshots are both
		 * « patrimoine ». The sentence names it once. Compared whole, so « (patrimoine, patrimoine) »
		 * is red: a substring assertion would pass straight over the doubled word.
		 */
		it('nomme une seule fois le patrimoine quand ses lignes et ses relevés sont hors plage', async () => {
			expect.assertions(2);

			const file = buildBackupFile(
				JSON.stringify({
					formatVersion: 1,
					exportedAt: new Date().toISOString(),
					userEmail: 'user-a@example.test',
					accounts: [],
					categories: [],
					importBatches: [],
					transactions: [],
					monthlyBudgets: [],
					categoryRules: [],
					categorizationRules: [],
					categoryNatureMappings: [],
					netWorthAccounts: [
						{
							id: 'nwa-1',
							name: 'Livret',
							type: 'savings',
							balanceCents: 100,
							deletedAt: '0026-05-01T00:00:00.000Z'
						}
					],
					netWorthSnapshots: [
						{
							id: 'nws-1',
							accountId: 'nwa-1',
							type: 'savings',
							balanceCents: 100,
							capturedAt: '0026-05-01T00:00:00.000Z'
						}
					]
				})
			);

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe(
				'Cette sauvegarde contient une date hors des années 1000 à 9999 (patrimoine). Vos données n’ont pas été modifiées.'
			);
		});

		it('rejette un payload contenant un champ non déclaré (ex. userId injecté) sans appeler restoreBackup', async () => {
			expect.assertions(3);

			const file = buildBackupFile(
				JSON.stringify({
					formatVersion: 1,
					exportedAt: new Date().toISOString(),
					userEmail: 'user-a@example.test',
					userId: 'user-b-vole',
					accounts: [],
					categories: [],
					importBatches: [],
					transactions: [],
					monthlyBudgets: [],
					categoryRules: [],
					categorizationRules: [],
					categoryNatureMappings: []
				})
			);

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe('Fichier de sauvegarde invalide ou corrompu.');
			expect(backupImport.restoreBackup).not.toHaveBeenCalled();
		});

		it('appelle restoreBackup avec le userId du user connecté, pas un userId venant du fichier', async () => {
			expect.assertions(4);

			backupImport.restoreBackup.mockResolvedValue({ deleted: 0, restored: 0 });
			const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				restoreSuccess: string;
			};

			expect(result).toEqual({
				restoreSuccess: 'Vos données ont été restaurées à partir de la sauvegarde.'
			});
			expect(backupImport.restoreBackup).toHaveBeenCalledTimes(1);
			expect(backupImport.restoreBackup.mock.calls[0][0]).toBe('user-a');
			// #249: the restore commits through the rotating commit, for the caller's own session, with
			// the restore's transaction budget passed through. Separates « restored and rotated in one
			// commit » from « restored in a plain transaction », which leaves the presented token live.
			const commit = (
				backupImport.restoreBackup.mock.calls[0] as unknown as [
					string,
					unknown,
					(change: () => Promise<void>, options: { timeout: number }) => Promise<void>
				]
			)[2];
			await commit(async () => {}, { timeout: 1 });
			expect(commitWithRotatedToken).toHaveBeenCalledWith(
				expect.objectContaining({ sessionId: 'session-a' }),
				expect.anything(),
				expect.any(Function),
				{ timeout: 1 }
			);
		});

		it('remonte une BackupImportError (incohérence référentielle) en erreur 400 sans planter', async () => {
			expect.assertions(2);

			backupImport.restoreBackup.mockRejectedValue(
				new backupImport.BackupImportError(
					'unknown_account',
					'Transaction "tx-1" référence un compte inconnu du fichier.'
				)
			);
			const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe(
				'Transaction "tx-1" référence un compte inconnu du fichier.'
			);
		});

		it('laisse remonter une erreur inattendue (non BackupImportError) au lieu de la masquer', async () => {
			expect.assertions(1);

			backupImport.restoreBackup.mockRejectedValue(new Error('panne disque'));
			const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));

			await expect(runRestoreAction(buildBackupFormData(file))).rejects.toThrow('panne disque');
		});

		it('catche un conflit d’unicité Prisma (doublon de catégorie) avec un message clair, sans fuite de détail brut', async () => {
			expect.assertions(3);

			const prismaUniqueError = Object.assign(
				new Error('Unique constraint failed on the fields: (`userId`,`name`)'),
				{
					code: 'P2002'
				}
			);
			backupImport.restoreBackup.mockRejectedValue(prismaUniqueError);
			const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));

			const result = (await runRestoreAction(buildBackupFormData(file))) as {
				status: number;
				data: { restoreError: string };
			};

			expect(result.status).toBe(400);
			expect(result.data.restoreError).toBe(
				"Le fichier contient un doublon de catégorie. Import annulé, vos données n'ont pas été modifiées."
			);
			expect(result.data.restoreError).not.toContain('P2002');
		});
	});

	describe('startTotpSetup / confirmTotpSetup / disableTotp', () => {
		it('startTotpSetup ne persiste rien : renvoie un secret et un QR sans écrire en DB', async () => {
			expect.assertions(3);

			const result = (await runAction('startTotpSetup', {})) as {
				totpSetupPending: { secretBase32: string; qrDataUrl: string };
			};

			expect(result.totpSetupPending.secretBase32.length).toBeGreaterThan(0);
			expect(result.totpSetupPending.qrDataUrl).toMatch(/^data:image\//);
			expect(db.prisma.user.update).not.toHaveBeenCalled();
		});

		it('confirmTotpSetup active le TOTP et renvoie 10 codes de récupération affichés une seule fois', async () => {
			expect.assertions(6);

			const { generateTotpSecretBase32 } = await import('$lib/server/auth/totp');
			const OTPAuth = await import('otpauth');
			const secretBase32 = generateTotpSecretBase32();
			const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
			// Read once: the step asserted below is the one this code was generated for.
			const now = Date.now();
			const code = totp.generate({ timestamp: now });
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({ passwordHash });

			const result = (await runAction('confirmTotpSetup', {
				input: { currentPassword: 'mot-de-passe-long', secretBase32, code }
			})) as { totpEnableSuccess: boolean; recoveryCodes: string[] };

			expect(result.totpEnableSuccess).toBe(true);
			expect(result.recoveryCodes).toHaveLength(10);
			expect(new Set(result.recoveryCodes).size).toBe(10);

			const updateArgs = tx.user.update.mock.calls[0][0];
			expect(updateArgs.data.totpEnabled).toBe(true);
			expect(updateArgs.data.totpSecretEncrypted).not.toContain(secretBase32);
			// #818: the confirming code's step, written in the same update as the secret.
			expect(updateArgs.data.totpLastUsedStep).toBe(Math.floor(now / 30_000));
		});

		it('confirmTotpSetup rejette un code invalide sans activer le TOTP, et renvoie un QR frais pour réessayer', async () => {
			expect.assertions(3);

			const { generateTotpSecretBase32 } = await import('$lib/server/auth/totp');
			const secretBase32 = generateTotpSecretBase32();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({ passwordHash });

			const result = (await runAction('confirmTotpSetup', {
				input: { currentPassword: 'mot-de-passe-long', secretBase32, code: '000000' }
			})) as unknown as {
				status: number;
				data: { totpSetupError: string; totpSetupPending?: { secretBase32: string } };
			};

			expect(result.status).toBe(400);
			expect(tx.user.update).not.toHaveBeenCalled();
			expect(result.data.totpSetupPending?.secretBase32).toBe(secretBase32);
		});

		it('confirmTotpSetup rejette un mauvais mot de passe sans activer le TOTP', async () => {
			expect.assertions(2);

			const { generateTotpSecretBase32 } = await import('$lib/server/auth/totp');
			const OTPAuth = await import('otpauth');
			const secretBase32 = generateTotpSecretBase32();
			const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
			const code = totp.generate();
			const passwordHash = await hashPassword('mot-de-passe-long');
			db.prisma.user.findUnique.mockResolvedValue({ passwordHash });

			const result = (await runAction('confirmTotpSetup', {
				input: { currentPassword: 'mauvais-mot-de-passe', secretBase32, code }
			})) as unknown as { status: number; data: { totpSetupError: string } };

			expect(result.status).toBe(400);
			expect(tx.user.update).not.toHaveBeenCalled();
		});

		it('disableTotp désactive le TOTP et supprime les codes de récupération sur mot de passe + code valides', async () => {
			expect.assertions(3);

			const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
			const OTPAuth = await import('otpauth');
			const secretBase32 = generateTotpSecretBase32();
			const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
			const code = totp.generate();
			const passwordHash = await hashPassword('mot-de-passe-long');

			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secretBase32)
			});

			const result = (await runAction('disableTotp', {
				input: { currentPassword: 'mot-de-passe-long', code }
			})) as { totpDisableSuccess: string };

			expect(result.totpDisableSuccess).toBeTruthy();
			expect(tx.user.updateMany.mock.calls[0][0].data).toMatchObject({
				totpEnabled: false,
				totpSecretEncrypted: null
			});
			expect(tx.recoveryCode.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-a' } });
		});

		it('disableTotp rejette un mauvais mot de passe sans désactiver le TOTP', async () => {
			expect.assertions(2);

			const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
			const secretBase32 = generateTotpSecretBase32();
			const passwordHash = await hashPassword('mot-de-passe-long');

			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secretBase32)
			});

			const result = (await runAction('disableTotp', {
				input: { currentPassword: 'mauvais-mot-de-passe', code: '123456' }
			})) as { status: number; data: { totpDisableError: string } };

			expect(result.status).toBe(400);
			expect(tx.user.updateMany).not.toHaveBeenCalled();
		});
	});

	describe('tag management', () => {
		it('loads the tag list scoped to the current user through listTagsWithCounts', async () => {
			expect.assertions(2);

			db.prisma.user.findUniqueOrThrow.mockResolvedValue({
				email: 'user-a@example.test',
				role: 'USER'
			});
			db.prisma.session.findMany.mockResolvedValue([]);
			tagsService.listTagsWithCounts.mockResolvedValue([
				{ id: 'tag-000001', name: 'Portugal', colorToken: 'lagoon', transactionCount: 3 }
			]);

			const result = (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
				tags: Array<{ id: string; name: string; colorToken: string; transactionCount: number }>;
			};

			expect(tagsService.listTagsWithCounts).toHaveBeenCalledWith('user-a');
			expect(result.tags).toEqual([
				{ id: 'tag-000001', name: 'Portugal', colorToken: 'lagoon', transactionCount: 3 }
			]);
		});

		describe('renameTag', () => {
			it('renames on ok', async () => {
				expect.assertions(2);

				tagsService.renameTag.mockResolvedValue('ok');

				const result = await runAction('renameTag', {
					token: 'session-courante',
					input: { id: 'tag-000001', newName: 'Portugal 2026' }
				});

				expect(tagsService.renameTag).toHaveBeenCalledWith('user-a', 'tag-000001', 'Portugal 2026');
				expect(result).toEqual({ tagsSuccess: 'Étiquette renommée.' });
			});

			it('rejects a malformed id without calling the service', async () => {
				expect.assertions(2);

				const result = (await runAction('renameTag', {
					token: 'session-courante',
					input: { id: '', newName: 'Portugal' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(tagsService.renameTag).not.toHaveBeenCalled();
			});

			it('reports a duplicate name as 400', async () => {
				expect.assertions(2);

				tagsService.renameTag.mockResolvedValue('duplicate');

				const result = (await runAction('renameTag', {
					token: 'session-courante',
					input: { id: 'tag-000001', newName: 'Portugal' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(result.data.tagsError).toBe('Ce nom existe déjà.');
			});

			it('reports an empty normalized name as 400', async () => {
				expect.assertions(2);

				tagsService.renameTag.mockResolvedValue('empty-name');

				const result = (await runAction('renameTag', {
					token: 'session-courante',
					input: { id: 'tag-000001', newName: '   ' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(result.data.tagsError).toBe('Nom invalide (1–60 caractères).');
			});

			it('reports not-found as a generic 404, not distinguishing "gone" from "not yours"', async () => {
				expect.assertions(4);

				tagsService.renameTag.mockResolvedValue('not-found');

				const neverExisted = (await runAction('renameTag', {
					token: 'session-courante',
					input: { id: 'tag-never-existed', newName: 'Portugal' }
				})) as { status: number; data: { tagsError: string } };
				const belongsToSomeoneElse = (await runAction('renameTag', {
					token: 'session-courante',
					input: { id: 'tag-owned-by-user-b', newName: 'Portugal' }
				})) as { status: number; data: { tagsError: string } };

				expect(neverExisted.status).toBe(404);
				expect(belongsToSomeoneElse.status).toBe(404);
				expect(neverExisted.data.tagsError).toBe('Étiquette introuvable.');
				// Byte-identical to the "never existed" response: no id-dependent branching, no
				// enumeration of which case it is.
				expect(belongsToSomeoneElse).toEqual(neverExisted);
			});
		});

		describe('recolorTag', () => {
			it('recolors on ok', async () => {
				expect.assertions(2);

				tagsService.recolorTag.mockResolvedValue('ok');

				const result = await runAction('recolorTag', {
					token: 'session-courante',
					input: { id: 'tag-000001', colorToken: 'azure' }
				});

				expect(tagsService.recolorTag).toHaveBeenCalledWith('user-a', 'tag-000001', 'azure');
				expect(result).toEqual({ tagsSuccess: 'Couleur mise à jour.' });
			});

			it('rejects a malformed id without calling the service', async () => {
				expect.assertions(2);

				const result = (await runAction('recolorTag', {
					token: 'session-courante',
					input: { id: '', colorToken: 'azure' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(tagsService.recolorTag).not.toHaveBeenCalled();
			});

			// Unreachable from the UI, which only ever submits one of the palette swatches. Tested
			// anyway: the UI is not the enforcement, the service's closed-set check is.
			it('rejects a colour outside the closed palette, even though the UI cannot send one', async () => {
				expect.assertions(2);

				tagsService.recolorTag.mockResolvedValue('invalid-color');

				const result = (await runAction('recolorTag', {
					token: 'session-courante',
					input: { id: 'tag-000001', colorToken: '#ff0000' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(result.data.tagsError).toBe('Couleur invalide.');
			});

			it('reports not-found as a generic 404, not distinguishing "gone" from "not yours"', async () => {
				expect.assertions(1);

				tagsService.recolorTag.mockResolvedValue('not-found');

				const neverExisted = await runAction('recolorTag', {
					token: 'session-courante',
					input: { id: 'tag-never-existed', colorToken: 'azure' }
				});
				const belongsToSomeoneElse = await runAction('recolorTag', {
					token: 'session-courante',
					input: { id: 'tag-owned-by-user-b', colorToken: 'azure' }
				});

				expect(belongsToSomeoneElse).toEqual(neverExisted);
			});
		});

		describe('deleteTag', () => {
			it('deletes on ok', async () => {
				expect.assertions(2);

				tagsService.deleteTag.mockResolvedValue('ok');

				const result = await runAction('deleteTag', {
					token: 'session-courante',
					input: { id: 'tag-000001' }
				});

				expect(tagsService.deleteTag).toHaveBeenCalledWith('user-a', 'tag-000001');
				expect(result).toEqual({ tagsSuccess: 'Étiquette supprimée.' });
			});

			it('rejects a malformed id without calling the service', async () => {
				expect.assertions(2);

				const result = (await runAction('deleteTag', {
					token: 'session-courante',
					input: { id: '' }
				})) as { status: number; data: { tagsError: string } };

				expect(result.status).toBe(400);
				expect(tagsService.deleteTag).not.toHaveBeenCalled();
			});

			it('reports not-found as a generic 404, not distinguishing "gone" from "not yours"', async () => {
				expect.assertions(1);

				tagsService.deleteTag.mockResolvedValue('not-found');

				const neverExisted = await runAction('deleteTag', {
					token: 'session-courante',
					input: { id: 'tag-never-existed' }
				});
				const belongsToSomeoneElse = await runAction('deleteTag', {
					token: 'session-courante',
					input: { id: 'tag-owned-by-user-b' }
				});

				expect(belongsToSomeoneElse).toEqual(neverExisted);
			});
		});
	});

	/**
	 * #326 — the remembered correspondances, and the escape hatch the cap owes.
	 *
	 * The store's userId scoping is asserted against a REAL database in `store.db-smoke.ts`
	 * (including Bob naming Alice's id, on all three engines). What only this level can show is
	 * that the route hands the store the CALLER's id rather than one from the request, and that
	 * each outcome becomes the right response.
	 */
	describe('remembered column mappings', () => {
		it('loads them scoped to the current user, shaped for the page', async () => {
			expect.assertions(3);

			mappingStore.listColumnMappings.mockResolvedValue([
				{
					id: 'm1',
					matchBy: 'name',
					dateColumn: 'date operation',
					labelColumn: 'libelle',
					amountColumn: 'montant',
					categoryColumn: null,
					dateIndex: null,
					labelIndex: null,
					amountIndex: null,
					categoryIndex: null,
					columnCount: 4,
					useCount: 3,
					lastUsedAt: new Date('2026-08-15T10:00:00Z'),
					createdAt: new Date('2026-08-01T10:00:00Z'),
					_count: { importBatches: 2 }
				}
			]);

			db.prisma.user.findUniqueOrThrow.mockResolvedValue({
				email: 'user-a@example.test',
				role: 'USER'
			});
			db.prisma.session.findMany.mockResolvedValue([]);
			tagsService.listTagsWithCounts.mockResolvedValue([]);

			const result = (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
				columnMappings: Array<Record<string, unknown>>;
			};

			// The CALLER's id, never one read off the request.
			expect(mappingStore.listColumnMappings).toHaveBeenCalledWith('user-a');
			expect(result.columnMappings).toHaveLength(1);
			// `_count.importBatches` flattened onto the view the confirmation reads.
			expect(result.columnMappings[0]).toMatchObject({
				id: 'm1',
				matchBy: 'name',
				columns: { date: 'date operation', label: 'libelle', amount: 'montant' },
				importBatchCount: 2
			});
		});

		it('carries the cap so the list can say how many of how many', async () => {
			expect.assertions(1);

			mappingStore.resolveColumnMappingsPerUser.mockReturnValue(50);
			db.prisma.account.findMany.mockResolvedValue([]);
			netWorthService.readLinkableNetWorthAccounts.mockResolvedValue([]);
			db.prisma.user.findUniqueOrThrow.mockResolvedValue({
				email: 'user-a@example.test',
				role: 'USER'
			});
			db.prisma.session.findMany.mockResolvedValue([]);
			tagsService.listTagsWithCounts.mockResolvedValue([]);

			const result = (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
				columnMappingCap: number;
			};

			expect(result.columnMappingCap).toBe(50);
		});

		it('forgets one, passing the caller id and not a client-supplied one', async () => {
			expect.assertions(2);

			const result = await runAction('deleteColumnMapping', {
				token: 'session-courante',
				input: { id: 'mapping-1' }
			});

			expect(mappingStore.deleteColumnMapping).toHaveBeenCalledWith('user-a', 'mapping-1');
			expect(result).toMatchObject({ columnMappingSuccess: expect.any(String) });
		});

		it('refuses an empty id before it reaches the store', async () => {
			expect.assertions(2);

			const result = await runAction('deleteColumnMapping', {
				token: 'session-courante',
				input: { id: '  ' }
			});

			expect(mappingStore.deleteColumnMapping).not.toHaveBeenCalled();
			expect(result.status).toBe(400);
		});

		/**
		 * The direction this change is NOT moving in.
		 *
		 * A mapping that is not the caller's must be indistinguishable from one that never
		 * existed, or the response answers "does this id exist" for an id the caller does not own.
		 * The store returns `not-found` for both; this asserts the route does not then invent a
		 * difference in its own reply.
		 */
		it("answers the same for another user's mapping as for one that never existed", async () => {
			expect.assertions(1);

			mappingStore.deleteColumnMapping.mockResolvedValue('not-found');

			const neverExisted = await runAction('deleteColumnMapping', {
				token: 'session-courante',
				input: { id: 'mapping-never-existed' }
			});
			const belongsToSomeoneElse = await runAction('deleteColumnMapping', {
				token: 'session-courante',
				input: { id: 'mapping-owned-by-user-b' }
			});

			expect(belongsToSomeoneElse).toEqual(neverExisted);
		});
	});

	describe('the remembered accounts (#599)', () => {
		it('hands the page the rows listed for the CALLER', async () => {
			expect.assertions(2);
			accountMemory.listRememberedAccounts.mockResolvedValue([
				{ id: 'ra-1', fragment: '0185', accountName: 'Compte joint', useCount: 3 }
			]);
			db.prisma.session.findMany.mockResolvedValue([]);
			tagsService.listTagsWithCounts.mockResolvedValue([]);

			const result = (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
				rememberedAccounts: Array<Record<string, unknown>>;
			};

			expect(accountMemory.listRememberedAccounts).toHaveBeenCalledWith('user-a');
			expect(result.rememberedAccounts).toHaveLength(1);
		});

		it('forgets one with the caller id, and says so', async () => {
			expect.assertions(2);
			accountMemory.forgetRememberedAccount.mockResolvedValue('forgotten');

			const result = await runAction('forgetRememberedAccount', {
				token: 'session-courante',
				input: { id: 'remembered-1' }
			});

			expect(accountMemory.forgetRememberedAccount).toHaveBeenCalledWith('user-a', 'remembered-1');
			expect(result).toMatchObject({
				rememberedAccountSuccess: m.settings_remembered_accounts_success_forgotten()
			});
		});

		it('answers not-found, and never reaches the store, for an empty id', async () => {
			expect.assertions(2);

			const result = await runAction('forgetRememberedAccount', {
				token: 'session-courante',
				input: { id: '  ' }
			});

			expect(accountMemory.forgetRememberedAccount).not.toHaveBeenCalled();
			expect(result.status).toBe(404);
		});
	});
});

/**
 * S1 (#253, #228, R3 on #841): every settings action in `REAUTH_FACTORS`, driven through the REAL
 * action with every refusal reason its factors allow.
 *
 * ENUMERATED FROM THE REGISTRY. The cases below are keyed by action name and a test asserts the key
 * set equals the registry's settings half, so an action added to `REAUTH_FACTORS` without a case
 * here, or a case for an action that no longer re-authenticates, fails the first test rather than
 * leaving a row unexercised.
 *
 * Per action and reason, four observations, each separating two states:
 * - the helper's REASON, read off the spy: « refused because the code was wrong » vs « refused
 *   for some other reason that happens to look the same on screen »;
 * - the sentence equals `reauthRefusalMessage` for that outcome, and one sentence per action
 *   across reasons (#854 class 2): « generic » vs « names the factor that failed »;
 * - nothing was written: « refused » vs « refused after the write already happened »;
 * - an attempt was recorded for a wrong factor and not for a missing one.
 * The calibration case (the right secrets) is what makes « nothing was written » able to fail:
 * the same request with the right password and code DOES reach the write.
 */
describe('S1: each re-authenticating settings action, through the real action', () => {
	const PASSWORD = 'mot-de-passe-du-compte';
	let passwordHash = '';
	let storedSecret = '';
	let storedSecretEncrypted = '';
	const enrollingSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

	async function totpCode(secretBase32: string, offsetSteps = 0): Promise<string> {
		const OTPAuth = await import('otpauth');
		const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secretBase32) });
		return totp.generate({ timestamp: Date.now() + offsetSteps * 30_000 });
	}

	/** Six digits outside the ±1 window: ten steps ahead is never accepted. */
	async function wrongCode(secretBase32: string): Promise<string> {
		return totpCode(secretBase32, 10);
	}

	type SettingsReauthAction = Exclude<
		keyof typeof reauth.REAUTH_FACTORS,
		| 'deleteUser'
		| 'resetPassword'
		| 'liftInferenceHalt'
		| 'createAccessToken'
		| 'pushOn'
		| 'mailCode'
		| 'saveSecuritySetting'
		| 'saveInstanceSetting'
	>;

	interface Case {
		/** The action's own fields, valid, so only the credentials decide. */
		fields: () => Record<string, string> | Promise<Record<string, string>>;
		/** Whose code the form carries: the stored secret, or the one being enrolled. */
		codeFrom: 'stored' | 'enrolling';
		errorKey: string;
		/** Every write the action would make. None may be called on a refusal. */
		writes: () => Array<{ mock: { calls: unknown[] } }>;
		/** Runs the action; restoreData posts a file, the rest a plain form. */
		post?: (fields: Record<string, string>) => Promise<unknown>;
		/**
		 * The account the action runs against has no second factor. Only enrolment needs it: it is
		 * refused on an account that already has one (the contradiction pass on S1).
		 */
		withoutTotp?: true;
	}

	const CASES: Record<SettingsReauthAction, Case> = {
		revokeSession: {
			fields: () => ({ sessionId: 'session-cible' }),
			codeFrom: 'stored',
			errorKey: 'sessionsError',
			// The lookup of the posted id counts as a write: a caller who proved nothing must not reach
			// it. The other read of the same model is the caller's own confirmation window.
			writes: () => [
				tx.session.updateMany,
				{
					mock: {
						calls: db.prisma.session.findFirst.mock.calls.filter((call) =>
							JSON.stringify(call).includes('session-cible')
						)
					}
				}
			]
		},
		revokeOtherSessions: {
			fields: () => ({}),
			codeFrom: 'stored',
			errorKey: 'sessionsError',
			writes: () => [tx.session.updateMany]
		},
		changePassword: {
			fields: () => ({
				newPassword: 'nouveau-mot-de-passe-solide',
				confirmPassword: 'nouveau-mot-de-passe-solide'
			}),
			codeFrom: 'stored',
			errorKey: 'passwordError',
			writes: () => [tx.user.update, tx.session.updateMany]
		},
		deleteAccount: {
			fields: () => ({ confirmation: 'SUPPRIMER' }),
			codeFrom: 'stored',
			errorKey: 'deleteError',
			writes: () => [tx.user.delete, tx.session.deleteMany, tx.transaction.deleteMany]
		},
		disableTotp: {
			fields: () => ({}),
			codeFrom: 'stored',
			errorKey: 'totpDisableError',
			writes: () => [tx.user.updateMany, tx.recoveryCode.deleteMany]
		},
		confirmTotpSetup: {
			fields: () => ({ secretBase32: enrollingSecret }),
			codeFrom: 'enrolling',
			errorKey: 'totpSetupError',
			writes: () => [tx.user.update, tx.recoveryCode.createMany],
			withoutTotp: true
		},
		replaceTotp: {
			fields: async () => ({
				secretBase32: enrollingSecret,
				newCode: await totpCode(enrollingSecret)
			}),
			codeFrom: 'stored',
			errorKey: 'totpSetupError',
			writes: () => [tx.user.update, tx.recoveryCode.createMany]
		},
		restoreData: {
			fields: () => ({}),
			codeFrom: 'stored',
			errorKey: 'restoreError',
			writes: () => [backupImport.restoreBackup],
			post: (fields) => {
				const formData = new FormData();
				formData.set('backupFile', buildBackupFile(JSON.stringify(buildValidBackupPayload())));
				for (const [key, value] of Object.entries(fields)) formData.set(key, value);
				return invokeAction('restoreData', {
					cookies: buildCookies('session-courante'),
					request: new Request('http://localhost/settings', { method: 'POST', body: formData }),
					locals: {
						user: {
							id: 'user-a',
							email: 'user-a@example.test',
							role: 'USER',
							sessionId: 'session-a'
						}
					}
				});
			}
		}
	};

	type Credentials = { password?: string; code?: string };

	async function post(action: SettingsReauthAction, credentials: Credentials) {
		const testCase = CASES[action];
		if (testCase.withoutTotp) {
			db.prisma.user.findUnique.mockResolvedValue({
				passwordHash,
				totpEnabled: false,
				totpSecretEncrypted: null
			});
		}
		const fields: Record<string, string> = { ...(await testCase.fields()) };
		if (credentials.password !== undefined) fields.currentPassword = credentials.password;
		if (credentials.code !== undefined) fields.code = credentials.code;
		if (testCase.post) return testCase.post(fields);
		return runAction(action, { token: 'session-courante', input: fields });
	}

	async function credentialsFor(
		action: SettingsReauthAction,
		reason:
			| 'right'
			| 'wrong-password'
			| 'missing-password'
			| 'missing-totp'
			| 'wrong-totp'
			| 'confirmation-needed'
	): Promise<Credentials> {
		const secret = CASES[action].codeFrom === 'enrolling' ? enrollingSecret : storedSecret;
		if (reauth.REAUTH_FACTORS[action] === 'one-factor') {
			if (reason === 'right') return { password: PASSWORD };
			if (reason === 'wrong-password') return { password: 'pas-le-bon' };
			return reason === 'wrong-totp' ? { code: await wrongCode(secret) } : {};
		}
		const rightCode = await totpCode(secret);
		switch (reason) {
			case 'right':
				return { password: PASSWORD, code: rightCode };
			case 'wrong-password':
				return { password: 'pas-le-bon', code: rightCode };
			case 'missing-password':
				return { code: rightCode };
			case 'missing-totp':
			case 'confirmation-needed':
				return { password: PASSWORD };
			case 'wrong-totp':
				return { password: PASSWORD, code: await wrongCode(secret) };
		}
	}

	function reasonsFor(action: SettingsReauthAction) {
		return reauth.REAUTH_FACTORS[action] === 'one-factor'
			? (['wrong-password', 'wrong-totp', 'confirmation-needed'] as const)
			: (['wrong-password', 'missing-password', 'missing-totp', 'wrong-totp'] as const);
	}

	const ACTIONS = Object.keys(CASES) as SettingsReauthAction[];
	const ROWS = ACTIONS.flatMap((action) =>
		reasonsFor(action).map((reason) => [action, reason] as const)
	);

	beforeAll(async () => {
		passwordHash = await hashPassword(PASSWORD);
		const { generateTotpSecretBase32, encryptTotpSecret } = await import('$lib/server/auth/totp');
		storedSecret = generateTotpSecretBase32();
		storedSecretEncrypted = encryptTotpSecret(storedSecret);
	});

	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
		rateLimit.isReauthRateLimited.mockReset();
		rateLimit.isReauthRateLimited.mockResolvedValue(false);
		rateLimit.recordReauthAttempt.mockReset();
		rateLimit.recordReauthAttempt.mockResolvedValue(undefined);
		// One account with a second factor, so every TOTP reason is reachable on every action that
		// asks for one. The password-only actions must ignore it.
		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash,
			totpEnabled: true,
			totpSecretEncrypted: storedSecretEncrypted
		});
		db.prisma.session.findFirst.mockResolvedValue({ id: 'autre-session' });
		tx.session.updateMany.mockResolvedValue({ count: 1 });
		backupImport.restoreBackup.mockResolvedValue({ deleted: 0, restored: 0 });
	});

	it('has a case for exactly the settings half of REAUTH_FACTORS, each an action of this route', () => {
		const settingsHalf = Object.keys(reauth.REAUTH_FACTORS).filter((name) => name in actions);

		expect(ACTIONS.sort()).toEqual(settingsHalf.sort());
		// The rest of the registry is covered beside its own route: admin, settings/api, settings/alerts.
		expect(Object.keys(reauth.REAUTH_FACTORS).filter((name) => !(name in actions))).toEqual([
			'deleteUser',
			'resetPassword',
			'liftInferenceHalt',
			'createAccessToken',
			'pushOn',
			'mailCode',
			'saveSecuritySetting',
			'saveInstanceSetting'
		]);
	});

	it.each(ACTIONS)('calibration: %s with the right secrets reaches its write', async (action) => {
		const outcome = post(action, await credentialsFor(action, 'right'));
		// deleteAccount answers with its redirect to /login; the others return.
		await outcome.catch((thrown: { status?: number }) => {
			if (thrown?.status !== 303) throw thrown;
		});

		// Enrolment's success also carries the judged code's step (#818), for the enabling write.
		await expect(vi.mocked(reauth.reauthenticate).mock.results[0]?.value).resolves.toEqual({
			ok: true,
			...(action === 'confirmTotpSetup' && { totpStep: expect.any(Number) }),
			...(reauth.REAUTH_FACTORS[action] === 'one-factor' && {
				accessConfirmedUntil: expect.any(Date)
			})
		});
		const written = CASES[action].writes().some((write) => write.mock.calls.length > 0);
		expect(written).toBe(true);
	});

	// #938, #1082: what an investigation of a taken account looks for first. `revokeSession` is told
	// one session ended, and the others as many as the fake ends.
	const ACCOUNT_LINES = [
		'authn_password_change',
		'budgetpilot.authn.second_factor_change',
		'budgetpilot.session.revoked'
	];
	type AccountLine = { event: string; attributes: Record<string, unknown> };
	const accountLines = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as unknown as AccountLine)
			.filter(({ event }) => ACCOUNT_LINES.includes(event));
	const ended = ['budgetpilot.session.revoked', { 'budgetpilot.session.count': 1 }] as const;
	const changed = (event: string, change: string) =>
		[event, { 'budgetpilot.authn.change': change }] as const;
	it.each([
		['revokeSession', [ended]],
		['revokeOtherSessions', [ended]],
		['changePassword', [changed('authn_password_change', 'settings'), ended]],
		['disableTotp', [changed('budgetpilot.authn.second_factor_change', 'disabled'), ended]],
		['confirmTotpSetup', [changed('budgetpilot.authn.second_factor_change', 'enabled'), ended]],
		['replaceTotp', [changed('budgetpilot.authn.second_factor_change', 'replaced'), ended]]
	] as const)('%s logs what it changed, once committed', async (action, expected) => {
		await post(action, await credentialsFor(action, 'right'));
		expect(accountLines()).toEqual(
			expected.map(([event, attributes]) => ({
				event,
				attributes: { 'budgetpilot.user.pseudonym': logUserPseudonym('user-a'), ...attributes }
			}))
		);

		// The commit refuses after the change ran, as the real one does for a session ended meanwhile.
		logWriter.log.mockClear();
		vi.mocked(commitWithRotatedToken).mockImplementationOnce(async (_user, _cookies, change) => {
			await change(tx as never);
			throw new Error('session ended');
		});
		await expect(post(action, await credentialsFor(action, 'right'))).rejects.toThrow();
		expect(accountLines()).toEqual([]);
	});

	it.each(ROWS)('%s refuses %s with its reason, one sentence, and no write', async (a, r) => {
		const action = a as SettingsReauthAction;
		const reason = r as (typeof ROWS)[number][1];

		const result = (await post(action, await credentialsFor(action, reason))) as {
			status: number;
			data: Record<string, string>;
		};

		const decided = await vi.mocked(reauth.reauthenticate).mock.results[0]?.value;
		expect(decided).toMatchObject({ ok: false, reason });
		expect(result.status).toBe(400);
		// Replacing two-factor posts two codes, so its sentence names the one that is judged here.
		const named = action === 'replaceTotp' ? [m.settings_mfa_error_current_proof] : [];
		expect(result.data[CASES[action].errorKey]).toBe(
			reauth.reauthRefusalMessage(decided, ...named)
		);
		for (const write of CASES[action].writes()) expect(write.mock.calls).toEqual([]);
		expect(accountLines()).toEqual([]);
		// One factor claims its attempt before judging and keeps it when wrong; the others record after.
		const kept = rateLimit.settleAttempt.mock.calls.filter(([, wrong]) => wrong).length;
		expect(rateLimit.recordReauthAttempt.mock.calls.length + kept).toBe(
			reason.startsWith('wrong') ? 1 : 0
		);
	});

	// Class 2 across reasons, compared to EACH OTHER rather than to a literal (#854, « What would
	// close this », point 2): a sentence that differed by reason would tell a stolen session which
	// factor it got right.
	// One-factor actions are out: the person chose which single factor to type, so naming it says nothing.
	const TWO_FACTOR = ACTIONS.filter((action) => reauth.REAUTH_FACTORS[action] !== 'one-factor');
	it.each(TWO_FACTOR)('%s says the same sentence whatever failed', async (action) => {
		const sentences = new Set<string>();
		for (const reason of reasonsFor(action)) {
			vi.clearAllMocks();
			db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
			const result = (await post(action, await credentialsFor(action, reason))) as {
				data: Record<string, string>;
			};
			sentences.add(result.data[CASES[action].errorKey]);
		}

		expect(sentences.size).toBe(1);
	});

	// The contradiction pass on S1, through the real action: the right password and a valid code
	// from a secret the CALLER chose, on an account that already has a second factor. Before the
	// fix this replaced the factor and returned fresh recovery codes. Separates « refused, nothing
	// written » from « the factor and the recovery codes taken over with the password alone ».
	it('confirmTotpSetup over an existing second factor is refused and writes nothing', async () => {
		const result = (await runAction('confirmTotpSetup', {
			token: 'session-courante',
			input: {
				secretBase32: enrollingSecret,
				currentPassword: PASSWORD,
				code: await totpCode(enrollingSecret)
			}
		})) as { status: number; data: Record<string, unknown> };

		await expect(vi.mocked(reauth.reauthenticate).mock.results[0]?.value).resolves.toMatchObject({
			ok: false,
			reason: 'totp-already-enabled'
		});
		expect(result.status).toBe(400);
		expect(result.data.totpSetupError).toBe(m.settings_mfa_error_already_enabled());
		expect(result.data.recoveryCodes).toBeUndefined();
		for (const write of CASES.confirmTotpSetup.writes()) expect(write.mock.calls).toEqual([]);
	});
});

/**
 * #904: the account has two-factor on and its stored secret no longer decrypts (the encryption key
 * was rotated). The settings page must say so rather than show a factor it can no longer check, and
 * `disableTotp` accepts the password plus a RECOVERY CODE in that state and only in that state
 * (owner ruling 2026-10-08). The re-authentication runs for real; the account row and the limiter
 * are this file's fakes, and the recovery-code rows are `unusedRecoveryCodes` below.
 */
describe('#904: settings with a stored secret that does not decrypt', () => {
	const PASSWORD = 'mot-de-passe-du-compte';
	const RECOVERY_CODE = 'ABCDE-12345';
	let passwordHash = '';
	let recoveryCodeHash = '';
	let totp: typeof import('$lib/server/auth/totp');

	beforeAll(async () => {
		totp = await import('$lib/server/auth/totp');
		passwordHash = await hashPassword(PASSWORD);
		recoveryCodeHash = await totp.hashRecoveryCode(RECOVERY_CODE);
	});

	beforeEach(() => {
		vi.clearAllMocks();
		db.prisma.$transaction.mockImplementation(async (callback) => callback(tx));
		rateLimit.isReauthRateLimited.mockReset();
		rateLimit.isReauthRateLimited.mockResolvedValue(false);
		rateLimit.recordReauthAttempt.mockReset();
		rateLimit.recordReauthAttempt.mockResolvedValue(undefined);
		db.prisma.user.updateMany.mockResolvedValue({ count: 1 });
		db.prisma.session.findMany.mockResolvedValue([]);
		tagsService.listTagsWithCounts.mockResolvedValue([]);
		mappingStore.listColumnMappings.mockResolvedValue([]);
		mappingStore.resolveColumnMappingsPerUser.mockReturnValue(50);
		db.prisma.account.findMany.mockResolvedValue([]);
		netWorthService.readLinkableNetWorthAccounts.mockResolvedValue([]);
		unusedRecoveryCodes([{ id: 'code-1', codeHash: recoveryCodeHash }]);
	});

	/**
	 * The account's unused recovery codes, with the semantics of the only spender in the tree
	 * (`login/verify-totp`'s): a read of the caller's unused rows, then a conditional update by id.
	 * A clause the fake cannot model throws; an absent one is no filter, as in Prisma, and every row
	 * here is the caller's.
	 */
	function unusedRecoveryCodes(rows: Array<{ id: string; codeHash: string }>) {
		db.prisma.recoveryCode.findMany.mockImplementation(
			async (args: { where?: Record<string, unknown> }) => {
				const unmodelled = Object.keys(args?.where ?? {}).filter(
					(key) => key !== 'userId' && key !== 'usedAt'
				);
				if (unmodelled.length > 0) {
					throw new Error(`recoveryCode fake: cannot model where.${unmodelled.join(', where.')}`);
				}
				return rows;
			}
		);
		db.prisma.recoveryCode.updateMany.mockImplementation(
			async (args: { where?: { id?: unknown } }) => {
				if (typeof args?.where?.id !== 'string') {
					throw new Error('recoveryCode fake: cannot model an update not keyed by one id');
				}
				return { count: rows.some((row) => row.id === args.where?.id) ? 1 : 0 };
			}
		);
	}

	function unreadableSecret(): string {
		return ciphertextUnderAnotherKey(totp.generateTotpSecretBase32());
	}

	function readableSecret(): string {
		return totp.encryptTotpSecret(totp.generateTotpSecretBase32());
	}

	async function loadWith(factor: { totpEnabled: boolean; totpSecretEncrypted: string | null }) {
		db.prisma.user.findUniqueOrThrow.mockResolvedValue({
			email: 'user-a@example.test',
			role: 'USER'
		});
		// The factor columns are read by `readFactorState`, not by the load's own select.
		db.prisma.user.findUnique.mockResolvedValue(factor);
		return (await load(buildLoadEvent({ token: 'session-courante' }) as never)) as {
			mfa: unknown;
			access: unknown;
		};
	}
	const mfaFor = async (factor: Parameters<typeof loadWith>[0]) => (await loadWith(factor)).mfa;

	// What the log-out dialog offers. A code is offered only where one can pass: an unreadable factor
	// accepts none, so its link would lead to a field that refuses every code.
	it('load offers the code only for a factor that can be checked', async () => {
		const offered = async (totpEnabled: boolean, totpSecretEncrypted: string | null) =>
			(await loadWith({ totpEnabled, totpSecretEncrypted })).access;
		expect({
			disabled: await offered(false, null),
			enabled: await offered(true, readableSecret()),
			unreadable: await offered(true, unreadableSecret())
		}).toEqual({
			disabled: { confirmed: false, methods: ['password'] },
			enabled: { confirmed: false, methods: ['password', 'code'] },
			unreadable: { confirmed: false, methods: ['password'] }
		});
	});

	// Calibration of the fixture: the tests below are only about an UNREADABLE secret if it fails at
	// decryption under the application's key while the application's own ciphertext decrypts.
	it('calibration: the fixture fails at decryption, where the application ciphertext decrypts', () => {
		const secret = totp.generateTotpSecretBase32();
		let unreadable: string;
		try {
			totp.decryptTotpSecret(ciphertextUnderAnotherKey(secret));
			unreadable = 'decrypted';
		} catch (caught) {
			unreadable = (caught as Error).message;
		}
		expect({
			unreadable,
			readable: totp.decryptTotpSecret(totp.encryptTotpSecret(secret)) === secret
		}).toEqual({ unreadable: 'Unsupported state or unable to authenticate data', readable: true });
	});

	// Separates « a factor the server can no longer check » from « a working factor »: today both
	// read `{ enabled: true }`, and the page offers a disable that no code can pass.
	it('load reports the factor as unreadable when its stored secret is under another key', async () => {
		expect(await mfaFor({ totpEnabled: true, totpSecretEncrypted: unreadableSecret() })).toEqual({
			status: 'unreadable',
			required: false
		});
	});

	it('load reports the factor as enabled when its stored secret decrypts', async () => {
		expect(await mfaFor({ totpEnabled: true, totpSecretEncrypted: readableSecret() })).toEqual({
			status: 'enabled',
			required: false
		});
	});

	it('load reports the factor as disabled when the account has none', async () => {
		expect(await mfaFor({ totpEnabled: false, totpSecretEncrypted: null })).toEqual({
			status: 'disabled',
			required: false
		});
	});

	// The factor is read for the signed-in caller, by the id the session resolved, never another
	// (the narrow pass on #904: the state tests above take any row the fake returns).
	it('load reads the factor of the signed-in user, by id', async () => {
		db.prisma.user.findUnique.mockClear();
		await mfaFor({ totpEnabled: true, totpSecretEncrypted: unreadableSecret() });

		const factorReads = db.prisma.user.findUnique.mock.calls
			.map(([args]) => args as { where?: unknown; select?: Record<string, unknown> })
			.filter((args) => args.select?.totpSecretEncrypted === true);
		expect(factorReads.map((args) => args.where)).toEqual([{ id: 'user-a' }]);
	});

	// A page view is not an attempt to authenticate, so it writes no `crypt_decrypt_fail` (the
	// contradiction pass on the design note: a line per GET of /settings, per affected user, after a
	// key change). The event is written where a code is JUDGED, which `reauth.spec.ts` and the
	// sign-in spec assert. The calibration is a line written through the same module the route
	// imports, so a zero here cannot come from a capture that sees nothing.
	it('load writes no line in any state, where the capture sees a line written through the module', async () => {
		const { log } = await import('$lib/server/logging');
		log({ event: 'session_logout', attributes: {} } as never);
		const calibration = logWriter.log.mock.calls.length;
		logWriter.log.mockClear();

		await mfaFor({ totpEnabled: true, totpSecretEncrypted: unreadableSecret() });
		const unreadable = logWriter.log.mock.calls.length;
		await mfaFor({ totpEnabled: true, totpSecretEncrypted: readableSecret() });
		const readable = logWriter.log.mock.calls.length - unreadable;

		expect({ calibration, unreadable, readable }).toEqual({
			calibration: 1,
			unreadable: 0,
			readable: 0
		});
	});

	// The ruling's one way out. Separates « two-factor turned off with the password and a recovery
	// code » from today's `missing-totp`, which leaves an owner whose key was rotated unable to
	// disable a factor nothing can check.
	it('disableTotp with an unreadable secret, the right password and a valid recovery code turns two-factor off', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash,
			totpEnabled: true,
			totpSecretEncrypted: unreadableSecret()
		});

		await runAction('disableTotp', {
			token: 'session-courante',
			input: { currentPassword: PASSWORD, code: RECOVERY_CODE }
		});

		expect(tx.user.updateMany.mock.calls.map(([args]) => args.data)).toEqual([
			{ totpEnabled: false, totpSecretEncrypted: null, totpEnabledAt: null, totpLastUsedStep: null }
		]);
	});

	// #886, owner ruling 2026-10-29, which amends #904's « only in that state »: the owner who lost the
	// device turns the factor off with the password and a recovery code, then enrols again. Separates
	// that from #904's door, which refused it here as `missing-totp` with nothing read or written.
	it('disableTotp with a readable secret, the right password and a valid recovery code turns two-factor off', async () => {
		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash,
			totpEnabled: true,
			totpSecretEncrypted: readableSecret()
		});

		await runAction('disableTotp', {
			token: 'session-courante',
			input: { currentPassword: PASSWORD, code: RECOVERY_CODE }
		});

		expect({
			decided: await vi.mocked(reauth.reauthenticate).mock.results[0]?.value,
			codesSpent: db.prisma.recoveryCode.updateMany.mock.calls.length,
			factorWrites: tx.user.updateMany.mock.calls.map(([args]) => args.data)
		}).toEqual({
			decided: { ok: true },
			codesSpent: 1,
			factorWrites: [
				{
					totpEnabled: false,
					totpSecretEncrypted: null,
					totpEnabledAt: null,
					totpLastUsedStep: null
				}
			]
		});
	});
});

/**
 * A stored secret in the production format (`iv:authTag:ciphertext`, base64url) that does NOT
 * decrypt under the application's key: AES-256-GCM under another 32-byte key, as a rotated
 * `TOTP_ENCRYPTION_KEY` leaves every enrolled secret. Built here rather than by mocking
 * `decryptSecret`, so it is the real decryption that fails, at the authentication tag.
 */
function ciphertextUnderAnotherKey(plaintext: string): string {
	const anotherKey = Buffer.from('e7'.repeat(32), 'hex');
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', anotherKey, iv);
	const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join(':');
}

function buildCookies(token: string | undefined) {
	return {
		get: vi.fn((name: string) => (name === SESSION_COOKIE ? token : undefined)),
		delete: vi.fn()
	};
}

function buildRequest(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);

	return new Request('http://localhost/settings', {
		method: 'POST',
		body: formData
	});
}

function buildLoadEvent({ token }: { token?: string }) {
	return {
		cookies: buildCookies(token),
		url: new URL('http://localhost/settings'),
		locals: {
			user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
		}
	};
}

async function runAction(
	name: keyof typeof actions,
	{
		token,
		input = {}
	}: {
		token?: string;
		input?: Record<string, string>;
	}
) {
	return (await invokeAction(name, {
		cookies: buildCookies(token),
		getClientAddress: () => '203.0.113.10',
		request: buildRequest(input),
		locals: {
			user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
		}
	})) as {
		status?: number;
		data?: Record<string, string>;
		passwordSuccess?: string;
		sessionsSuccess?: string;
	};
}

async function invokeAction(
	name: keyof typeof actions,
	event: {
		cookies: ReturnType<typeof buildCookies> & { set?: unknown };
		getClientAddress?: () => string;
		setHeaders?: (headers: Record<string, string>) => void;
		request: Request;
		locals: {
			user: { id: string; email: string; role: 'USER'; sessionId: string };
		};
	}
) {
	return (actions[name] as unknown as (input: typeof event) => Promise<unknown>)({
		getClientAddress: () => '203.0.113.10',
		setHeaders: () => {},
		...event
	});
}

function buildBackupFile(content: string, name = 'backup.json'): File {
	// Real content (not a spoofed size): FormData clones the underlying Blob,
	// so only the actual content size triggers the limit server-side.
	return new File([content], name, { type: 'application/json' });
}

const RESTORE_PASSWORD = 'mot-de-passe-de-restauration';

function buildBackupFormData(file: File): FormData {
	const formData = new FormData();
	formData.set('backupFile', file);
	formData.set('currentPassword', RESTORE_PASSWORD);
	return formData;
}

function buildValidBackupPayload() {
	return {
		formatVersion: 1,
		exportedAt: new Date().toISOString(),
		userEmail: 'user-a@example.test',
		accounts: [],
		categories: [],
		importBatches: [],
		transactions: [],
		monthlyBudgets: [],
		categoryRules: [],
		categorizationRules: [],
		categoryNatureMappings: []
	};
}

async function runRestoreAction(formData: FormData) {
	return invokeAction('restoreData', {
		cookies: buildCookies('session-courante'),
		request: new Request('http://localhost/settings', { method: 'POST', body: formData }),
		locals: {
			user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
		}
	});
}

/**
 * L4a: the account service answers a refused reference with a sentinel (`AccountWriteError
 * ('not-found')`) that the route maps to 400, not 404, so no 404 gate can see this site. The REAL
 * service runs here (this file never mocks it) against an `account` table scoped by the row's own
 * userId. One `authz_fail` line naming the account, and the 400 the route answered before L4a.
 */
describe('L4a: a refused statement account rename writes one authz_fail line', () => {
	const USER = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };
	const ACCOUNTS = [
		{ id: 'acc-owned-0000001', userId: 'user-a' },
		{ id: 'acc-foreign-000001', userId: 'user-b' }
	];
	const account = db.prisma.account as Record<string, unknown>;
	type Line = { event: string; attributes: Record<string, unknown> };
	const authzFails = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as unknown as Line)
			.filter((line) => line.event === E.authzFail);

	beforeEach(() => {
		vi.clearAllMocks();
		(tx as Record<string, unknown>).account = account;
		db.prisma.account.findMany.mockResolvedValue([]);
		// The rename's one write, modelled for its predicate and THROWING on any other.
		account.updateMany = vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
			const keys = Object.keys(where).sort().join(',');
			if (keys !== 'id,userId') throw new Error(`L4a account fake: unsupported where ${keys}`);
			const found = ACCOUNTS.some((row) => row.id === where.id && row.userId === where.userId);
			return { count: found ? 1 : 0 };
		});
	});

	afterEach(() => {
		delete (tx as Record<string, unknown>).account;
		account.updateMany = vi.fn(async () => ({ count: 0 }));
	});

	async function rename(id: string) {
		const body = new FormData();
		body.set('id', id);
		body.set('newName', 'Livret A');
		return (await (actions.renameAccount as unknown as (event: unknown) => Promise<unknown>)({
			locals: { user: USER },
			request: new Request('http://localhost/settings', { method: 'POST', body })
		})) as { status?: number; data?: unknown };
	}

	// Separates « the sentinel path logs the refused account » from « answers 400 silently » (today).
	it('renameAccount on a foreign account id: one authz_fail account, and the same 400', async () => {
		const result = await rename('acc-foreign-000001');
		expect({ status: result.status, data: result.data, lines: authzFails() }).toEqual({
			status: 400,
			data: { accountsError: m.accounts_error_not_found() },
			lines: [
				{
					event: E.authzFail,
					attributes: {
						[A.userPseudonym]: logUserPseudonym(USER.id),
						[A.authzReason]: 'not_found_or_not_owned',
						[A.authzReference]: 'account'
					}
				}
			]
		});
	});

	// Negative: green today. Red if the service logs before its count check, on every rename.
	it('renameAccount on an owned account id writes no authz_fail', async () => {
		const result = await rename('acc-owned-0000001');
		expect({ result, lines: authzFails() }).toEqual({
			result: { accountsSuccess: m.accounts_success_renamed() },
			lines: []
		});
	});
});

/**
 * L4b-2 (#250): what the settings actions write on the data events. The wire names are literals,
 * as in `logging/data.spec.ts`. Each case separates « the line the contract names » from « no line »
 * (the tree before L4b-2), and each refusal from a neighbour reporting another reason.
 */
describe('L4b-2: settings writes sensitive_delete and input_validation_fail', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const dataLines = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as unknown as Line)
			.filter((line) => ['sensitive_delete', 'input_validation_fail'].includes(line.event));
	const refused = (reason: string) => ({
		event: 'input_validation_fail',
		attributes: {
			'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
			'budgetpilot.restore.reason': reason
		}
	});

	beforeEach(async () => {
		vi.clearAllMocks();
		db.prisma.user.findUnique.mockResolvedValue({
			passwordHash: await hashPassword(RESTORE_PASSWORD),
			totpEnabled: false,
			totpSecretEncrypted: null
		});
	});

	function deleteAccount(confirmation: string) {
		return invokeAction('deleteAccount', {
			cookies: buildCookies('session-courante'),
			request: buildRequest({ confirmation, currentPassword: RESTORE_PASSWORD }),
			locals: {
				user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
			}
		});
	}

	it('deleteAccount writes one sensitive_delete with the bucket of transactions it deleted', async () => {
		tx.session.deleteMany.mockResolvedValue({ count: 1 });
		tx.transaction.deleteMany.mockResolvedValue({ count: 37 });
		tx.user.delete.mockResolvedValue({ id: 'user-a' });
		await expect(deleteAccount('SUPPRIMER')).rejects.toMatchObject({ status: 303 });
		expect(dataLines()).toEqual([
			{
				event: 'sensitive_delete',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
					'budgetpilot.data.operation': 'delete_account',
					'budgetpilot.data.scope': 'account',
					'budgetpilot.data.transactions_deleted': '10-99'
				}
			}
		]);
	});

	// Separates « written after the commit returns » from « written inside the change »: the commit
	// runs the change and then rolls back, as an ended session does (contradiction pass F3).
	it('deleteAccount whose commit rolls back after the change writes no sensitive_delete', async () => {
		tx.transaction.deleteMany.mockResolvedValue({ count: 37 });
		vi.mocked(commitEndingSession).mockImplementationOnce(async (_user, _cookies, change) => {
			await change(tx as never);
			throw new Error('rolled back');
		});
		await expect(deleteAccount('SUPPRIMER')).rejects.toThrow('rolled back');
		expect(dataLines()).toEqual([]);
	});

	// Separates « the committed attempt's own answer » from « a count gathered across attempts »:
	// the commit retries whole (`withConcurrentWriteRetry`), the aborted attempt saw 900, the
	// committed one 37, and a variable summed or kept outside the callback logs `100-999`.
	it('deleteAccount retried after an abort logs the committed attempt count', async () => {
		tx.transaction.deleteMany
			.mockResolvedValueOnce({ count: 900 })
			.mockResolvedValueOnce({ count: 37 });
		vi.mocked(commitEndingSession).mockImplementationOnce(async (_user, _cookies, change) => {
			await change(tx as never);
			return change(tx as never);
		});
		await expect(deleteAccount('SUPPRIMER')).rejects.toMatchObject({ status: 303 });
		expect(
			dataLines().map((line) => line.attributes['budgetpilot.data.transactions_deleted'])
		).toEqual(['10-99']);
	});

	// Green today; red if the line is written before the confirmation or the commit.
	it('deleteAccount refused on its phrase writes no sensitive_delete', async () => {
		const result = (await deleteAccount('mauvaise phrase')) as { status: number };
		expect({ status: result.status, lines: dataLines() }).toEqual({ status: 400, lines: [] });
	});

	// The owner's case: an empty file over a full account reads as the wipe it is.
	it('a restore writes one sensitive_delete with what it deleted and what it restored', async () => {
		backupImport.restoreBackup.mockResolvedValue({ deleted: 1000, restored: 0 });
		const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));
		await runRestoreAction(buildBackupFormData(file));
		expect(dataLines()).toEqual([
			{
				event: 'sensitive_delete',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
					'budgetpilot.data.operation': 'restore',
					'budgetpilot.data.scope': 'account_records',
					'budgetpilot.data.transactions_deleted': '1000+',
					'budgetpilot.data.transactions_restored': '0'
				}
			}
		]);
	});

	// One case per refusal of the file, each with the reason it must name. A route that logged one
	// fixed reason, or logged only the integrity refusals, fails a row of this table.
	const payloadWithDate = (exportedAt: string) =>
		JSON.stringify({ ...buildValidBackupPayload(), exportedAt });
	const FILE_REFUSALS: [reason: string, content: string][] = [
		['too_large', 'x'.repeat(20_000_001)],
		['too_complex', '[' + '{},'.repeat(1_000_000) + '{}]'],
		['invalid_json', '{ ceci nest pas du json'],
		['unsupported_format', JSON.stringify({ formatVersion: 2 })],
		['schema_invalid', payloadWithDate('pas-une-date')],
		// #1608: a value whose `length` cannot become a number made Zod raise, which was a 500.
		// Logged apart from `schema_invalid`, so a raise on a real export is seen as one.
		[
			'schema_unreadable',
			JSON.stringify({
				...buildValidBackupPayload(),
				userEmail: { length: { toString: 1, valueOf: 1 } }
			})
		],
		['date_out_of_range', payloadWithDate('0999-12-31T00:00:00.000Z')],
		[
			'too_many_records',
			JSON.stringify({
				...buildValidBackupPayload(),
				tags: Array.from({ length: 5_001 }, (_, i) => ({
					id: `t${i}`,
					name: `t${i}`,
					colorToken: 'clay'
				}))
			})
		]
	];
	for (const [reason, content] of FILE_REFUSALS) {
		it(`a file refused before the restore writes input_validation_fail ${reason}`, async () => {
			const result = (await runRestoreAction(buildBackupFormData(buildBackupFile(content)))) as {
				status: number;
			};
			expect({ status: result.status, lines: dataLines() }).toEqual({
				status: 400,
				lines: [refused(reason)]
			});
		});
	}

	it('an integrity refusal writes input_validation_fail with the error reason, and no sensitive_delete', async () => {
		backupImport.restoreBackup.mockRejectedValue(
			new backupImport.BackupImportError('unknown_account', 'Transaction inconnue.')
		);
		const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));
		await runRestoreAction(buildBackupFormData(file));
		expect(dataLines()).toEqual([refused('unknown_account')]);
	});

	it('a restore that fails for another reason writes neither line', async () => {
		backupImport.restoreBackup.mockRejectedValue(new Error('panne disque'));
		const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));
		await expect(runRestoreAction(buildBackupFormData(file))).rejects.toThrow('panne disque');
		expect(dataLines()).toEqual([]);
	});

	it('a duplicate in the file writes input_validation_fail duplicate', async () => {
		backupImport.restoreBackup.mockRejectedValue(
			Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
		);
		const file = buildBackupFile(JSON.stringify(buildValidBackupPayload()));
		await runRestoreAction(buildBackupFormData(file));
		expect(dataLines()).toEqual([refused('duplicate')]);
	});

	// Green today, and must stay so: nothing uploaded is not a file refused, and a wrong password is
	// the re-authentication's line (L3), not this one.
	it('no file, or a wrong password, writes no data line', async () => {
		await runRestoreAction(new FormData());
		const wrong = buildBackupFormData(buildBackupFile(JSON.stringify(buildValidBackupPayload())));
		wrong.set('currentPassword', 'faux');
		await runRestoreAction(wrong);
		expect(dataLines()).toEqual([]);
	});
});

/**
 * L4b-2 rev 3 (#250, owner ruling 3): the three one-row deletes settings carries write
 * `sensitive_delete` with no count, and none when the reference does not resolve. `deleteTag` is
 * imported here under an alias (`deleteTagService`), which is why `sensitiveDeleteDoors.spec.ts`
 * pins helpers by module. Wire names as literals.
 */
describe('L4b-2: settings one-row deletes write sensitive_delete', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const deletes = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as unknown as Line)
			.filter((line) => line.event === 'sensitive_delete');
	const line = (operation: string, scope: string) => ({
		event: 'sensitive_delete',
		attributes: {
			'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
			'budgetpilot.data.operation': operation,
			'budgetpilot.data.scope': scope
		}
	});

	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('deleteTag: one line, scope tag', async () => {
		tagsService.deleteTag.mockResolvedValue('ok');
		await runAction('deleteTag', { token: 'session-courante', input: { id: 'tag-000001' } });
		expect(deletes()).toEqual([line('delete_tag', 'tag')]);
	});

	it('deleteTag on a tag that does not resolve writes none', async () => {
		tagsService.deleteTag.mockResolvedValue('not-found');
		await runAction('deleteTag', { token: 'session-courante', input: { id: 'tag-000002' } });
		expect(deletes()).toEqual([]);
	});

	it('deleteColumnMapping: one line, scope column_mapping', async () => {
		mappingStore.deleteColumnMapping.mockResolvedValue('deleted');
		await runAction('deleteColumnMapping', {
			token: 'session-courante',
			input: { id: 'mapping-1' }
		});
		expect(deletes()).toEqual([line('delete_column_mapping', 'column_mapping')]);
	});

	it('deleteColumnMapping on a mapping that does not resolve writes none', async () => {
		mappingStore.deleteColumnMapping.mockResolvedValue('not-found');
		await runAction('deleteColumnMapping', {
			token: 'session-courante',
			input: { id: 'mapping-2' }
		});
		expect(deletes()).toEqual([]);
	});

	it('forgetRememberedAccount: one line, scope remembered_account', async () => {
		accountMemory.forgetRememberedAccount.mockResolvedValue('forgotten');
		await runAction('forgetRememberedAccount', {
			token: 'session-courante',
			input: { id: 'remembered-1' }
		});
		expect(deletes()).toEqual([line('forget_remembered_account', 'remembered_account')]);
	});

	it('forgetRememberedAccount on an id that does not resolve writes none', async () => {
		accountMemory.forgetRememberedAccount.mockResolvedValue('not-found');
		await runAction('forgetRememberedAccount', {
			token: 'session-courante',
			input: { id: 'remembered-2' }
		});
		expect(deletes()).toEqual([]);
	});
});

// #1237. Settings > Appearance: the server is the control, the two radios are only the affordance.
describe('setPrimaryLook', () => {
	function lookCookies() {
		return { get: vi.fn(() => undefined), set: vi.fn(), delete: vi.fn() };
	}

	it('stores a listed look and returns it', async () => {
		const cookies = lookCookies();
		const result = await invokeAction('setPrimaryLook', {
			cookies,
			request: buildRequest({ look: 'classic' }),
			locals: {
				user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
			}
		});

		expect(result).toEqual({ primaryLook: 'classic' });
		expect(cookies.set).toHaveBeenCalledWith('bp-primary', 'classic', expect.any(Object));
	});

	it('refuses a request with no signed-in member and stores nothing', async () => {
		const cookies = lookCookies();
		await expect(
			(actions.setPrimaryLook as unknown as (event: unknown) => Promise<unknown>)({
				cookies,
				request: buildRequest({ look: 'classic' }),
				locals: { user: null }
			})
		).rejects.toBeDefined();
		expect(cookies.set).not.toHaveBeenCalled();
	});

	it('refuses an unlisted look with 400 and stores nothing', async () => {
		const cookies = lookCookies();
		const result = (await invokeAction('setPrimaryLook', {
			cookies,
			request: buildRequest({ look: 'red' }),
			locals: {
				user: { id: 'user-a', email: 'user-a@example.test', role: 'USER', sessionId: 'session-a' }
			}
		})) as { status: number };

		expect(result.status).toBe(400);
		expect(cookies.set).not.toHaveBeenCalled();
	});
});

// #1462. Settings > Appearance > Theme: the closed list is the control, as for the look.
describe('setTheme', () => {
	const member = {
		user: {
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER' as const,
			sessionId: 'session-a'
		}
	};
	function themeCookies() {
		return { get: vi.fn(() => undefined), set: vi.fn(), delete: vi.fn() };
	}

	it('stores a listed theme and returns it', async () => {
		const cookies = themeCookies();
		const result = await invokeAction('setTheme', {
			cookies,
			request: buildRequest({ theme: 'dark' }),
			locals: member
		});

		expect(result).toEqual({ theme: 'dark' });
		expect(cookies.set).toHaveBeenCalledWith('bp-theme', 'dark', expect.any(Object));
	});

	it('refuses a request with no signed-in member and stores nothing', async () => {
		const cookies = themeCookies();
		await expect(
			(actions.setTheme as unknown as (event: unknown) => Promise<unknown>)({
				cookies,
				request: buildRequest({ theme: 'dark' }),
				locals: { user: null }
			})
		).rejects.toBeDefined();
		expect(cookies.set).not.toHaveBeenCalled();
	});

	it('refuses an unlisted theme with 400 and stores nothing', async () => {
		const cookies = themeCookies();
		const result = (await invokeAction('setTheme', {
			cookies,
			request: buildRequest({ theme: 'sepia' }),
			locals: member
		})) as { status: number };

		expect(result.status).toBe(400);
		expect(cookies.set).not.toHaveBeenCalled();
	});
});

// #1905. What is stored, and on whose row, is `auth/profile.db-smoke.ts`'s.
describe('saveProfile', () => {
	const save = (fields: Record<string, string>) => {
		db.prisma.user.update.mockReset();
		return invokeAction('saveProfile', {
			cookies: { get: vi.fn(() => undefined), delete: vi.fn() },
			request: buildRequest(fields),
			locals: {
				user: {
					id: 'user-a',
					email: 'user-a@example.test',
					role: 'USER' as const,
					sessionId: 'session-a'
				}
			}
		});
	};

	it('writes the three parts on the signed-in member, whatever else is posted', async () => {
		const posted = { firstName: 'Paul', lastName: 'Mercier', birthDate: '1985-03-12' };
		expect(await save({ ...posted, userId: 'user-b', role: 'ADMIN' })).toEqual({
			profileSaved: true
		});
		expect(db.prisma.user.update.mock.calls).toEqual([
			[
				{
					where: { id: 'user-a' },
					data: { ...posted, birthDate: new Date('1985-03-12T00:00:00.000Z') }
				}
			]
		]);
	});

	it.each([
		['firstName', '--', m.profile_error_name({ max: 100 })],
		['lastName', '--', m.profile_error_name({ max: 100 })],
		['birthDate', '9000-01-01', m.profile_error_birth_date()]
	])(
		'says why it refuses the %s %j, and writes nothing',
		async (profileField, typed, profileError) => {
			expect(await save({ [profileField]: typed })).toMatchObject({
				status: 400,
				data: { profileError, profileField }
			});
			expect(db.prisma.user.update).not.toHaveBeenCalled();
		}
	);
});

// #1451. The base currency: the ISO 4217 table in `setBaseCurrency` is the control.
describe('setBaseCurrency', () => {
	// The base and the manual bucket are written as one batch (#1478).
	beforeEach(() => {
		db.prisma.$transaction.mockImplementation(async (work) => Promise.all(work as never));
	});

	const member = {
		user: {
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER' as const,
			sessionId: 'session-a'
		}
	};

	it('stores a listed code on the signed-in member and returns it', async () => {
		db.prisma.user.update.mockResolvedValue({});
		const result = await invokeAction('setBaseCurrency', {
			cookies: { get: vi.fn(() => undefined), delete: vi.fn() },
			request: buildRequest({ currency: 'JPY' }),
			locals: member
		});

		expect(result).toEqual({ baseCurrency: 'JPY' });
		expect(db.prisma.user.update).toHaveBeenCalledWith({
			where: { id: 'user-a' },
			data: { baseCurrency: 'JPY' }
		});
		// #1478: only the member's EMPTY manual bucket follows, at the new pair.
		expect(db.prisma.account.updateMany).toHaveBeenCalledWith({
			where: {
				userId: 'user-a',
				name: 'Compte manuel',
				source: 'manual',
				transactions: { none: {} }
			},
			data: { currency: 'JPY', exponent: 0 }
		});
	});

	it('refuses an unlisted code with 400 and writes nothing', async () => {
		db.prisma.user.update.mockClear();
		const result = (await invokeAction('setBaseCurrency', {
			cookies: { get: vi.fn(() => undefined), delete: vi.fn() },
			request: buildRequest({ currency: 'TTC' }),
			locals: member
		})) as { status: number; data: { baseCurrencyError: string } };

		expect(result.status).toBe(400);
		expect(result.data.baseCurrencyError).toBeTruthy();
		expect(db.prisma.user.update).not.toHaveBeenCalled();
	});

	it('refuses a request with no signed-in member and writes nothing', async () => {
		db.prisma.user.update.mockClear();
		await expect(
			(actions.setBaseCurrency as unknown as (event: unknown) => Promise<unknown>)({
				request: buildRequest({ currency: 'JPY' }),
				locals: { user: null }
			})
		).rejects.toBeDefined();
		expect(db.prisma.user.update).not.toHaveBeenCalled();
	});
});

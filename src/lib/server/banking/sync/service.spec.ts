import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Isolated unit tests for the bank-sync orchestration service (step 4b). Prisma is
 * mocked with plain vi.fn()s (same style as import/persist.spec.ts) and the shared
 * import persistence module is mocked too, so this spec only asserts the service
 * DELEGATES to it — never that it re-inlines persistence. No real network call
 * anywhere: connectors are hand-rolled fakes injected via BankSyncOptions.getConnector.
 */

vi.hoisted(() => {
	// $lib/server/crypto requires this at import time (see crypto.spec.ts for the pattern).
	process.env.TOTP_ENCRYPTION_KEY ??=
		'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'.slice(0, 64);
	// The log pseudonyms (L4a block below) derive their keys from it, and refuse anything but 64 hex.
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});

const prismaMock = vi.hoisted(() => ({
	bankAuthorizationRequest: {
		deleteMany: vi.fn(),
		create: vi.fn(),
		findUnique: vi.fn(),
		updateMany: vi.fn()
	},
	bankConnection: {
		create: vi.fn(),
		findFirst: vi.fn(),
		findMany: vi.fn(),
		update: vi.fn(),
		updateMany: vi.fn(),
		deleteMany: vi.fn()
	},
	account: {
		findFirst: vi.fn(),
		findMany: vi.fn(),
		updateMany: vi.fn()
	},
	user: { findUnique: vi.fn() },
	/**
	 * The interactive transaction, modelled by handing the callback THIS SAME fake as its `tx`.
	 *
	 * That is faithful for what these two cases assert, and it is deliberately not faithful about
	 * atomicity: a fake cannot roll anything back, so a spec here can never show that the clearing
	 * and the delete stand or fall together. That claim is asserted where it can be, against a real
	 * engine, in `net-worth/connectedBadgeOutlivesConnection.db-smoke.ts`. See AGENTS.md: a fake
	 * must fail loudly on a predicate it CANNOT model, and be honest about the one it is standing
	 * in for.
	 */
	$transaction: vi.fn()
}));

const persistMock = vi.hoisted(() => ({
	resolveImportBucketAccount: vi.fn(),
	createImportBatch: vi.fn(),
	persistImportedTransactions: vi.fn()
}));

const netWorthMock = vi.hoisted(() => ({
	recordSyncedBalance: vi.fn()
}));

vi.mock('$lib/server/db', () => ({ prisma: prismaMock }));
// The real error class, so a test throws exactly what the write step throws (#1087).
vi.mock('$lib/server/import/persist', async (importOriginal) => ({
	...persistMock,
	ImportWriteError: (await importOriginal<typeof import('$lib/server/import/persist')>())
		.ImportWriteError
}));
vi.mock('$lib/server/net-worth/service', () => netWorthMock);

// Every line the service writes, captured instead of printed; the L4a block reads it.
const logged = vi.hoisted(() => [] as { event: string; attributes: Record<string, unknown> }[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: { event: string; attributes: Record<string, unknown> }) => {
		logged.push(event);
	}
}));

const { encryptSecret, decryptSecret } = await import('$lib/server/crypto');
const { EnableBankingApiError } = await import('$lib/server/banking/enablebanking/http');
const {
	BankSyncError,
	listBankAspsps,
	startBankAuthorization,
	completeBankAuthorization,
	listUserBankConnections,
	syncBankConnection,
	deleteBankConnection
} = await import('./service');
const { BANK_SYNC_CALLBACK_PATH } = await import('$lib/server/banking/config');
const { ATTRIBUTE: A, EVENT: E } = await import('$lib/server/logging/names');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
import type { BankConnector } from '$lib/server/banking/connectors/types';

const ENABLED_ENV = {
	BANK_SYNC_ENABLED: 'true',
	BANK_SYNC_REDIRECT_ALLOWED_ORIGINS: 'http://localhost:5173'
} as unknown as NodeJS.ProcessEnv;

const DISABLED_ENV = {} as unknown as NodeJS.ProcessEnv;

const NOW = new Date('2026-07-19T12:00:00.000Z');

function fakeConnector(overrides: Partial<BankConnector> = {}): BankConnector {
	return {
		id: 'mock',
		displayName: 'Mock Bank',
		createConnection: vi.fn(),
		completeAuthorization: vi.fn(),
		// The consent covers every account the buckets below name, unless a test says otherwise.
		listAccounts: vi
			.fn()
			.mockResolvedValue(
				['acc-1', 'acc-2', 'p1', 'p2'].map((id) => ({ id, name: id, currency: null }))
			),
		fetchTransactions: vi.fn(),
		getConnectionStatus: vi.fn(),
		...overrides
	} as unknown as BankConnector;
}

/** What an unexpected failure left in the log (#2022). */
const failures = () =>
	logged.filter(({ event }) => event === E.requestFailed).map(({ attributes }) => attributes);

beforeEach(() => {
	vi.clearAllMocks();
	logged.length = 0;
	// Default: the atomic throttle-claim in syncBankConnection succeeds. Renewal tests
	// that specifically exercise bankConnection.updateMany override this per-call.
	prismaMock.bankConnection.updateMany.mockResolvedValue({ count: 1 });
});

describe('gating — BANK_SYNC_ENABLED', () => {
	it('listBankAspsps throws BankSyncError("disabled") when the flag is off', async () => {
		await expect(listBankAspsps('mock', 'FR', { env: DISABLED_ENV })).rejects.toMatchObject({
			code: 'disabled'
		});
	});

	it('startBankAuthorization throws BankSyncError("disabled") when the flag is off', async () => {
		await expect(
			startBankAuthorization(
				{
					userId: 'user-1',
					provider: 'mock',
					aspspName: 'Bank',
					aspspCountry: 'FR',
					origin: 'http://localhost:5173'
				},
				{ env: DISABLED_ENV }
			)
		).rejects.toMatchObject({ code: 'disabled' });
		expect(prismaMock.bankAuthorizationRequest.create).not.toHaveBeenCalled();
	});

	it('completeBankAuthorization throws BankSyncError("disabled") when the flag is off', async () => {
		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'x', code: 'y' } },
				{ env: DISABLED_ENV }
			)
		).rejects.toMatchObject({ code: 'disabled' });
		expect(prismaMock.bankAuthorizationRequest.findUnique).not.toHaveBeenCalled();
	});

	it('syncBankConnection throws BankSyncError("disabled") when the flag is off, without touching prisma', async () => {
		await expect(
			syncBankConnection({ userId: 'user-1', connectionId: 'conn-1' }, { env: DISABLED_ENV })
		).rejects.toMatchObject({ code: 'disabled' });
		expect(prismaMock.bankConnection.findFirst).not.toHaveBeenCalled();
	});
});

describe('listBankAspsps', () => {
	it('throws unknown_provider when getConnector resolves nothing', async () => {
		await expect(
			listBankAspsps('ghost', 'FR', { env: ENABLED_ENV, getConnector: () => null })
		).rejects.toMatchObject({ code: 'unknown_provider' });
	});

	it('returns [] when the connector has no listBanks method', async () => {
		const connector = fakeConnector({ listBanks: undefined });
		const result = await listBankAspsps('mock', 'FR', {
			env: ENABLED_ENV,
			getConnector: () => connector
		});
		expect(result).toEqual([]);
	});

	it('delegates to connector.listBanks(country)', async () => {
		const banks = [{ name: 'Bank A', country: 'FR' }];
		const connector = fakeConnector({ listBanks: vi.fn().mockResolvedValue(banks) });
		const result = await listBankAspsps('mock', 'FR', {
			env: ENABLED_ENV,
			getConnector: () => connector
		});
		expect(result).toBe(banks);
		expect(connector.listBanks).toHaveBeenCalledWith('FR');
	});
});

describe('startBankAuthorization', () => {
	const baseInput = {
		userId: 'user-1',
		provider: 'mock',
		aspspName: 'Bank A',
		aspspCountry: 'FR',
		origin: 'http://localhost:5173'
	};

	it('throws redirect_not_allowed when BANK_SYNC_REDIRECT_ALLOWED_ORIGINS is unset (fail-safe)', async () => {
		const connector = fakeConnector();
		await expect(
			startBankAuthorization(baseInput, {
				env: { BANK_SYNC_ENABLED: 'true' } as unknown as NodeJS.ProcessEnv,
				getConnector: () => connector
			})
		).rejects.toMatchObject({ code: 'redirect_not_allowed' });
		expect(connector.createConnection).not.toHaveBeenCalled();
	});

	it('throws redirect_not_allowed when the origin is not in the allowlist', async () => {
		const connector = fakeConnector();
		await expect(
			startBankAuthorization(
				{ ...baseInput, origin: 'https://evil.example' },
				{ env: ENABLED_ENV, getConnector: () => connector }
			)
		).rejects.toMatchObject({ code: 'redirect_not_allowed' });
		expect(connector.createConnection).not.toHaveBeenCalled();
	});

	it('throws unknown_bank when the picked bank is not in the connector list', async () => {
		const connector = fakeConnector({
			listBanks: vi.fn().mockResolvedValue([{ name: 'Other Bank', country: 'FR' }])
		});
		await expect(
			startBankAuthorization(baseInput, { env: ENABLED_ENV, getConnector: () => connector })
		).rejects.toMatchObject({ code: 'unknown_bank' });
		expect(connector.createConnection).not.toHaveBeenCalled();
	});

	it('persists the request and passes the exact callback redirect URL, on success', async () => {
		const connector = fakeConnector({
			listBanks: vi.fn().mockResolvedValue([{ name: 'Bank A', country: 'FR' }]),
			createConnection: vi.fn().mockResolvedValue({
				authorizationUrl: 'https://bank.example/authorize',
				state: 'raw-state-123'
			})
		});
		prismaMock.bankAuthorizationRequest.deleteMany.mockResolvedValue({ count: 0 });
		prismaMock.bankAuthorizationRequest.create.mockResolvedValue({});

		const result = await startBankAuthorization(baseInput, {
			env: ENABLED_ENV,
			now: () => NOW,
			getConnector: () => connector
		});

		expect(result).toEqual({ authorizationUrl: 'https://bank.example/authorize' });
		expect(connector.createConnection).toHaveBeenCalledWith({
			redirectUrl: `http://localhost:5173${BANK_SYNC_CALLBACK_PATH}`,
			aspsp: { name: 'Bank A', country: 'FR' }
		});

		expect(prismaMock.bankAuthorizationRequest.deleteMany).toHaveBeenCalledWith({
			where: { userId: 'user-1', expiresAt: { lt: NOW } }
		});

		expect(prismaMock.bankAuthorizationRequest.create).toHaveBeenCalledTimes(1);
		const createCall = prismaMock.bankAuthorizationRequest.create.mock.calls[0][0] as {
			data: {
				userId: string;
				provider: string;
				stateHash: string;
				stateEncrypted: string;
				aspspName: string;
				aspspCountry: string;
				expiresAt: Date;
			};
		};
		expect(createCall.data.userId).toBe('user-1');
		expect(createCall.data.provider).toBe('mock');
		expect(createCall.data.aspspName).toBe('Bank A');
		expect(createCall.data.aspspCountry).toBe('FR');
		expect(createCall.data.stateHash).toBe(
			createHash('sha256').update('raw-state-123').digest('hex')
		);
		expect(decryptSecret(createCall.data.stateEncrypted)).toBe('raw-state-123');
		expect(createCall.data.expiresAt.getTime() - NOW.getTime()).toBe(30 * 60 * 1000);
	});

	it('passes aspsp: undefined when the connector has no listBanks (no bank-selection requirement)', async () => {
		const connector = fakeConnector({
			listBanks: undefined,
			createConnection: vi
				.fn()
				.mockResolvedValue({ authorizationUrl: 'https://bank.example/authorize', state: 'state-x' })
		});
		prismaMock.bankAuthorizationRequest.deleteMany.mockResolvedValue({ count: 0 });
		prismaMock.bankAuthorizationRequest.create.mockResolvedValue({});

		await startBankAuthorization(baseInput, {
			env: ENABLED_ENV,
			now: () => NOW,
			getConnector: () => connector
		});

		expect(connector.createConnection).toHaveBeenCalledWith(
			expect.objectContaining({ aspsp: undefined })
		);
	});

	describe('renewal mode (renewConnectionId)', () => {
		it('loads the stored aspsp from the target connection, ignoring client-supplied aspsp fields', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
				aspspName: 'Stored Bank',
				aspspCountry: 'DE',
				accounts: []
			});
			const connector = fakeConnector({
				listBanks: vi.fn().mockResolvedValue([{ name: 'Stored Bank', country: 'DE' }]),
				createConnection: vi.fn().mockResolvedValue({
					authorizationUrl: 'https://bank.example/authorize',
					state: 'renew-state'
				})
			});
			prismaMock.bankAuthorizationRequest.deleteMany.mockResolvedValue({ count: 0 });
			prismaMock.bankAuthorizationRequest.create.mockResolvedValue({});

			await startBankAuthorization(
				{
					...baseInput,
					aspspName: 'Client-Supplied Bank',
					aspspCountry: 'FR',
					renewConnectionId: 'conn-1'
				},
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(prismaMock.bankConnection.findFirst).toHaveBeenCalledWith({
				where: { id: 'conn-1', userId: 'user-1', provider: 'mock' },
				select: expect.objectContaining({ aspspName: true, aspspCountry: true })
			});
			// The bank list lookup and the persisted row both use the STORED bank, not the client input.
			expect(connector.listBanks).toHaveBeenCalledWith('DE');
			expect(connector.createConnection).toHaveBeenCalledWith(
				expect.objectContaining({ aspsp: { name: 'Stored Bank', country: 'DE' } })
			);
			const createCall = prismaMock.bankAuthorizationRequest.create.mock.calls[0][0] as {
				data: { aspspName: string; aspspCountry: string; renewsConnectionId: string | null };
			};
			expect(createCall.data.aspspName).toBe('Stored Bank');
			expect(createCall.data.aspspCountry).toBe('DE');
			expect(createCall.data.renewsConnectionId).toBe('conn-1');
		});

		it('sets renewsConnectionId to null when renewConnectionId is not passed (non-renewal flow)', async () => {
			const connector = fakeConnector({
				listBanks: vi.fn().mockResolvedValue([{ name: 'Bank A', country: 'FR' }]),
				createConnection: vi.fn().mockResolvedValue({
					authorizationUrl: 'https://bank.example/authorize',
					state: 'plain-state'
				})
			});
			prismaMock.bankAuthorizationRequest.deleteMany.mockResolvedValue({ count: 0 });
			prismaMock.bankAuthorizationRequest.create.mockResolvedValue({});

			await startBankAuthorization(baseInput, {
				env: ENABLED_ENV,
				now: () => NOW,
				getConnector: () => connector
			});

			expect(prismaMock.bankConnection.findFirst).not.toHaveBeenCalled();
			const createCall = prismaMock.bankAuthorizationRequest.create.mock.calls[0][0] as {
				data: { renewsConnectionId: string | null };
			};
			expect(createCall.data.renewsConnectionId).toBeNull();
		});

		it('throws not_found when the target connection does not exist or belongs to another user', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(null);
			const connector = fakeConnector();

			await expect(
				startBankAuthorization(
					{ ...baseInput, renewConnectionId: 'conn-not-mine' },
					{ env: ENABLED_ENV, getConnector: () => connector }
				)
			).rejects.toMatchObject({ code: 'not_found' });
			expect(connector.createConnection).not.toHaveBeenCalled();
		});

		it('throws not_found when the stored connection has null aspspName/aspspCountry', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
				aspspName: null,
				aspspCountry: null
			});
			const connector = fakeConnector();

			await expect(
				startBankAuthorization(
					{ ...baseInput, renewConnectionId: 'conn-1' },
					{ env: ENABLED_ENV, getConnector: () => connector }
				)
			).rejects.toMatchObject({ code: 'not_found' });
			expect(connector.createConnection).not.toHaveBeenCalled();
		});
	});
});

describe('completeBankAuthorization', () => {
	const baseRequest = {
		id: 'req-1',
		userId: 'user-1',
		provider: 'mock',
		stateHash: createHash('sha256').update('raw-state').digest('hex'),
		stateEncrypted: encryptSecret('raw-state'),
		aspspName: 'Bank A',
		aspspCountry: 'FR',
		expiresAt: new Date(NOW.getTime() + 60_000),
		consumedAt: null
	};

	it('throws invalid_state when state is missing from callback params, without querying prisma', async () => {
		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { code: 'abc' } },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'invalid_state' });
		expect(prismaMock.bankAuthorizationRequest.findUnique).not.toHaveBeenCalled();
	});

	it('throws invalid_state when the stateHash is unknown', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(null);
		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'abc' } },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'invalid_state' });
	});

	it('throws invalid_state when the request row belongs to another user', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
			...baseRequest,
			userId: 'someone-else'
		});
		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'abc' } },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'invalid_state' });
	});

	it('throws invalid_state when the request has expired', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
			...baseRequest,
			expiresAt: new Date(NOW.getTime() - 1)
		});
		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'abc' } },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'invalid_state' });
		expect(prismaMock.bankAuthorizationRequest.updateMany).not.toHaveBeenCalled();
	});

	it('throws invalid_state when the row is already consumed (single-use guard, updateMany count 0)', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 0 });

		await expect(
			completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'abc' } },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'invalid_state' });

		expect(prismaMock.bankAuthorizationRequest.updateMany).toHaveBeenCalledWith({
			where: { id: 'req-1', consumedAt: null },
			data: { consumedAt: NOW }
		});
	});

	it('throws authorization_failed (machine code only) when the connector rejects, never leaking params.code', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockRejectedValue(new Error('leaked secret code XYZ'))
		});

		let caught: unknown;
		try {
			await completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'super-secret-auth-code' } },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);
		} catch (error) {
			caught = error;
		}

		expect(caught).toMatchObject({ code: 'authorization_failed' });
		expect((caught as Error).message).not.toContain('super-secret-auth-code');
		expect((caught as Error).message).not.toContain('leaked secret code XYZ');
		// #2022: the reason reaches the log by its class only.
		expect(failures()).toMatchObject([{ [A.errorType]: 'Error' }]);
		expect(JSON.stringify(logged)).not.toMatch(/super-secret-auth-code|leaked secret code XYZ/);
	});

	it('on success, creates the BankConnection and resolves one bucket per returned account', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-1' });
		const consentExpiresAt = new Date('2027-01-14T00:00:00.000Z');
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockResolvedValue({
				providerSessionId: 'sess-1',
				credentialsEncrypted: 'enc-blob',
				consentExpiresAt,
				accounts: [
					{ id: 'acc-1', name: 'Compte courant', currency: 'EUR' },
					{ id: 'acc-2', name: 'Livret', currency: 'EUR' }
				]
			})
		});
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		const result = await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(result).toEqual({ connectionId: 'conn-1', accountCount: 2 });
		expect(prismaMock.bankConnection.create).toHaveBeenCalledWith({
			data: {
				userId: 'user-1',
				provider: 'mock',
				providerSessionId: 'sess-1',
				credentialsEncrypted: 'enc-blob',
				status: 'active',
				aspspName: 'Bank A',
				aspspCountry: 'FR',
				consentExpiresAt
			},
			select: { id: true }
		});

		expect(persistMock.resolveImportBucketAccount).toHaveBeenCalledTimes(2);
		expect(persistMock.resolveImportBucketAccount).toHaveBeenNthCalledWith(1, {
			userId: 'user-1',
			name: 'Compte courant',
			source: 'mock_connector',
			// The pair, never a bare currency: `ImportBucketInput.denomination` is one field so a
			// caller cannot supply a code without the exponent that says how to read the integers
			// filed under it. The provider names only the code, so the exponent is stated at the
			// call site in sync/service.ts rather than defaulted out of sight.
			denomination: { currency: 'EUR', exponent: 2 },
			bankConnectionId: 'conn-1',
			providerAccountId: 'acc-1',
			providerCashAccountType: null
		});
		expect(persistMock.resolveImportBucketAccount).toHaveBeenNthCalledWith(2, {
			userId: 'user-1',
			name: 'Livret',
			source: 'mock_connector',
			// The pair, never a bare currency: `ImportBucketInput.denomination` is one field so a
			// caller cannot supply a code without the exponent that says how to read the integers
			// filed under it. The provider names only the code, so the exponent is stated at the
			// call site in sync/service.ts rather than defaulted out of sight.
			denomination: { currency: 'EUR', exponent: 2 },
			bankConnectionId: 'conn-1',
			providerAccountId: 'acc-2',
			providerCashAccountType: null
		});
	});

	it('propagates the connector-reported cashAccountType onto providerCashAccountType', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-1' });
		const consentExpiresAt = new Date('2027-01-14T00:00:00.000Z');
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockResolvedValue({
				providerSessionId: 'sess-1',
				credentialsEncrypted: 'enc-blob',
				consentExpiresAt,
				accounts: [
					{ id: 'acc-1', name: 'Compte courant', currency: 'EUR', cashAccountType: 'CACC' }
				]
			})
		});
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(persistMock.resolveImportBucketAccount).toHaveBeenCalledWith(
			expect.objectContaining({ providerCashAccountType: 'CACC' })
		);
	});

	it('maps a non-mock provider id directly to Transaction.source', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
			...baseRequest,
			provider: 'enablebanking'
		});
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-2' });
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockResolvedValue({
				providerSessionId: 'sess-2',
				credentialsEncrypted: null,
				consentExpiresAt: null,
				accounts: [{ id: 'acc-1', name: 'Compte', currency: 'EUR' }]
			})
		});
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(persistMock.resolveImportBucketAccount).toHaveBeenCalledWith(
			expect.objectContaining({ source: 'enablebanking' })
		);
	});

	// #695. An account whose currency the provider never gave, or gave off the ISO 4217 table, was a
	// EUR bucket. It is now the member's base currency. #1500: a code on the table at any exponent is
	// the bucket's own (below), never JPY at exponent 2.
	it.each([
		['the provider did not say', null],
		['the code is off the table', 'HRK']
	])('creates the bucket in the base currency when %s', async (_name, currency) => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-1' });
		prismaMock.user.findUnique.mockResolvedValue({ baseCurrency: 'GBP' });
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockResolvedValue({
				providerSessionId: 'sess-1',
				credentialsEncrypted: null,
				consentExpiresAt: null,
				accounts: [
					{ id: 'acc-1', name: 'Compte', currency },
					{ id: 'acc-2', name: 'Dollars', currency: 'USD' }
				]
			})
		});
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(persistMock.resolveImportBucketAccount).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({ denomination: { currency: 'GBP', exponent: 2 } })
		);
		expect(persistMock.resolveImportBucketAccount).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({ denomination: { currency: 'USD', exponent: 2 } })
		);
	});

	// #1500. Breaks: the old `exponent === 2` gate puts a yen account in the base currency.
	it.each([
		['JPY', 0],
		['KWD', 3]
	])('creates a %s bucket at exponent %i', async (currency, exponent) => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(baseRequest);
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-1' });
		prismaMock.user.findUnique.mockResolvedValue({ baseCurrency: 'GBP' });
		const connector = fakeConnector({
			completeAuthorization: vi.fn().mockResolvedValue({
				providerSessionId: 'sess-1',
				credentialsEncrypted: null,
				consentExpiresAt: null,
				accounts: [{ id: 'acc-1', name: 'Compte', currency }]
			})
		});
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(persistMock.resolveImportBucketAccount).toHaveBeenCalledWith(
			expect.objectContaining({ denomination: { currency, exponent } })
		);
	});

	describe('renewal (request.renewsConnectionId set)', () => {
		it('updates the existing connection in place instead of creating one, and resolves buckets with its id', async () => {
			prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
				...baseRequest,
				renewsConnectionId: 'conn-1'
			});
			prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
			prismaMock.bankConnection.updateMany.mockResolvedValueOnce({ count: 1 });
			const consentExpiresAt = new Date('2027-02-01T00:00:00.000Z');
			const connector = fakeConnector({
				completeAuthorization: vi.fn().mockResolvedValue({
					providerSessionId: 'sess-renewed',
					credentialsEncrypted: 'enc-renewed',
					consentExpiresAt,
					accounts: [{ id: 'acc-1', name: 'Compte courant', currency: 'EUR' }]
				})
			});
			persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: false });
			// The same bucket before and after: the consent attached nothing new.
			prismaMock.account.findMany.mockResolvedValue([{ id: 'x' }]);

			const result = await completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ connectionId: 'conn-1', accountCount: 1 });
			expect(prismaMock.bankConnection.updateMany).toHaveBeenCalledWith({
				where: { id: 'conn-1', userId: 'user-1', provider: 'mock' },
				data: {
					providerSessionId: 'sess-renewed',
					credentialsEncrypted: 'enc-renewed',
					status: 'active',
					consentExpiresAt,
					lastSyncStatus: null,
					lastSyncError: null
				}
			});
			expect(prismaMock.bankConnection.create).not.toHaveBeenCalled();
			expect(persistMock.resolveImportBucketAccount).toHaveBeenCalledWith(
				expect.objectContaining({ bankConnectionId: 'conn-1', providerAccountId: 'acc-1' })
			);
			// No new bucket, so the cursor is kept: the renewal update is the only connection write.
			expect(prismaMock.bankConnection.updateMany).toHaveBeenCalledTimes(1);
		});

		it('clears the fetch cursor, scoped to the owner, when the renewal attaches a bucket the connection did not feed (#769)', async () => {
			// Reddened by removing the reset: the new bucket's first fetch starts at the overlap.
			prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
				...baseRequest,
				renewsConnectionId: 'conn-1'
			});
			prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
			prismaMock.bankConnection.updateMany.mockResolvedValue({ count: 1 });
			const connector = fakeConnector({
				completeAuthorization: vi.fn().mockResolvedValue({
					providerSessionId: 'sess-renewed',
					credentialsEncrypted: 'enc-renewed',
					consentExpiresAt: null,
					accounts: [
						{ id: 'acc-1', name: 'Compte courant', currency: 'EUR' },
						{ id: 'acc-2', name: 'Livret', currency: 'EUR' }
					]
				})
			});
			persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: false });
			prismaMock.account.findMany
				.mockResolvedValueOnce([{ id: 'bucket-1' }])
				.mockResolvedValueOnce([{ id: 'bucket-1' }, { id: 'bucket-2' }]);

			await completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(prismaMock.bankConnection.updateMany).toHaveBeenLastCalledWith({
				where: { id: 'conn-1', userId: 'user-1' },
				data: { lastCompleteSyncAt: null }
			});
		});

		it('falls back to creating a new connection when the renewal target was deleted meanwhile (updateMany count 0)', async () => {
			prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
				...baseRequest,
				renewsConnectionId: 'conn-deleted'
			});
			prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValueOnce({ count: 1 });
			prismaMock.bankConnection.updateMany.mockResolvedValueOnce({ count: 0 });
			prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-fresh' });
			const connector = fakeConnector({
				completeAuthorization: vi.fn().mockResolvedValue({
					providerSessionId: 'sess-1',
					credentialsEncrypted: 'enc-blob',
					consentExpiresAt: null,
					accounts: []
				})
			});

			const result = await completeBankAuthorization(
				{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ connectionId: 'conn-fresh', accountCount: 0 });
			expect(prismaMock.bankConnection.create).toHaveBeenCalledWith(
				expect.objectContaining({
					data: expect.objectContaining({ userId: 'user-1', provider: 'mock' })
				})
			);
		});
	});
});

describe('listUserBankConnections', () => {
	it('never returns providerSessionId, credentialsEncrypted or lastSyncError', async () => {
		prismaMock.bankConnection.findMany.mockResolvedValueOnce([
			{
				id: 'conn-1',
				provider: 'mock',
				aspspName: 'Bank A',
				status: 'active',
				consentExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
				lastSyncAt: new Date('2026-07-01T00:00:00.000Z'),
				lastSyncStatus: 'ok',
				createdAt: new Date('2026-06-01T00:00:00.000Z'),
				accounts: [
					{
						id: 'account-1',
						name: 'Compte courant',
						netWorthAccountId: 'nwa-1',
						providerCashAccountType: 'CACC',
						netWorthAccount: { name: 'Compte courant NW' }
					},
					{
						id: 'account-2',
						name: 'Livret',
						netWorthAccountId: null,
						providerCashAccountType: null,
						netWorthAccount: null
					}
				]
			}
		]);

		const result = await listUserBankConnections('user-1');

		expect(result).toEqual([
			{
				id: 'conn-1',
				provider: 'mock',
				aspspName: 'Bank A',
				status: 'active',
				consentExpiresAt: '2027-01-01T00:00:00.000Z',
				lastSyncAt: '2026-07-01T00:00:00.000Z',
				lastSyncStatus: 'ok',
				syncAvailableAt: '2026-07-01T06:00:00.000Z',
				accountCount: 2,
				accounts: [
					{
						id: 'account-1',
						name: 'Compte courant',
						netWorthAccountId: 'nwa-1',
						netWorthAccountName: 'Compte courant NW',
						providerCashAccountType: 'CACC'
					},
					{
						id: 'account-2',
						name: 'Livret',
						netWorthAccountId: null,
						netWorthAccountName: null,
						providerCashAccountType: null
					}
				],
				createdAt: '2026-06-01T00:00:00.000Z'
			}
		]);
		for (const connection of result) {
			expect(connection).not.toHaveProperty('providerSessionId');
			expect(connection).not.toHaveProperty('credentialsEncrypted');
			expect(connection).not.toHaveProperty('lastSyncError');
		}
		expect(prismaMock.bankConnection.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId: 'user-1' } })
		);
	});

	it('maps null dates to null strings', async () => {
		prismaMock.bankConnection.findMany.mockResolvedValueOnce([
			{
				id: 'conn-1',
				provider: 'mock',
				aspspName: null,
				status: 'active',
				consentExpiresAt: null,
				lastSyncAt: null,
				lastSyncStatus: null,
				createdAt: new Date('2026-06-01T00:00:00.000Z'),
				accounts: []
			}
		]);

		const [result] = await listUserBankConnections('user-1');
		expect(result.consentExpiresAt).toBeNull();
		expect(result.lastSyncAt).toBeNull();
	});

	it('sets syncAvailableAt to null when lastSyncAt is null', async () => {
		prismaMock.bankConnection.findMany.mockResolvedValueOnce([
			{
				id: 'conn-1',
				provider: 'mock',
				aspspName: 'Bank A',
				status: 'active',
				consentExpiresAt: null,
				lastSyncAt: null,
				lastSyncStatus: null,
				createdAt: new Date('2026-06-01T00:00:00.000Z'),
				accounts: []
			}
		]);

		const [result] = await listUserBankConnections('user-1');
		expect(result.syncAvailableAt).toBeNull();
	});
});

describe('syncBankConnection', () => {
	const activeConnection = {
		id: 'conn-1',
		userId: 'user-1',
		provider: 'mock',
		providerSessionId: 'sess-1',
		credentialsEncrypted: null,
		status: 'active' as const,
		aspspName: 'Bank A',
		consentExpiresAt: new Date(NOW.getTime() + 1000 * 60 * 60 * 24 * 30),
		lastSyncAt: null as Date | null,
		lastCompleteSyncAt: null as Date | null
	};

	it('throws not_found for a connection belonging to another user', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(null);
		await expect(
			syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW }
			)
		).rejects.toMatchObject({ code: 'not_found' });
		expect(prismaMock.bankConnection.findFirst).toHaveBeenCalledWith({
			where: { id: 'conn-1', userId: 'user-1' }
		});
	});

	it.each(['revoked', 'expired'])('returns outcome "unavailable" for status %s', async (status) => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({ ...activeConnection, status });
		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW }
		);
		expect(result).toEqual({ outcome: 'unavailable' });
		expect(prismaMock.bankConnection.update).not.toHaveBeenCalled();
	});

	it('marks the connection expired and returns "consent_expired" when consentExpiresAt has passed', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			consentExpiresAt: new Date(NOW.getTime() - 1)
		});
		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW }
		);
		expect(result).toEqual({ outcome: 'consent_expired' });
		expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
			where: { id: 'conn-1' },
			data: { status: 'expired' }
		});
	});

	it('returns "throttled" when lastSyncAt is under 6h old and force is not set', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: new Date(NOW.getTime() - 1000 * 60 * 60) // 1h ago
		});
		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW }
		);
		expect(result).toEqual({ outcome: 'throttled' });
	});

	it('returns "throttled" when the atomic claim loses the race to a concurrent sync (updateMany count 0)', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.bankConnection.updateMany.mockResolvedValueOnce({ count: 0 });

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW }
		);

		expect(result).toEqual({ outcome: 'throttled' });
		expect(prismaMock.bankConnection.updateMany).toHaveBeenCalledWith({
			where: { id: 'conn-1', userId: 'user-1', lastSyncAt: activeConnection.lastSyncAt },
			data: { lastSyncAt: NOW }
		});
		expect(prismaMock.account.findMany).not.toHaveBeenCalled();
	});

	it('bypasses the throttle when force is true', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: new Date(NOW.getTime() - 1000 * 60 * 60)
		});
		prismaMock.account.findMany.mockResolvedValueOnce([]);
		prismaMock.bankConnection.update.mockResolvedValueOnce({});
		const connector = fakeConnector();

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1', force: true },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
	});

	it('fetches only buckets with a non-null providerAccountId, persists via the shared module, and marks lastSyncStatus ok', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		// Every read of the buckets, including the re-read before the cursor write, sees the same
		// set: no renewal lands during this sync.
		prismaMock.account.findMany.mockResolvedValue([
			{ id: 'account-1', providerAccountId: 'acc-1' },
			{ id: 'account-2', providerAccountId: 'acc-2' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		persistMock.createImportBatch.mockResolvedValue('batch-1');
		persistMock.persistImportedTransactions.mockResolvedValue({
			importedRows: 3,
			duplicateRows: 1
		});
		const fetchTransactions = vi
			.fn()
			.mockResolvedValueOnce([{ id: 't1' }])
			.mockResolvedValueOnce([{ id: 't2' }]);
		const connector = fakeConnector({ fetchTransactions });

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(prismaMock.account.findMany).toHaveBeenCalledWith({
			where: { userId: 'user-1', bankConnectionId: 'conn-1', providerAccountId: { not: null } },
			select: {
				id: true,
				name: true,
				providerAccountId: true,
				netWorthAccountId: true,
				currency: true,
				exponent: true
			}
		});
		expect(fetchTransactions).toHaveBeenCalledTimes(2);
		expect(persistMock.createImportBatch).toHaveBeenCalledTimes(2);
		expect(persistMock.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 'user-1', source: 'mock_connector' })
		);
		expect(persistMock.persistImportedTransactions).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: 'user-1',
				accountId: 'account-1',
				importBatchId: 'batch-1',
				source: 'mock_connector'
			})
		);
		expect(result).toEqual({ outcome: 'synced', importedRows: 6, duplicateRows: 2 });
		expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
			where: { id: 'conn-1' },
			data: {
				lastSyncAt: NOW,
				lastCompleteSyncAt: NOW,
				lastSyncStatus: 'ok',
				lastSyncError: null
			}
		});
	});

	// #695. A row the provider declared in another currency than the bucket's is never written
	// under the bucket's currency: it is left out before the batch, and counted for the member.
	describe('#695: rows in another currency than the account', () => {
		function arrange(rows: { id: string; declaredCurrency?: string }[]) {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValue([
				{
					id: 'account-1',
					name: 'Checking',
					providerAccountId: 'acc-1',
					netWorthAccountId: null,
					currency: 'EUR'
				}
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 1,
				duplicateRows: 0
			});
			return fakeConnector({ fetchTransactions: vi.fn().mockResolvedValueOnce(rows) });
		}

		it('writes the rows in the account currency only, and counts the others per currency', async () => {
			const connector = arrange([
				{ id: 't1', declaredCurrency: 'EUR' },
				{ id: 't2', declaredCurrency: 'USD' },
				{ id: 't3', declaredCurrency: 'USD' }
			]);

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(persistMock.createImportBatch).toHaveBeenCalledWith(
				expect.objectContaining({ rowCount: 1 })
			);
			expect(persistMock.persistImportedTransactions).toHaveBeenCalledWith(
				expect.objectContaining({ transactions: [{ id: 't1', declaredCurrency: 'EUR' }] })
			);
			expect(result).toEqual({
				outcome: 'synced',
				importedRows: 1,
				duplicateRows: 0,
				otherCurrency: [{ currency: 'USD', account: 'EUR', accountName: 'Checking', rows: 2 }]
			});
		});

		it('counts per account, so two EUR accounts get a line each (#1502)', async () => {
			// SEPARATES « one entry per account » FROM « one per currency pair », which merged two
			// accounts into one sentence about « the account ».
			const connector = arrange([{ id: 't1', declaredCurrency: 'USD' }]);
			prismaMock.account.findMany.mockResolvedValue([
				{
					id: 'a1',
					name: 'Checking',
					providerAccountId: 'p1',
					netWorthAccountId: null,
					currency: 'EUR'
				},
				{
					id: 'a2',
					name: 'Savings',
					providerAccountId: 'p2',
					netWorthAccountId: null,
					currency: 'EUR'
				}
			]);
			connector.fetchTransactions = vi
				.fn()
				.mockResolvedValueOnce([{ id: 't1', declaredCurrency: 'USD' }])
				.mockResolvedValueOnce([{ id: 't2', declaredCurrency: 'USD' }]);

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toMatchObject({
				otherCurrency: [
					{ currency: 'USD', account: 'EUR', accountName: 'Checking', rows: 1 },
					{ currency: 'USD', account: 'EUR', accountName: 'Savings', rows: 1 }
				]
			});
		});

		it('creates no batch when no row is in the account currency', async () => {
			const connector = arrange([{ id: 't1', declaredCurrency: 'USD' }]);

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(persistMock.createImportBatch).not.toHaveBeenCalled();
			expect(persistMock.persistImportedTransactions).not.toHaveBeenCalled();
			expect(result).toEqual({
				outcome: 'synced',
				importedRows: 0,
				duplicateRows: 0,
				otherCurrency: [{ currency: 'USD', account: 'EUR', accountName: 'Checking', rows: 1 }]
			});
		});
	});

	/**
	 * How many calendar days a range asks the bank for, both ends included: what an ASPSP
	 * counts when it caps history at N days. Exact, with no tolerance, because the defect this
	 * separates is exactly one day wide: `today - 90` is a 91-day span, which a bank capping at
	 * 90 days refuses (422 WRONG_TRANSACTIONS_PERIOD at Enable Banking).
	 */
	const calendarDaysAsked = (range: { from: string; to: string }) =>
		(Date.parse(`${range.to}T00:00:00.000Z`) - Date.parse(`${range.from}T00:00:00.000Z`)) /
			(24 * 60 * 60 * 1000) +
		1;

	it('asks for exactly 90 calendar days, today included, on the first sync', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: null
		});
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		persistMock.createImportBatch.mockResolvedValue('batch-1');
		persistMock.persistImportedTransactions.mockResolvedValue({
			importedRows: 0,
			duplicateRows: 0
		});
		const fetchTransactions = vi.fn().mockResolvedValue([{ id: 't1' }]);
		const connector = fakeConnector({ fetchTransactions });

		await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		const [, , range] = fetchTransactions.mock.calls[0];
		expect(range.to).toBe('2026-07-19');
		expect(calendarDaysAsked(range)).toBe(90);
	});

	it('honors BANK_SYNC_FIRST_LOOKBACK_DAYS on the first sync, and refuses an unreadable or out-of-range value', async () => {
		const runFirstSync = async (lookbackValue: string) => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
				...activeConnection,
				lastSyncAt: null
			});
			prismaMock.account.findMany.mockResolvedValueOnce([
				{ id: 'account-1', providerAccountId: 'acc-1' }
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 0,
				duplicateRows: 0
			});
			const fetchTransactions = vi.fn().mockResolvedValue([{ id: 't1' }]);
			const connector = fakeConnector({ fetchTransactions });
			await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{
					env: { ...ENABLED_ENV, BANK_SYNC_FIRST_LOOKBACK_DAYS: lookbackValue },
					now: () => NOW,
					getConnector: () => connector
				}
			);
			const [, , range] = fetchTransactions.mock.calls[0];
			return calendarDaysAsked(range);
		};

		expect(await runFirstSync('2200')).toBe(2200);
		// The two edges: one day is today alone, and 3650 is the ceiling itself.
		expect(await runFirstSync('1')).toBe(1);
		expect(await runFirstSync('3650')).toBe(3650);
		// Before #754 each of these became the 90-day default silently, and `parseInt` read `30days`
		// as 30 and `1e3` as 1. Now each is refused with its reason; the boot check refuses the same
		// values before any sync runs.
		await expect(runFirstSync('3651')).rejects.toThrow(
			'BANK_SYNC_FIRST_LOOKBACK_DAYS=3651 is above the ceiling of 3650.'
		);
		for (const unreadable of ['0', 'not-a-number', '30days', '1e3']) {
			await expect(runFirstSync(unreadable)).rejects.toThrow(
				`BANK_SYNC_FIRST_LOOKBACK_DAYS must be a whole number of at least 1, written in the digits 0 to 9 only (got ${JSON.stringify(unreadable)}).`
			);
		}
	});

	it('starts a subsequent sync from the last COMPLETE sync minus 7 days, never from lastSyncAt (#763)', async () => {
		// Two different instants: an attempt after the last complete sync. A window read off
		// `lastSyncAt` would start on 2026-07-08; the cursor's starts on 2026-07-03.
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: new Date('2026-07-15T00:00:00.000Z'),
			lastCompleteSyncAt: new Date('2026-07-10T00:00:00.000Z')
		});
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		persistMock.createImportBatch.mockResolvedValue('batch-1');
		persistMock.persistImportedTransactions.mockResolvedValue({
			importedRows: 0,
			duplicateRows: 0
		});
		const fetchTransactions = vi.fn().mockResolvedValue([{ id: 't1' }]);
		const connector = fakeConnector({ fetchTransactions });

		await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1', force: true },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		const [, , range] = fetchTransactions.mock.calls[0];
		expect(range.from).toBe('2026-07-03'); // lastCompleteSyncAt - 7 days
	});

	describe('the window never asks for more than the lookback, and never ends before it starts', () => {
		/** The range one sync asks for, given what the connection row holds. */
		const rangeWith = async (lastCompleteSyncAt: Date | null) => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
				...activeConnection,
				lastSyncAt: lastCompleteSyncAt,
				lastCompleteSyncAt
			});
			prismaMock.account.findMany.mockResolvedValueOnce([
				{ id: 'account-1', providerAccountId: 'acc-1' }
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			const fetchTransactions = vi.fn().mockResolvedValue([]);
			await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1', force: true },
				{
					env: ENABLED_ENV,
					now: () => NOW,
					getConnector: () => fakeConnector({ fetchTransactions })
				}
			);
			return fetchTransactions.mock.calls[0][2] as { from: string; to: string };
		};
		const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

		// Reddened by removing the lower clamp: a cursor older than the lookback asked for more
		// history than a bank capping at the lookback serves, which it refuses on every sync.
		it('a cursor older than the lookback asks for exactly the first-sync window', async () => {
			const firstSync = await rangeWith(null);
			expect(await rangeWith(daysAgo(200))).toEqual(firstSync);
			// The boundary, from the other side: a cursor whose overlap still fits inside the
			// lookback keeps its own start, one day short of the full window.
			expect(calendarDaysAsked(await rangeWith(daysAgo(81)))).toBe(
				calendarDaysAsked(firstSync) - 1
			);
		});

		// Reddened by removing the future-cursor rule: a cursor after now gave `from` after `to`,
		// which the connector refuses as an invalid range on every sync.
		it('a cursor in the future (clock skew, a restore) is not trusted: the first-sync window', async () => {
			const firstSync = await rangeWith(null);
			const future = await rangeWith(new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000));
			expect(future.from <= future.to).toBe(true);
			expect(future).toEqual(firstSync);
		});
	});

	// This case and the one before it are reddened by a window read off `lastSyncAt`: anchored on
	// the attempt vs. on the last complete sync.
	it('asks for the whole first-sync window again after a first sync that failed (#763)', async () => {
		// The shape #763 leaves behind: an attempt on record and no complete sync. The window must
		// be the one a never-attempted connection gets, so the oracle is that run, not a constant.
		const rangeFor = async (lastSyncAt: Date | null) => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
				...activeConnection,
				lastSyncAt,
				lastCompleteSyncAt: null
			});
			prismaMock.account.findMany.mockResolvedValueOnce([
				{ id: 'account-1', providerAccountId: 'acc-1' }
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 0,
				duplicateRows: 0
			});
			const fetchTransactions = vi.fn().mockResolvedValue([{ id: 't1' }]);
			await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1', force: true },
				{
					env: ENABLED_ENV,
					now: () => NOW,
					getConnector: () => fakeConnector({ fetchTransactions })
				}
			);
			return fetchTransactions.mock.calls[0][2];
		};

		const neverAttempted = await rangeFor(null);
		const afterFailedFirstSync = await rangeFor(new Date(NOW.getTime() - 60 * 60 * 1000));
		expect(afterFailedFirstSync).toEqual(neverAttempted);
		// Calibration: the two ranges are not equal because the window ignores its input. A
		// complete sync one hour ago gives a different, narrower window.
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: new Date(NOW.getTime() - 60 * 60 * 1000),
			lastCompleteSyncAt: new Date(NOW.getTime() - 60 * 60 * 1000)
		});
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		const fetchTransactions = vi.fn().mockResolvedValue([]);
		await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1', force: true },
			{
				env: ENABLED_ENV,
				now: () => NOW,
				getConnector: () => fakeConnector({ fetchTransactions })
			}
		);
		expect(fetchTransactions.mock.calls[0][2].from > neverAttempted.from).toBe(true);
	});

	it('writes the fetch cursor on no path but a complete sync: not in the throttle claim, not on a failure (#763)', async () => {
		// Reddened separately by the cursor written in the claim (moved before anything is
		// persisted) and by the cursor written on the failure (moved over what was not fetched).
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce({
			...activeConnection,
			lastSyncAt: new Date(NOW.getTime() - 7 * 60 * 60 * 1000)
		});
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' },
			{ id: 'account-2', providerAccountId: 'acc-2' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		persistMock.createImportBatch.mockResolvedValue('batch-1');
		persistMock.persistImportedTransactions.mockResolvedValue({
			importedRows: 1,
			duplicateRows: 0
		});
		// The first bucket lands, the second one fails: the partial sync of the issue.
		const fetchTransactions = vi
			.fn()
			.mockResolvedValueOnce([{ id: 't1' }])
			.mockRejectedValueOnce(new Error('provider down'));

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => fakeConnector({ fetchTransactions }) }
		);

		expect(result).toEqual({ outcome: 'error' });
		expect(persistMock.persistImportedTransactions).toHaveBeenCalledTimes(1);
		const writes = [
			...prismaMock.bankConnection.updateMany.mock.calls,
			...prismaMock.bankConnection.update.mock.calls
		].map(([args]) => Object.keys((args as { data: object }).data));
		// Calibration: the claim and the failure write were both seen, so an empty list cannot pass.
		expect(writes).toEqual([['lastSyncAt'], ['lastSyncAt', 'lastSyncStatus', 'lastSyncError']]);
	});

	it('writes ok but no cursor when a bucket was attached after the sync read its buckets (#769)', async () => {
		// Reddened by removing the re-read: the cursor then vouches for a bucket nothing fetched.
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.account.findMany
			.mockResolvedValueOnce([{ id: 'account-1', providerAccountId: 'acc-1' }])
			.mockResolvedValueOnce([{ id: 'account-1' }, { id: 'account-2' }]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		const fetchTransactions = vi.fn().mockResolvedValue([]);

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => fakeConnector({ fetchTransactions }) }
		);

		expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
		expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
			where: { id: 'conn-1' },
			data: { lastSyncAt: NOW, lastSyncStatus: 'ok', lastSyncError: null }
		});
	});

	describe('a refused period (422 WRONG_TRANSACTIONS_PERIOD)', () => {
		const refusal = () =>
			new EnableBankingApiError(422, 'WRONG_TRANSACTIONS_PERIOD', 'Enable Banking API error');
		const syncWith = async (
			fetchTransactions: BankConnector['fetchTransactions'],
			lookback: string
		) => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValue([
				{ id: 'account-1', providerAccountId: 'acc-1' }
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			return syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1', force: true },
				{
					env: { ...ENABLED_ENV, BANK_SYNC_FIRST_LOOKBACK_DAYS: lookback },
					now: () => NOW,
					getConnector: () => fakeConnector({ fetchTransactions })
				}
			);
		};

		// Reddened by removing the retry: `error`, and the same wide window refused on every sync.
		it('is retried once, in the same sync, with the default window when the refused one was wider', async () => {
			const fetchTransactions = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue([]);

			expect((await syncWith(fetchTransactions, '400')).outcome).toBe('synced');
			const [first, retry] = fetchTransactions.mock.calls.map((call) => call[2]);
			expect(calendarDaysAsked(first)).toBe(400);
			expect(calendarDaysAsked(retry)).toBe(90);
			expect(retry.to).toBe(first.to);
		});

		it('is not retried when the refused window was already the default, and says so as its own outcome', async () => {
			const fetchTransactions = vi.fn().mockRejectedValue(refusal());

			expect(await syncWith(fetchTransactions, '90')).toEqual({ outcome: 'window_refused' });
			expect(fetchTransactions).toHaveBeenCalledTimes(1);
		});

		it('keeps `error` for every other failure: only the refused period names the setting', async () => {
			const fetchTransactions = vi
				.fn()
				.mockRejectedValue(new EnableBankingApiError(422, 'SOMETHING_ELSE', 'x'));

			expect(await syncWith(fetchTransactions, '400')).toEqual({ outcome: 'error' });
			expect(fetchTransactions).toHaveBeenCalledTimes(1);
		});
	});

	it('skips createImportBatch/persistImportedTransactions when the bucket has no transactions', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		const connector = fakeConnector({ fetchTransactions: vi.fn().mockResolvedValue([]) });

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(persistMock.createImportBatch).not.toHaveBeenCalled();
		expect(persistMock.persistImportedTransactions).not.toHaveBeenCalled();
		expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
	});

	it('on an EnableBankingApiError, stores a sanitized "http_STATUS:CODE" summary, sets status "error" only for 401/403, and returns outcome "error"', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		const connector = fakeConnector({
			fetchTransactions: vi
				.fn()
				.mockRejectedValue(new EnableBankingApiError(500, 'SOME_CODE', 'raw sensitive body'))
		});

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(result).toEqual({ outcome: 'error' });
		expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
			where: { id: 'conn-1' },
			data: { lastSyncAt: NOW, lastSyncStatus: 'error', lastSyncError: 'http_500:SOME_CODE' }
		});
		// #2022: the class and the status, never what the provider wrote.
		expect(failures()).toMatchObject([
			{ [A.errorType]: 'EnableBankingApiError', [A.errorCode]: 'HTTP_500' }
		]);
		expect(JSON.stringify(logged)).not.toMatch(/raw sensitive body|SOME_CODE/);
	});

	it('sets status "error" when the EnableBankingApiError is a 401 (auth rejection)', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		const connector = fakeConnector({
			fetchTransactions: vi
				.fn()
				.mockRejectedValue(new EnableBankingApiError(401, null, 'unauthorized'))
		});

		await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
			where: { id: 'conn-1' },
			data: { lastSyncAt: NOW, lastSyncStatus: 'error', lastSyncError: 'http_401' }
		});
		// Only the session that was refused: one renewed during the sync keeps its `active`.
		expect(prismaMock.bankConnection.updateMany).toHaveBeenLastCalledWith({
			where: { id: 'conn-1', userId: 'user-1', providerSessionId: 'sess-1' },
			data: { status: 'error' }
		});
	});

	it('stores the generic "sync_failed" marker (never the raw message) and leaves status untouched for a non-EnableBanking error', async () => {
		prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
		prismaMock.account.findMany.mockResolvedValueOnce([
			{ id: 'account-1', providerAccountId: 'acc-1' }
		]);
		prismaMock.bankConnection.update.mockResolvedValue({});
		const connector = fakeConnector({
			fetchTransactions: vi.fn().mockRejectedValue(new Error('database is on fire, leaking creds'))
		});

		const result = await syncBankConnection(
			{ userId: 'user-1', connectionId: 'conn-1' },
			{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
		);

		expect(result).toEqual({ outcome: 'error' });
		const updateCall = prismaMock.bankConnection.update.mock.calls[0][0] as {
			data: Record<string, unknown>;
		};
		expect(updateCall.data.lastSyncError).toBe('sync_failed');
		expect(updateCall.data.lastSyncError).not.toContain('database is on fire');
		expect(updateCall.data).not.toHaveProperty('status');
	});

	describe('an account outside the consent (#1438)', () => {
		const syncWith = async (
			listAccounts: BankConnector['listAccounts'],
			buckets = [
				{ id: 'account-1', providerAccountId: 'acc-1' },
				{ id: 'account-2', providerAccountId: 'not-consented' }
			]
		) => {
			logged.length = 0;
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValue(buckets);
			prismaMock.bankConnection.update.mockResolvedValue({});
			const connector = fakeConnector({
				listAccounts,
				fetchTransactions: vi.fn().mockResolvedValue([]),
				fetchAccountBalance: vi.fn().mockResolvedValue(null)
			});
			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1', force: true },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);
			return {
				result,
				read: [
					...vi.mocked(connector.fetchTransactions).mock.calls,
					...vi.mocked(connector.fetchAccountBalance!).mock.calls
				].map((call) => call[1]),
				stored: prismaMock.bankConnection.update.mock.calls.at(-1)![0].data,
				// A forced sync claims no throttle slot, so the one guarded write is the status.
				statusWrites: prismaMock.bankConnection.updateMany.mock.calls.map(([call]) => call),
				refusals: logged
					.filter(({ event }) => event === E.authzFail)
					.map(({ attributes }) => attributes)
			};
		};
		const consent = (...ids: string[]) =>
			vi.fn().mockResolvedValue(ids.map((id) => ({ id, name: id, currency: null })));
		const refusal = {
			[A.userPseudonym]: logUserPseudonym('user-1'),
			[A.authzReason]: 'not_found_or_not_owned',
			[A.authzReference]: 'account'
		};

		const askForRenewal = {
			where: { id: 'conn-1', userId: 'user-1', providerSessionId: 'sess-1' },
			data: { status: 'error' }
		};

		it('reads none of the accounts when one is outside, and logs one refusal', async () => {
			const sync = await syncWith(consent('acc-1'));
			expect(sync.result).toEqual({ outcome: 'error' });
			expect(sync.read).toEqual([]);
			// No cursor, and no status: the consent still covers another account of the connection.
			expect(sync.stored).toEqual({
				lastSyncAt: NOW,
				lastSyncStatus: 'error',
				lastSyncError: 'account_outside_consent'
			});
			expect(sync.statusWrites).toEqual([]);
			expect(sync.refusals).toEqual([refusal]);
			// The refusal is the line: no second one for the same sync.
			expect(failures()).toEqual([]);
		});

		it('asks for a renewal when the consent covers no account of the connection', async () => {
			const sync = await syncWith(consent());
			expect(sync.read).toEqual([]);
			expect(sync.stored).toMatchObject({ lastSyncError: 'account_outside_consent' });
			expect(sync.statusWrites).toEqual([askForRenewal]);
		});

		it('reads a session that the bank no longer knows as covering nothing', async () => {
			const sync = await syncWith(
				vi.fn().mockRejectedValue(new EnableBankingApiError(404, null, 'not found'))
			);
			expect(sync.read).toEqual([]);
			expect(sync.stored).toMatchObject({ lastSyncError: 'account_outside_consent' });
			expect(sync.statusWrites).toEqual([askForRenewal]);
		});

		it('reads nothing when the consent cannot be read, and refuses no account for it', async () => {
			const sync = await syncWith(
				vi.fn().mockRejectedValue(new EnableBankingApiError(503, null, 'unavailable'))
			);
			expect(sync.result).toEqual({ outcome: 'error' });
			expect(sync.read).toEqual([]);
			expect(sync.stored).toEqual({
				lastSyncAt: NOW,
				lastSyncStatus: 'error',
				lastSyncError: 'http_503'
			});
			expect(sync.statusWrites).toEqual([]);
			expect(sync.refusals).toEqual([]);
		});

		it("asks about this connection's session, once, and reads every account it covers", async () => {
			const listAccounts = consent('acc-2', 'acc-1', 'acc-3');
			const sync = await syncWith(listAccounts, [
				{ id: 'account-1', providerAccountId: 'acc-1' },
				{ id: 'account-2', providerAccountId: 'acc-2' }
			]);
			expect(sync.result).toMatchObject({ outcome: 'synced' });
			expect(listAccounts.mock.calls).toEqual([
				[expect.objectContaining({ providerSessionId: activeConnection.providerSessionId })]
			]);
			expect(sync.read).toEqual(['acc-1', 'acc-2', 'acc-1', 'acc-2']);
			expect(sync.refusals).toEqual([]);
		});

		it('asks the bank nothing for a connection with no account', async () => {
			const listAccounts = consent();
			expect((await syncWith(listAccounts, [])).result).toMatchObject({ outcome: 'synced' });
			expect(listAccounts).not.toHaveBeenCalled();
		});
	});

	describe('balance enrichment', () => {
		it('calls recordSyncedBalance when the bucket is linked and fetchAccountBalance resolves a balance', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValueOnce([
				{
					id: 'account-1',
					providerAccountId: 'acc-1',
					netWorthAccountId: 'nw-1',
					currency: 'EUR'
				}
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 0,
				duplicateRows: 0
			});
			const fetchAccountBalance = vi.fn().mockResolvedValue({
				balanceCents: 12345,
				currency: 'EUR',
				exponent: 2,
				balanceType: 'CLBD',
				asOf: new Date('2026-07-19')
			});
			const connector = fakeConnector({
				fetchTransactions: vi.fn().mockResolvedValue([]),
				fetchAccountBalance
			});

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
			expect(fetchAccountBalance).toHaveBeenCalledWith(expect.anything(), 'acc-1', 'EUR');
			expect(netWorthMock.recordSyncedBalance).toHaveBeenCalledWith('user-1', 'nw-1', 12345, NOW, {
				currency: 'EUR',
				exponent: 2
			});
		});

		/** A sync of one EUR bucket whose bank answers `balance`, and what it wrote on the account. */
		async function syncedBalanceWrites(
			balance: Record<string, unknown> | null,
			bucket: Record<string, unknown> = {}
		) {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValueOnce([
				{
					id: 'account-1',
					providerAccountId: 'acc-1',
					netWorthAccountId: null,
					currency: 'EUR',
					exponent: 2,
					...bucket
				}
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{
					env: ENABLED_ENV,
					now: () => NOW,
					getConnector: () =>
						fakeConnector({
							fetchTransactions: vi.fn().mockResolvedValue([]),
							fetchAccountBalance: vi.fn().mockResolvedValue(balance)
						})
				}
			);
			expect(result).toMatchObject({ outcome: 'synced' });
			return prismaMock.account.updateMany.mock.calls.map(([call]) => call);
		}
		const BOOKED = {
			balanceCents: 12345,
			currency: 'EUR',
			exponent: 2,
			balanceType: 'CLBD',
			asOf: new Date('2026-07-18T00:00:00.000Z')
		};

		it('keeps the booked balance of an account linked to nothing, on the day the bank dates it (#187)', async () => {
			expect(await syncedBalanceWrites(BOOKED)).toEqual([
				{
					// The connection too: a connection deleted mid-sync has cleared this pair.
					where: { id: 'account-1', userId: 'user-1', bankConnectionId: 'conn-1' },
					data: {
						syncedBalanceDate: new Date('2026-07-18T00:00:00.000Z'),
						syncedBalanceCents: 12345
					}
				}
			]);
			expect(netWorthMock.recordSyncedBalance).not.toHaveBeenCalled();
		});

		it('keeps an intraday balance once its day is over', async () => {
			expect(await syncedBalanceWrites({ ...BOOKED, balanceType: 'ITBD' })).toHaveLength(1);
		});

		it('converts it to the exponent the account is stored at', async () => {
			const [write] = await syncedBalanceWrites(
				{ ...BOOKED, balanceCents: 500, currency: 'JPY', exponent: 0 },
				{ currency: 'JPY', exponent: 2 }
			);
			expect(write.data.syncedBalanceCents).toBe(50_000);
		});

		it.each([
			['an expected balance, which counts what is not booked', { ...BOOKED, balanceType: 'XPCD' }],
			['a balance with no date', { ...BOOKED, asOf: null }],
			[
				'an intraday balance of today, which the day can still move',
				{ ...BOOKED, balanceType: 'ITBD', asOf: new Date('2026-07-19T00:00:00.000Z') }
			],
			['a balance dated tomorrow', { ...BOOKED, asOf: new Date('2026-07-20T00:00:00.000Z') }],
			['a balance in another currency', { ...BOOKED, currency: 'USD' }],
			['no balance', null]
		])('does not offer %s as a statement', async (_, balance) => {
			expect(await syncedBalanceWrites(balance)).toEqual([]);
		});

		it('leaves net worth alone when the bucket has no netWorthAccountId', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValueOnce([
				{ id: 'account-1', providerAccountId: 'acc-1', netWorthAccountId: null, currency: 'EUR' }
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 0,
				duplicateRows: 0
			});
			const fetchAccountBalance = vi.fn().mockResolvedValue(BOOKED);
			const connector = fakeConnector({
				fetchTransactions: vi.fn().mockResolvedValue([]),
				fetchAccountBalance
			});

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
			// Calibration: the balance was there to be recorded.
			expect(fetchAccountBalance).toHaveBeenCalledOnce();
			expect(netWorthMock.recordSyncedBalance).not.toHaveBeenCalled();
		});

		it('still completes as "synced" when fetchAccountBalance throws — the throw never propagates to the outer catch', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValue([
				{
					id: 'account-1',
					providerAccountId: 'acc-1',
					netWorthAccountId: 'nw-1',
					currency: 'EUR'
				}
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 3,
				duplicateRows: 0
			});
			const fetchAccountBalance = vi.fn().mockRejectedValue(new Error('balance endpoint down'));
			const connector = fakeConnector({
				fetchTransactions: vi.fn().mockResolvedValue([{ id: 't1' }]),
				fetchAccountBalance
			});
			const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ outcome: 'synced', importedRows: 3, duplicateRows: 0 });
			expect(netWorthMock.recordSyncedBalance).not.toHaveBeenCalled();
			expect(prismaMock.bankConnection.update).toHaveBeenCalledWith({
				where: { id: 'conn-1' },
				data: {
					lastSyncAt: NOW,
					lastCompleteSyncAt: NOW,
					lastSyncStatus: 'ok',
					lastSyncError: null
				}
			});
			warnSpy.mockRestore();
		});

		it('completes normally with no crash when the connector does not implement fetchAccountBalance at all', async () => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(activeConnection);
			prismaMock.account.findMany.mockResolvedValueOnce([
				{
					id: 'account-1',
					providerAccountId: 'acc-1',
					netWorthAccountId: 'nw-1',
					currency: 'EUR'
				}
			]);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 0,
				duplicateRows: 0
			});
			// No fetchAccountBalance key at all — matches an optional-method connector (e.g. the
			// EnableBanking stub / a minimal test double), not a spy resolving to undefined.
			const connector = fakeConnector({ fetchTransactions: vi.fn().mockResolvedValue([]) });

			const result = await syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{ env: ENABLED_ENV, now: () => NOW, getConnector: () => connector }
			);

			expect(result).toEqual({ outcome: 'synced', importedRows: 0, duplicateRows: 0 });
			expect(netWorthMock.recordSyncedBalance).not.toHaveBeenCalled();
		});
	});
});

describe('deleteBankConnection', () => {
	beforeEach(() => {
		// The callback receives the same fake as its `tx`, so both statements are observable.
		prismaMock.$transaction.mockImplementation((callback: (tx: typeof prismaMock) => unknown) =>
			callback(prismaMock)
		);
		prismaMock.account.updateMany.mockResolvedValue({ count: 0 });
	});

	it('scopes the delete by userId and connectionId, returning true when a row was deleted', async () => {
		prismaMock.bankConnection.deleteMany.mockResolvedValueOnce({ count: 1 });
		const result = await deleteBankConnection('user-1', 'conn-1');
		expect(result).toBe(true);
		expect(prismaMock.bankConnection.deleteMany).toHaveBeenCalledWith({
			where: { id: 'conn-1', userId: 'user-1' }
		});
	});

	it('returns false when no row matched (wrong user or unknown id)', async () => {
		prismaMock.bankConnection.deleteMany.mockResolvedValueOnce({ count: 0 });
		const result = await deleteBankConnection('user-1', 'conn-not-mine');
		expect(result).toBe(false);
	});

	/**
	 * The SHAPE of the clearing, which is what a fake can honestly answer: the `where` names the
	 * user AND the connection, so the write cannot reach a bucket belonging to either another
	 * tenant or another connection.
	 *
	 * Whether it actually clears anything, whether the bucket and its transactions survive, and
	 * whether a manual link is left alone are all questions about the database, and they are
	 * asserted against a real engine in `connectedBadgeOutlivesConnection.db-smoke.ts`. Removing
	 * the ownership clause leaves that suite green, which is recorded there rather than papered
	 * over: this assertion is the only place the clause is pinned at all.
	 */
	it('clears the net worth link on that connection’s buckets, scoped to the owner', async () => {
		expect.assertions(2);
		prismaMock.bankConnection.deleteMany.mockResolvedValueOnce({ count: 1 });

		await deleteBankConnection('user-1', 'conn-1');

		expect(prismaMock.account.updateMany).toHaveBeenCalledWith({
			where: { userId: 'user-1', bankConnectionId: 'conn-1', netWorthAccountId: { not: null } },
			data: { netWorthAccountId: null }
		});
		// Ordering is not decorative: the buckets are found BY the connection, so a clearing that
		// ran after the delete would find none.
		expect(Math.max(...prismaMock.account.updateMany.mock.invocationCallOrder)).toBeLessThan(
			prismaMock.bankConnection.deleteMany.mock.invocationCallOrder[0]
		);
	});
});

describe('BankSyncError', () => {
	it('carries only the machine code, never a param/context-dependent message', () => {
		const error = new BankSyncError('unknown_bank');
		expect(error.code).toBe('unknown_bank');
		expect(error.name).toBe('BankSyncError');
		expect(error.message).toBe('Bank sync error: unknown_bank');
	});
});

/**
 * L4a, the bank callback (#830's site: the owner is compared after the fetch by state hash). A
 * state that resolves to no row and a state owned by ANOTHER user are one refusal: one `authz_fail`
 * with reference `bank_authorization`, the same attributes, and the same thrown
 * `BankSyncError('invalid_state')`. An expired or consumed state of the caller's OWN is not an
 * authorization failure and writes none (contract « When »).
 */
describe('L4a: completeBankAuthorization logs a missing or foreign state as one refused reference', () => {
	const ownRequest = {
		id: 'req-l4a',
		userId: 'user-1',
		provider: 'mock',
		stateHash: createHash('sha256').update('raw-state').digest('hex'),
		stateEncrypted: encryptSecret('raw-state'),
		aspspName: 'Bank A',
		aspspCountry: 'FR',
		expiresAt: new Date(NOW.getTime() + 60_000),
		consumedAt: null
	};

	beforeEach(() => {
		logged.length = 0;
	});

	const messageOf = (thrown: string | { message: string }) =>
		typeof thrown === 'string' ? thrown : thrown.message;

	/** The thrown error as a caller sees it, and the authz_fail lines the call wrote. */
	async function complete(row: Record<string, unknown> | null, consumedCount = 1) {
		logged.length = 0;
		// Reset, not queued once: a refusal before the consume leaves a queued answer behind, and
		// the next call would read it instead of its own.
		prismaMock.bankAuthorizationRequest.findUnique.mockReset().mockResolvedValue(row);
		prismaMock.bankAuthorizationRequest.updateMany
			.mockReset()
			.mockResolvedValue({ count: consumedCount });
		type Thrown = { isBankSyncError: boolean; code: string | undefined; message: string };
		const thrown: Thrown | 'resolved' = await completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'abc' } },
			{ env: ENABLED_ENV, now: () => NOW }
		).then(
			() => 'resolved',
			(caught: unknown) => ({
				isBankSyncError: caught instanceof BankSyncError,
				code: (caught as { code?: string }).code,
				message: (caught as Error).message
			})
		);
		return {
			thrown,
			lines: logged.filter((line) => line.event === E.authzFail).map((line) => line.attributes)
		};
	}

	// Separates « both refusals are logged, identically » from « neither is » (today) and from « the
	// foreign one is told apart » (a second lookup, or the owner put in a field).
	it("a missing state and another user's state: one authz_fail bank_authorization each, deep-equal, same error", async () => {
		const missing = await complete(null);
		const foreign = await complete({ ...ownRequest, userId: 'someone-else' });
		expect({ missing, foreign }).toEqual({
			missing: {
				thrown: {
					isBankSyncError: true,
					code: 'invalid_state',
					message: messageOf(foreign.thrown)
				},
				lines: [
					{
						[A.userPseudonym]: logUserPseudonym('user-1'),
						[A.authzReason]: 'not_found_or_not_owned',
						[A.authzReference]: 'bank_authorization'
					}
				]
			},
			foreign: {
				thrown: {
					isBankSyncError: true,
					code: 'invalid_state',
					message: messageOf(missing.thrown)
				},
				lines: missing.lines
			}
		});
	});

	// Negative: green today. Red if the line is written for every invalid_state, rather than only
	// where the ownership-scoped resolution returned nothing.
	it("an expired or an already-consumed state of the caller's own writes no authz_fail", async () => {
		const expired = await complete({ ...ownRequest, expiresAt: new Date(NOW.getTime() - 1) });
		const consumed = await complete(ownRequest, 0);
		expect({ expired, consumed }).toEqual({
			expired: {
				thrown: { isBankSyncError: true, code: 'invalid_state', message: expect.any(String) },
				lines: []
			},
			consumed: {
				thrown: { isBankSyncError: true, code: 'invalid_state', message: expect.any(String) },
				lines: []
			}
		});
	});
});

/**
 * #1087: every write the bank doors make is logged after it commits. Each case names the two states
 * it separates. The sync counts are chosen so that the accumulator alone and the committed rows
 * fall in DIFFERENT buckets: a count read from the loop's variable reddens them.
 */
const { ImportWriteError } = await import('$lib/server/import/persist');

describe('#1087: the bank writes leave a data line', () => {
	const request = {
		id: 'req-1',
		userId: 'user-1',
		provider: 'mock',
		stateHash: createHash('sha256').update('raw-state').digest('hex'),
		stateEncrypted: encryptSecret('raw-state'),
		aspspName: 'Bank A',
		aspspCountry: 'FR',
		expiresAt: new Date(NOW.getTime() + 60_000),
		consumedAt: null
	};
	const established = {
		providerSessionId: 'sess-1',
		credentialsEncrypted: 'enc-blob',
		consentExpiresAt: null,
		accounts: [{ id: 'acc-1', name: 'Compte courant', currency: 'EUR' }]
	};
	const dataLines = () =>
		logged.filter((line) => line.event === 'sensitive_create' || line.event === 'sensitive_update');
	const line = (event: string, operation: string, extra: Record<string, unknown> = {}) => ({
		event,
		attributes: {
			[A.userPseudonym]: logUserPseudonym('user-1'),
			'budgetpilot.data.operation': operation,
			'budgetpilot.data.scope': 'bank_connection',
			...extra
		}
	});
	const complete = () =>
		completeBankAuthorization(
			{ userId: 'user-1', params: { state: 'raw-state', code: 'auth-code' } },
			{
				env: ENABLED_ENV,
				now: () => NOW,
				getConnector: () =>
					fakeConnector({ completeAuthorization: vi.fn().mockResolvedValue(established) })
			}
		);

	beforeEach(() => {
		logged.length = 0;
		prismaMock.bankAuthorizationRequest.updateMany.mockResolvedValue({ count: 1 });
		prismaMock.account.findMany.mockResolvedValue([]);
	});

	// A connection stored vs. none logged; and the line written right after the connection, so a
	// bucket resolution failing afterwards cannot leave a stored connection unlogged.
	it('a new connection writes sensitive_create connect_bank, even when a bucket then fails', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce(request);
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-1' });
		persistMock.resolveImportBucketAccount.mockRejectedValueOnce(new Error('bucket'));

		await expect(complete()).rejects.toThrow('bucket');
		expect(dataLines()).toEqual([line('sensitive_create', 'connect_bank')]);
	});

	// In place vs. created: a renewal changed an existing connection.
	it('a renewal in place writes sensitive_update renew_bank_connection', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
			...request,
			renewsConnectionId: 'conn-1'
		});
		prismaMock.bankConnection.updateMany.mockResolvedValue({ count: 1 });
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: false });

		await complete();
		expect(dataLines()).toEqual([line('sensitive_update', 'renew_bank_connection')]);
	});

	// The fallthrough is a creation, and says so: the renewal target was gone.
	it('a renewal whose connection was deleted meanwhile writes connect_bank, not a renewal', async () => {
		prismaMock.bankAuthorizationRequest.findUnique.mockResolvedValueOnce({
			...request,
			renewsConnectionId: 'conn-deleted'
		});
		prismaMock.bankConnection.updateMany.mockResolvedValueOnce({ count: 0 });
		prismaMock.bankConnection.create.mockResolvedValueOnce({ id: 'conn-fresh' });
		persistMock.resolveImportBucketAccount.mockResolvedValue({ accountId: 'x', created: true });

		await complete();
		expect(dataLines()).toEqual([line('sensitive_create', 'connect_bank')]);
	});

	describe('sync', () => {
		const connection = {
			id: 'conn-1',
			userId: 'user-1',
			provider: 'mock',
			providerSessionId: 'sess-1',
			credentialsEncrypted: null,
			status: 'active' as const,
			aspspName: 'Bank A',
			consentExpiresAt: new Date(NOW.getTime() + 1000 * 60 * 60 * 24 * 30),
			lastSyncAt: null as Date | null,
			lastCompleteSyncAt: null as Date | null
		};
		const twoBuckets = [
			{ id: 'account-1', providerAccountId: 'acc-1' },
			{ id: 'account-2', providerAccountId: 'acc-2' }
		];
		const sync = (fetchTransactions = vi.fn().mockResolvedValue([{ id: 't' }])) =>
			syncBankConnection(
				{ userId: 'user-1', connectionId: 'conn-1' },
				{
					env: ENABLED_ENV,
					now: () => NOW,
					getConnector: () => fakeConnector({ fetchTransactions })
				}
			);
		const created = (bucket: string) =>
			line('sensitive_create', 'sync_bank_connection', {
				'budgetpilot.data.transactions_created': bucket
			});

		beforeEach(() => {
			prismaMock.bankConnection.findFirst.mockResolvedValueOnce(connection);
			prismaMock.account.findMany.mockResolvedValue(twoBuckets);
			prismaMock.bankConnection.update.mockResolvedValue({});
			persistMock.createImportBatch.mockResolvedValue('batch-1');
		});

		it('a sync writes the transactions it created, bucketed', async () => {
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 3,
				duplicateRows: 0
			});
			await sync();
			expect(dataLines()).toEqual([created('2-9')]);
		});

		// The accumulator alone gives 9 ('2-9'); with the failing bucket's landed row, 10 ('10-99').
		it('a sync failing inside a bucket counts the rows that bucket committed (F1)', async () => {
			persistMock.persistImportedTransactions
				.mockResolvedValueOnce({ importedRows: 9, duplicateRows: 0 })
				.mockRejectedValueOnce(new ImportWriteError({ kind: 'failed', landedRows: 1 }));
			expect(await sync()).toEqual({ outcome: 'error' });
			expect(dataLines()).toEqual([created('10-99')]);
		});

		// An unreadable ledger is unknown, never the accumulator's figure dressed as a count.
		it('a ledger that could not be read writes unknown', async () => {
			persistMock.persistImportedTransactions
				.mockResolvedValueOnce({ importedRows: 9, duplicateRows: 0 })
				.mockRejectedValueOnce(new ImportWriteError({ kind: 'failed', landedRows: null }));
			await sync();
			expect(dataLines()).toEqual([created('unknown')]);
		});

		// A failure before any write still reached the bank with the stored consent: 0, not silence.
		it('a sync that failed at the bank before writing writes 0', async () => {
			await sync(vi.fn().mockRejectedValue(new Error('bank down')));
			expect(dataLines()).toEqual([created('0')]);
		});

		// The line does not depend on the status write: a connection deleted during the sync makes
		// that `update` throw on both paths, while the rows are already in the ledger (F4).
		it('the line survives a status write that throws', async () => {
			persistMock.persistImportedTransactions.mockResolvedValue({
				importedRows: 3,
				duplicateRows: 0
			});
			prismaMock.bankConnection.update.mockRejectedValue(new Error('row gone'));
			await expect(sync()).rejects.toThrow('row gone');
			expect(dataLines()).toEqual([created('2-9')]);
		});
	});
});

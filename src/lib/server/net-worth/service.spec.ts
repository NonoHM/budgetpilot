import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeNameKey } from '$lib/server/naming/nameKey';

const tx = vi.hoisted(() => ({
	// The member's row, held first by every writer of a balance. What that prevents is concurrency,
	// so it is asserted on real engines and not here.
	user: { updateMany: vi.fn(async () => ({ count: 1 })) },
	netWorthAccount: {
		create: vi.fn(),
		updateMany: vi.fn(),
		update: vi.fn(),
		findFirst: vi.fn()
	},
	savingsGoal: { updateMany: vi.fn() },
	// No account here holds positions: `positions.db-smoke.ts` answers for those that do.
	investmentPosition: { findFirst: vi.fn(async () => null), deleteMany: vi.fn() },
	netWorthSnapshot: {
		create: vi.fn(),
		/**
		 * `updateNetWorthAccount` derives the account's CURRENT balance from the newest snapshot
		 * rather than from the form, so a backdated edit adds history instead of rewriting the
		 * present. That read is modelled here as "the snapshots written in this call, newest last",
		 * which is enough for every case in this file — none of them backdates.
		 *
		 * It cannot be modelled further, and the boundary matters: a mock cannot honour
		 * `orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }]` against rows it does not store, so the
		 * behaviour that actually depends on the ordering — a backdated balance leaving the headline
		 * alone, and the headline agreeing with the curve — is asserted in
		 * `headlineAgreesWithCurve.db-smoke.ts` against all three real engines. Returning `null` here
		 * instead would be worse than useless: the `?? balanceCents` fallback would then reproduce
		 * exactly the OLD behaviour, and every test in this file would pass against the defect.
		 */
		findFirst: vi.fn()
	},
	account: {
		updateMany: vi.fn(),
		findFirst: vi.fn(),
		/**
		 * #501. The conflict read is a `findMany` now, and the change is worth more than a method on
		 * a fake: `findFirst` made the FAKE decide the verdict, by returning a conflicting row or
		 * null. It returns ROWS now, and `domain/netWorthLink` decides. So these tests exercise the
		 * real rule over a fixture instead of asserting that a mock returned what it was told to,
		 * which is the weakness AGENTS.md names for exactly this shape.
		 *
		 * The boundary is unchanged and still matters: Prisma treats an unrecognised `where` key as
		 * NO FILTER and no fake models that, so whether the SCOPING is right stays a db-smoke
		 * question. `oneSyncedBucketPerAccount.db-smoke.ts` is where it is answered.
		 */
		findMany: vi.fn()
	}
}));

const db = vi.hoisted(() => ({
	prisma: {
		// #1451: the base currency is read per member; none stored reads as EUR.
		user: { findUnique: vi.fn(async () => null) },
		netWorthAccount: {
			findMany: vi.fn(),
			updateMany: vi.fn(),
			findFirst: vi.fn()
		},
		netWorthSnapshot: {
			findMany: vi.fn()
		},
		account: {
			updateMany: vi.fn(),
			findFirst: vi.fn()
		},
		$transaction: vi.fn()
	}
}));

const manualAccount = vi.hoisted(() => ({
	ensureManualAccount: vi.fn(),
	findManualAccount: vi.fn()
}));

vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));
vi.mock('$lib/server/budget/dashboard', () => manualAccount);

const {
	createNetWorthAccount,
	deleteNetWorthAccount,
	getManualAccountNetWorthLink,
	linkBankAccountToNetWorth,
	readLinkableNetWorthAccounts,
	readNetWorthAccounts,
	readNetWorthSeries,
	recordSyncedBalance,
	setManualAccountNetWorthLink,
	updateNetWorthAccount
} = await import('./service');

const userId = 'user-1';

type TxMock = typeof tx;

beforeEach(() => {
	vi.clearAllMocks();
	db.prisma.$transaction.mockImplementation(async (cb: (tx: TxMock) => Promise<void>) => cb(tx));
	// No name conflict by default; individual tests override for the duplicate-name case.
	tx.netWorthAccount.findFirst.mockResolvedValue(null);
	// The pre-transaction read of the account's pair (#1451). EUR at 2 by default; a test that needs
	// another pair overrides it.
	db.prisma.netWorthAccount.findFirst.mockResolvedValue({ ...DEFAULT_DENOMINATION });
	// No other bucket feeds the target by default. An EMPTY ARRAY rather than a bucket already on
	// it, because "nothing else claims this line" is the ordinary state and a default that
	// conflicted would make every link test assert its own override.
	tx.account.findMany.mockResolvedValue([]);
	// "The newest snapshot" = the last one this call wrote. See the fake's own comment for why
	// returning `null` here would make every test in this file pass against the old defect.
	tx.netWorthSnapshot.findFirst.mockImplementation(async () => {
		const writes = tx.netWorthSnapshot.create.mock.calls;
		if (writes.length === 0) return null;
		return { balanceCents: writes[writes.length - 1][0].data.balanceCents };
	});
});

/** What every balance that is not a tracked loan's is stored with (#191). */
const NO_LOAN = { loanPaymentCents: null, loanRatePpm: null, loanFirstDueDate: null };

describe('readNetWorthAccounts', () => {
	beforeEach(() => db.prisma.netWorthSnapshot.findMany.mockResolvedValue([]));

	it('filtre par userId et exclut les comptes soft-deleted', async () => {
		db.prisma.netWorthAccount.findMany.mockResolvedValue([]);

		await readNetWorthAccounts(userId);

		expect(db.prisma.netWorthAccount.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId, deletedAt: null } })
		);
	});

	it('signale connected: true quand au moins un Account technique est lié', async () => {
		db.prisma.netWorthAccount.findMany.mockResolvedValue([
			{
				id: 'nw-1',
				name: 'Livret A',
				type: 'savings',
				balanceCents: 100_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: [
					{ id: 'acc-1', name: 'Manual', nameKey: null, source: 'manual', institution: null }
				]
			},
			{
				id: 'nw-2',
				name: 'Maison',
				type: 'real_estate',
				balanceCents: 200_000_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			}
		]);

		const result = await readNetWorthAccounts(userId);

		expect(result[0].connected).toBe(true);
		expect(result[1].connected).toBe(false);
	});

	it('resolves connected: false without throwing when the accounts are entirely absent from the row', async () => {
		db.prisma.netWorthAccount.findMany.mockResolvedValue([
			{
				id: 'nw-3',
				name: 'Compte sans lien',
				type: 'savings',
				balanceCents: 50_00,
				createdAt: new Date(),
				updatedAt: new Date()
				// no accounts field at all (defensive edge case, not expected with the real `include`)
			}
		]);

		const result = await readNetWorthAccounts(userId);

		expect(result[0].connected).toBe(false);
	});
});

describe('readNetWorthSeries', () => {
	/**
	 * This test used to assert `netWorthAccount.findMany` was NOT called, on the reasoning that every
	 * snapshot carries its own type so the account list adds nothing. That reasoning was right about
	 * TYPE and wrong about CLOSURE: without the deletion dates, each account's last balance was
	 * carried forward at every later timestamp including the rightmost one, so a closed account kept
	 * contributing to « today » forever and the curve disagreed with the headline above it (measured:
	 * 10 900,00 € against 2 400,00 €). The assertion is inverted deliberately, not relaxed.
	 */
	it('lit tous les snapshots ET les dates de clôture, ordonnés, y compris pour les comptes supprimés', async () => {
		db.prisma.netWorthSnapshot.findMany.mockResolvedValue([]);
		db.prisma.netWorthAccount.findMany.mockResolvedValue([]);

		await readNetWorthSeries(userId);

		expect(db.prisma.netWorthSnapshot.findMany).toHaveBeenCalledWith({
			where: { userId },
			// The order is load-bearing, not cosmetic: `buildNetWorthTimeline` sorts stably, so two
			// snapshots at the same instant keep the order they arrive in and the last one wins.
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
			select: {
				accountId: true,
				type: true,
				balanceCents: true,
				currency: true,
				exponent: true,
				capturedAt: true,
				loanPaymentCents: true,
				loanRatePpm: true,
				loanFirstDueDate: true
			}
		});
		expect(db.prisma.netWorthAccount.findMany).toHaveBeenCalledWith({
			where: { userId, deletedAt: { not: null } },
			select: { id: true, deletedAt: true }
		});
	});
});

describe('createNetWorthAccount', () => {
	it('crée le compte scopé userId et un premier snapshot avec le même solde et type', async () => {
		tx.netWorthAccount.create.mockResolvedValue({ id: 'acc-00000001' });

		await createNetWorthAccount(userId, {
			name: 'Livret A',
			type: 'savings',
			balance: '1 000,00'
		});

		expect(tx.netWorthAccount.create).toHaveBeenCalledWith({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name: 'Livret A',
				nameKey: computeNameKey('Livret A'),
				type: 'savings',
				balanceCents: 100_000
			},
			select: { id: true }
		});
		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: 'acc-00000001',
				type: 'savings',
				balanceCents: 100_000,
				capturedAt: expect.any(Date),
				...NO_LOAN
			}
		});
	});

	it('rejette un type inconnu sans toucher la base', async () => {
		await expect(
			createNetWorthAccount(userId, { name: 'X', type: 'crypto', balance: '10' })
		).rejects.toThrow();
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it('rejette un solde invalide sans toucher la base', async () => {
		await expect(
			createNetWorthAccount(userId, { name: 'X', type: 'checking', balance: 'abc' })
		).rejects.toThrow();
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it('rejette un nom déjà utilisé par un compte actif', async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: 'acc-existing' });

		await expect(
			createNetWorthAccount(userId, { name: 'Livret A', type: 'savings', balance: '10' })
		).rejects.toThrow();
		expect(tx.netWorthAccount.create).not.toHaveBeenCalled();
	});

	it('accepte une date de valeur passée (backdating) via asOfDate', async () => {
		tx.netWorthAccount.create.mockResolvedValue({ id: 'acc-00000001' });

		await createNetWorthAccount(userId, {
			name: 'Livret A',
			type: 'savings',
			balance: '100',
			asOfDate: '2026-01-15'
		});

		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: 'acc-00000001',
				type: 'savings',
				balanceCents: 10_000,
				capturedAt: new Date('2026-01-15T12:00:00.000Z'),
				...NO_LOAN
			}
		});
	});

	it('rejette une asOfDate dans le futur', async () => {
		const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

		await expect(
			createNetWorthAccount(userId, {
				name: 'X',
				type: 'checking',
				balance: '10',
				asOfDate: future
			})
		).rejects.toThrow();
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it('rejette une asOfDate malformée', async () => {
		await expect(
			createNetWorthAccount(userId, {
				name: 'X',
				type: 'checking',
				balance: '10',
				asOfDate: '15/01/2026'
			})
		).rejects.toThrow();
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});
});

describe('updateNetWorthAccount', () => {
	it('404 avant toute transaction si la lecture de la paire du compte ne trouve rien (autre utilisateur ou supprimé)', async () => {
		db.prisma.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(
			updateNetWorthAccount(userId, 'acc-00000001', { name: 'X', type: 'checking', balance: '10' })
		).rejects.toMatchObject({ status: 404 });

		expect(db.prisma.netWorthAccount.findFirst).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId, deletedAt: null },
			select: { currency: true, exponent: true }
		});
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
	});

	it("404 si le compte n'appartient pas à l'utilisateur ou est supprimé", async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(
			updateNetWorthAccount(userId, 'acc-00000001', { name: 'X', type: 'checking', balance: '10' })
		).rejects.toThrow();

		expect(tx.netWorthAccount.findFirst).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId, deletedAt: null }
		});
		expect(tx.netWorthAccount.updateMany).not.toHaveBeenCalled();
	});

	it('scope la mise à jour par id ET userId, et crée un nouveau snapshot si le solde change', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'savings',
							balanceCents: 50_000,
							// Deliberately NOT the application default. A snapshot must take its account's
							// pair, and a euro-at-2 fixture cannot tell that apart from the default.
							currency: 'KWD',
							exponent: 3
						}
		);

		// #1451: the balance is read at the account's exponent, so « 700 » is 700.000 KWD.
		db.prisma.netWorthAccount.findFirst.mockResolvedValue({ currency: 'KWD', exponent: 3 });
		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Livret A',
			type: 'savings',
			balance: '700'
		});

		// Two writes, and the split is the fix: `name` and `type` are what the account IS and are
		// written from the form, while `balanceCents` is a VERDICT ON THE PRESENT and is derived from
		// the newest snapshot. Written from the form, a backdated edit pushed a past balance into
		// "now" and the headline disagreed with the curve below it.
		expect(tx.netWorthAccount.updateMany).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId },
			data: {
				name: 'Livret A',
				nameKey: computeNameKey('Livret A'),
				type: 'savings'
			}
		});
		expect(tx.netWorthAccount.updateMany).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId },
			data: { balanceCents: 700_000 }
		});
		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith({
			data: {
				currency: 'KWD',
				exponent: 3,
				userId,
				accountId: 'acc-00000001',
				type: 'savings',
				balanceCents: 700_000,
				capturedAt: expect.any(Date),
				...NO_LOAN
			}
		});
	});

	it('ne crée pas de nouveau snapshot si ni le solde ni le type ne changent (renommage seul)', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'savings',
							balanceCents: 50_000,
							// Deliberately NOT the application default. A snapshot must take its account's
							// pair, and a euro-at-2 fixture cannot tell that apart from the default.
							currency: 'KWD',
							exponent: 3
						}
		);

		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Nouveau nom',
			type: 'savings',
			balance: '500'
		});

		expect(tx.netWorthSnapshot.create).not.toHaveBeenCalled();
	});

	it('crée un nouveau snapshot si seul le type change (bug #1 : le signe doit changer explicitement)', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'savings',
							balanceCents: 50_000,
							// Deliberately NOT the application default. A snapshot must take its account's
							// pair, and a euro-at-2 fixture cannot tell that apart from the default.
							currency: 'KWD',
							exponent: 3
						}
		);

		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Livret A',
			type: 'debt',
			balance: '500'
		});

		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith({
			data: {
				// The account's pair again, not the default: same discriminating fixture as above.
				currency: 'KWD',
				exponent: 3,
				userId,
				accountId: 'acc-00000001',
				type: 'debt',
				balanceCents: 50_000,
				capturedAt: expect.any(Date),
				...NO_LOAN
			}
		});
	});

	it('rejette le renommage vers un nom déjà utilisé par un autre compte actif', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) => {
				if ('name' in where) return { id: 'acc-other' };
				return {
					id: 'acc-00000001',
					userId,
					type: 'savings',
					balanceCents: 50_000,
					...DEFAULT_DENOMINATION
				};
			}
		);

		await expect(
			updateNetWorthAccount(userId, 'acc-00000001', {
				name: 'Compte courant',
				type: 'savings',
				balance: '500'
			})
		).rejects.toThrow();
		expect(tx.netWorthAccount.updateMany).not.toHaveBeenCalled();
	});

	it('délie tous les Account (manuel ET buckets CSV) quand le type devient non-liable (checking -> real_estate)', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'checking',
							balanceCents: 50_000,
							...DEFAULT_DENOMINATION
						}
		);
		tx.account.updateMany.mockResolvedValue({ count: 2 });

		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Compte courant',
			type: 'real_estate',
			balance: '500'
		});

		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { userId, netWorthAccountId: 'acc-00000001' },
			data: { netWorthAccountId: null }
		});
	});

	it('ne touche à aucun Account quand le type reste liable (savings -> debt)', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'savings',
							balanceCents: 50_000,
							// Deliberately NOT the application default. A snapshot must take its account's
							// pair, and a euro-at-2 fixture cannot tell that apart from the default.
							currency: 'KWD',
							exponent: 3
						}
		);

		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Livret A',
			type: 'debt',
			balance: '500'
		});

		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it(
		'délie quand même les Account quand le type change ENTRE deux types non-liables ' +
			"(real_estate -> other) : comportement documenté (no-op en pratique puisqu'aucun " +
			"Account n'a jamais pu être lié à un type non-liable, mais la condition du code " +
			'ne distingue pas ce cas — `type !== existing.type && !isLinkableNetWorthAccountType(type)`)',
		async () => {
			tx.netWorthAccount.findFirst.mockImplementation(
				async ({ where }: { where: Record<string, unknown> }) =>
					'nameKey' in where
						? null
						: {
								id: 'acc-00000001',
								userId,
								type: 'real_estate',
								balanceCents: 50_000,
								...DEFAULT_DENOMINATION
							}
			);
			tx.account.updateMany.mockResolvedValue({ count: 0 });

			await updateNetWorthAccount(userId, 'acc-00000001', {
				name: 'Bien divers',
				type: 'other',
				balance: '500'
			});

			expect(tx.account.updateMany).toHaveBeenCalledWith({
				where: { userId, netWorthAccountId: 'acc-00000001' },
				data: { netWorthAccountId: null }
			});
		}
	);

	it('ne touche à aucun Account quand le type non-liable ne change pas (real_estate -> real_estate)', async () => {
		tx.netWorthAccount.findFirst.mockImplementation(
			async ({ where }: { where: Record<string, unknown> }) =>
				'nameKey' in where
					? null
					: {
							id: 'acc-00000001',
							userId,
							type: 'real_estate',
							balanceCents: 50_000,
							...DEFAULT_DENOMINATION
						}
		);

		await updateNetWorthAccount(userId, 'acc-00000001', {
			name: 'Maison',
			type: 'real_estate',
			balance: '600'
		});

		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});
});

describe('getManualAccountNetWorthLink', () => {
	it('renvoie le netWorthAccountId du compte manuel quand il est lié', async () => {
		manualAccount.findManualAccount.mockResolvedValue({
			id: 'account-manual',
			netWorthAccountId: 'acc-00000001'
		});

		const result = await getManualAccountNetWorthLink(userId);

		expect(result).toBe('acc-00000001');
		expect(manualAccount.findManualAccount).toHaveBeenCalledWith(userId);
	});

	it("renvoie null si le compte manuel n'a jamais été créé", async () => {
		manualAccount.findManualAccount.mockResolvedValue(null);

		const result = await getManualAccountNetWorthLink(userId);

		expect(result).toBeNull();
	});

	it("renvoie null si le compte manuel existe mais n'est lié à rien", async () => {
		manualAccount.findManualAccount.mockResolvedValue({
			id: 'account-manual',
			netWorthAccountId: null
		});

		const result = await getManualAccountNetWorthLink(userId);

		expect(result).toBeNull();
	});
});

describe('setManualAccountNetWorthLink', () => {
	it('crée le compte manuel si besoin (ensureManualAccount) puis le lie, scopé par id ET userId', async () => {
		db.prisma.netWorthAccount.findFirst.mockResolvedValue({ id: 'acc-00000001' });
		manualAccount.ensureManualAccount.mockResolvedValue({ id: 'account-manual' });
		db.prisma.account.updateMany.mockResolvedValue({ count: 1 });

		await setManualAccountNetWorthLink(userId, 'acc-00000001');

		expect(db.prisma.netWorthAccount.findFirst).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId, deletedAt: null },
			select: { id: true }
		});
		expect(manualAccount.ensureManualAccount).toHaveBeenCalledWith(userId);
		expect(db.prisma.account.updateMany).toHaveBeenCalledWith({
			where: { id: 'account-manual', userId },
			data: { netWorthAccountId: 'acc-00000001' }
		});
	});

	it('délie le compte manuel quand netWorthAccountId vaut null, sans revalider aucune cible', async () => {
		manualAccount.ensureManualAccount.mockResolvedValue({ id: 'account-manual' });
		db.prisma.account.updateMany.mockResolvedValue({ count: 1 });

		await setManualAccountNetWorthLink(userId, null);

		expect(db.prisma.netWorthAccount.findFirst).not.toHaveBeenCalled();
		expect(db.prisma.account.updateMany).toHaveBeenCalledWith({
			where: { id: 'account-manual', userId },
			data: { netWorthAccountId: null }
		});
	});

	it("404 si l'id ciblé n'appartient pas à l'utilisateur ou est soft-deleted (défense en profondeur, F5)", async () => {
		db.prisma.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(setManualAccountNetWorthLink(userId, 'acc-other-user')).rejects.toThrow();
		expect(manualAccount.ensureManualAccount).not.toHaveBeenCalled();
		expect(db.prisma.account.updateMany).not.toHaveBeenCalled();
	});
});

describe('deleteNetWorthAccount', () => {
	// What a goal keeps of it is asserted on real engines (`api.db-smoke.ts`).
	beforeEach(() => {
		tx.netWorthAccount.findFirst.mockResolvedValue({ balanceCents: 1, ...DEFAULT_DENOMINATION });
	});

	it('soft-delete scopé par id ET userId (deletedAt renseigné, aucune ligne physiquement supprimée)', async () => {
		tx.netWorthAccount.updateMany.mockResolvedValue({ count: 1 });

		await deleteNetWorthAccount(userId, 'acc-00000001');

		expect(tx.netWorthAccount.updateMany).toHaveBeenCalledWith({
			where: { id: 'acc-00000001', userId, deletedAt: null },
			data: { deletedAt: expect.any(Date), cashCents: null }
		});
	});

	it("404 si aucune ligne mise à jour (compte d'un autre utilisateur ou déjà supprimé), sans délier quoi que ce soit", async () => {
		tx.netWorthAccount.updateMany.mockResolvedValue({ count: 0 });

		await expect(deleteNetWorthAccount(userId, 'acc-00000001')).rejects.toThrow();
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it('délie tous les Account technique pointant vers ce compte (manuel ET buckets CSV), pas seulement le lien manuel', async () => {
		tx.netWorthAccount.updateMany.mockResolvedValue({ count: 1 });
		tx.account.updateMany.mockResolvedValue({ count: 2 });

		await deleteNetWorthAccount(userId, 'acc-00000001');

		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { userId, netWorthAccountId: 'acc-00000001' },
			data: { netWorthAccountId: null }
		});
	});

	it('cycle lié → soft-delete → recréation même nom : le nouveau compte démarre sans aucun lien hérité', async () => {
		// The soft-deleted account's Account rows are unlinked as part of the delete itself
		// (see test above); a later createNetWorthAccount with the same name gets a brand new
		// id and never touches Account rows at all, so nothing can inherit a stale connection.
		tx.netWorthAccount.updateMany.mockResolvedValue({ count: 1 });
		tx.account.updateMany.mockResolvedValue({ count: 1 });
		await deleteNetWorthAccount(userId, 'acc-00000001');
		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { userId, netWorthAccountId: 'acc-00000001' },
			data: { netWorthAccountId: null }
		});

		tx.account.updateMany.mockClear();
		tx.netWorthAccount.findFirst.mockResolvedValue(null);
		tx.netWorthAccount.create.mockResolvedValue({ id: 'acc-00000002' });
		await createNetWorthAccount(userId, { name: 'Livret A', type: 'savings', balance: '100' });

		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});
});

describe('linkBankAccountToNetWorth', () => {
	const bucketId = 'bucket-00000001';
	const targetId = 'nw-00000001';

	it('404 si le bucket ne résout à aucun Account possédé par cet utilisateur, sans toucher la base', async () => {
		tx.account.findFirst.mockResolvedValue(null);

		await expect(linkBankAccountToNetWorth(userId, bucketId, targetId)).rejects.toThrow();

		// `bankConnectionId` joins the select in #501, and it is read rather than assumed: the shared
		// writer decides from it whether D4 applies to this bucket at all, because it also serves
		// /settings, whose buckets are not all synchronized. Still exactly two columns leaving the
		// database, which is what this pin is for.
		expect(tx.account.findFirst).toHaveBeenCalledWith({
			where: { id: bucketId, userId, bankConnectionId: { not: null } },
			select: { id: true, bankConnectionId: true }
		});
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it('404 si le bucket existe mais est un bucket CSV/manuel (bankConnectionId null)', async () => {
		// The where clause itself filters on bankConnectionId: { not: null }, so a CSV/manual
		// bucket never matches — Prisma returns null exactly like a nonexistent bucket.
		tx.account.findFirst.mockResolvedValue(null);

		await expect(linkBankAccountToNetWorth(userId, bucketId, targetId)).rejects.toThrow();
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it("404 si la cible n'existe pas, appartient à un autre utilisateur, ou est soft-deleted", async () => {
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(linkBankAccountToNetWorth(userId, bucketId, targetId)).rejects.toThrow();

		expect(tx.netWorthAccount.findFirst).toHaveBeenCalledWith({
			where: { id: targetId, userId, deletedAt: null },
			select: { id: true, type: true }
		});
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it("404 si la cible est d'un type non liable (real_estate/other)", async () => {
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: targetId, type: 'real_estate' });

		await expect(linkBankAccountToNetWorth(userId, bucketId, targetId)).rejects.toThrow();
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it('409 (already synced) si un autre bucket synchronisé est déjà lié à cette cible', async () => {
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: targetId, type: 'checking' });
		// A DIFFERENT bucket, synchronized, already on the target. The fake supplies the row and the
		// domain rule reaches the verdict, so this asserts D4 rather than asserting the mock.
		tx.account.findMany.mockResolvedValue([
			{ id: 'other-synced-bucket', bankConnectionId: 'conn-2' }
		]);

		await expect(linkBankAccountToNetWorth(userId, bucketId, targetId)).rejects.toThrow();

		// EVERY row feeding the line, with no `userId` clause: the two reads that authorise are
		// scoped, this one counts, and scoping a count would hide a foreign claimant rather than
		// keep anyone safe. See `link.ts` for the reasoning and the db-smoke that attacks it.
		expect(tx.account.findMany).toHaveBeenCalledWith({
			where: { netWorthAccountId: targetId },
			select: { id: true, bankConnectionId: true }
		});
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});

	it('ne considère pas un conflit le fait de relier le MÊME bucket à la cible où il est déjà lié', async () => {
		// The conflict lookup explicitly excludes `id: { not: bucketId }` — re-linking the same
		// bucket to its current target must succeed, not trip the D4 conflict check.
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: targetId, type: 'checking' });
		// The bucket ITSELF is what the line already carries. Under the rule the candidate replaces
		// its own row, so this is one claimant and not two.
		tx.account.findMany.mockResolvedValue([{ id: bucketId, bankConnectionId: 'conn-1' }]);
		tx.account.updateMany.mockResolvedValue({ count: 1 });

		await linkBankAccountToNetWorth(userId, bucketId, targetId);

		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { id: bucketId, userId },
			data: { netWorthAccountId: targetId }
		});
	});

	it("n'est pas gêné par un bucket CSV/manuel (bankConnectionId null) déjà lié à la même cible (seuls les buckets synchronisés comptent)", async () => {
		// #501 makes this case REAL rather than simulated. The read no longer filters, so the CSV
		// bucket is returned and the rule is what decides it is not a claimant: it writes no balance
		// snapshot, so it has nothing to fight with. The previous version returned null to imitate
		// Prisma's filtering, which asserted the imitation.
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: targetId, type: 'checking' });
		tx.account.findMany.mockResolvedValue([{ id: 'csv-bucket', bankConnectionId: null }]);
		tx.account.updateMany.mockResolvedValue({ count: 1 });

		await linkBankAccountToNetWorth(userId, bucketId, targetId);

		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { id: bucketId, userId },
			data: { netWorthAccountId: targetId }
		});
	});

	it('lie le bucket synchronisé à une cible valide sans conflit, scopé par id ET userId', async () => {
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.netWorthAccount.findFirst.mockResolvedValue({ id: targetId, type: 'savings' });
		tx.account.updateMany.mockResolvedValue({ count: 1 });

		await linkBankAccountToNetWorth(userId, bucketId, targetId);

		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { id: bucketId, userId },
			data: { netWorthAccountId: targetId }
		});
	});

	it('délie (netWorthAccountId: null) un bucket synchronisé possédé, sans valider aucune cible', async () => {
		tx.account.findFirst.mockResolvedValue({ id: bucketId, bankConnectionId: 'conn-1' });
		tx.account.updateMany.mockResolvedValue({ count: 1 });

		await linkBankAccountToNetWorth(userId, bucketId, null);

		expect(tx.netWorthAccount.findFirst).not.toHaveBeenCalled();
		// And no conflict read either: a clear has no reference to authorise and nothing to contest.
		expect(tx.account.findMany).not.toHaveBeenCalled();
		expect(tx.account.updateMany).toHaveBeenCalledWith({
			where: { id: bucketId, userId },
			data: { netWorthAccountId: null }
		});
	});

	it('404 si accountId est vide/invalide (normalizeId), sans toucher la base', async () => {
		await expect(linkBankAccountToNetWorth(userId, '   ', targetId)).rejects.toThrow();
		expect(db.prisma.$transaction).not.toHaveBeenCalled();
		expect(tx.account.findFirst).not.toHaveBeenCalled();
		expect(tx.account.updateMany).not.toHaveBeenCalled();
	});
});

describe('recordSyncedBalance', () => {
	const netWorthAccountId = 'nw-00000001';
	const capturedAt = new Date('2026-07-20T10:00:00.000Z');

	it('writes both the account balance and a new snapshot when the balance differs', async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue({
			id: netWorthAccountId,
			type: 'checking',
			balanceCents: 100_00,
			...DEFAULT_DENOMINATION
		});

		await recordSyncedBalance(userId, netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION);

		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId: netWorthAccountId,
				type: 'checking',
				balanceCents: 250_00,
				capturedAt,
				...NO_LOAN
			}
		});
		// The account's balance is DERIVED from the newest snapshot rather than written from the
		// connector's figure, through the same helper the manual edit uses. Writing it directly is
		// what let a sync landing behind a same-day manual balance put a superseded figure in the
		// headline while the curve kept the user's, which is the disagreement this release closes.
		// Scoped by userId as well as by id, which the direct `update` was not.
		expect(tx.netWorthAccount.updateMany).toHaveBeenCalledWith({
			where: { id: netWorthAccountId, userId },
			data: { balanceCents: 250_00 }
		});
	});

	it('is a no-op (no account update, no snapshot) when the balance is unchanged', async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue({
			...DEFAULT_DENOMINATION,
			id: netWorthAccountId,
			type: 'checking',
			balanceCents: 250_00
		});

		await recordSyncedBalance(userId, netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION);

		expect(tx.netWorthAccount.updateMany).not.toHaveBeenCalled();
		expect(tx.netWorthSnapshot.create).not.toHaveBeenCalled();
	});

	it('two consecutive calls with the same balanceCents only ever produce one snapshot row', async () => {
		tx.netWorthAccount.findFirst.mockResolvedValueOnce({
			...DEFAULT_DENOMINATION,
			id: netWorthAccountId,
			type: 'checking',
			balanceCents: 100_00
		});
		await recordSyncedBalance(userId, netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION);
		expect(tx.netWorthSnapshot.create).toHaveBeenCalledTimes(1);

		// Second call: the stored balance is now 250_00 (simulated by the mock resolving the
		// already-updated value), so it must be a no-op.
		tx.netWorthAccount.findFirst.mockResolvedValueOnce({
			...DEFAULT_DENOMINATION,
			id: netWorthAccountId,
			type: 'checking',
			balanceCents: 250_00
		});
		await recordSyncedBalance(userId, netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION);

		expect(tx.netWorthSnapshot.create).toHaveBeenCalledTimes(1);
		expect(tx.netWorthAccount.updateMany).toHaveBeenCalledTimes(1);
	});

	it('is a silent no-op when the netWorthAccountId does not belong to userId', async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(
			recordSyncedBalance('other-user', netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION)
		).resolves.toBeUndefined();

		expect(tx.netWorthAccount.findFirst).toHaveBeenCalledWith({
			where: { id: netWorthAccountId, userId: 'other-user', deletedAt: null },
			// The pair is selected because the snapshot copies it: a snapshot that took the
			// application default instead would disagree with the account it was taken from.
			select: { id: true, type: true, balanceCents: true, currency: true, exponent: true }
		});
		expect(tx.netWorthAccount.updateMany).not.toHaveBeenCalled();
		expect(tx.netWorthSnapshot.create).not.toHaveBeenCalled();
	});

	it('is a silent no-op for a soft-deleted account (excluded by the deletedAt: null filter)', async () => {
		// The where clause itself filters deletedAt: null, so Prisma returns null exactly like
		// a nonexistent account — simulate that filtering behavior.
		tx.netWorthAccount.findFirst.mockResolvedValue(null);

		await expect(
			recordSyncedBalance(userId, netWorthAccountId, 250_00, capturedAt, DEFAULT_DENOMINATION)
		).resolves.toBeUndefined();

		expect(tx.netWorthAccount.updateMany).not.toHaveBeenCalled();
		expect(tx.netWorthSnapshot.create).not.toHaveBeenCalled();
	});

	it("uses the account's CURRENT type for the snapshot, not something passed in", async () => {
		tx.netWorthAccount.findFirst.mockResolvedValue({
			...DEFAULT_DENOMINATION,
			id: netWorthAccountId,
			type: 'savings',
			balanceCents: 0
		});

		await recordSyncedBalance(userId, netWorthAccountId, 500_00, capturedAt, DEFAULT_DENOMINATION);

		expect(tx.netWorthSnapshot.create).toHaveBeenCalledWith(
			expect.objectContaining({ data: expect.objectContaining({ type: 'savings' }) })
		);
	});
});

describe('readLinkableNetWorthAccounts', () => {
	beforeEach(() => db.prisma.netWorthSnapshot.findMany.mockResolvedValue([]));

	it('returns only active, linkable-type accounts as {id, name}, scoped to the given userId', async () => {
		db.prisma.netWorthAccount.findMany.mockResolvedValue([
			{
				id: 'nw-1',
				name: 'Compte courant',
				type: 'checking',
				balanceCents: 100_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: [
					{ id: 'acc-1', name: 'Manual', nameKey: null, source: 'manual', institution: null }
				]
			},
			{
				id: 'nw-2',
				name: 'Livret',
				type: 'savings',
				balanceCents: 200_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			},
			{
				id: 'nw-3',
				name: 'PEA',
				type: 'investment',
				balanceCents: 300_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			},
			{
				id: 'nw-4',
				name: 'Crédit auto',
				type: 'debt',
				balanceCents: -50_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			},
			{
				id: 'nw-5',
				name: 'Maison',
				type: 'real_estate',
				balanceCents: 200_000_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			},
			{
				id: 'nw-6',
				name: 'Autre',
				type: 'other',
				balanceCents: 1_00,
				createdAt: new Date(),
				updatedAt: new Date(),
				accounts: []
			}
		]);

		const result = await readLinkableNetWorthAccounts(userId);

		expect(db.prisma.netWorthAccount.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId, deletedAt: null } })
		);
		expect(result).toEqual([
			{ id: 'nw-1', name: 'Compte courant' },
			{ id: 'nw-2', name: 'Livret' },
			{ id: 'nw-3', name: 'PEA' },
			{ id: 'nw-4', name: 'Crédit auto' }
		]);
	});

	it('returns an empty array when there is nothing to link', async () => {
		db.prisma.netWorthAccount.findMany.mockResolvedValue([]);

		expect(await readLinkableNetWorthAccounts(userId)).toEqual([]);
	});
});

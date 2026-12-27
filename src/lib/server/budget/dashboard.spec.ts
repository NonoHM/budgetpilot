import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';

const db = vi.hoisted(() => ({
	prisma: {
		// #1451: the base currency is read per member; none stored reads as EUR.
		user: { findUnique: vi.fn(async () => null) },
		transaction: {
			findMany: vi.fn(),
			create: vi.fn()
		},
		monthlyBudget: {
			findMany: vi.fn(),
			findFirst: vi.fn(),
			upsert: vi.fn(),
			updateMany: vi.fn(),
			deleteMany: vi.fn()
		},
		categoryNatureMapping: {
			findMany: vi.fn()
		},
		account: {
			upsert: vi.fn(),
			findUnique: vi.fn()
		},
		category: {
			upsert: vi.fn(),
			findFirst: vi.fn(),
			findMany: vi.fn()
		}
	}
}));

vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

// The L4b-2 block reads the `sensitive_delete` lines a merging edit writes.
vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		logged.push(event);
	}
}));

const {
	createManualTransaction,
	deleteBudget,
	getCurrentMonth,
	parseManualAmountCents,
	parseMonth,
	readBudgetCategoryOptions,
	readDashboardData,
	readDashboardDataForRange,
	readCurrentMonthSpending,
	readMonthlyBudgets,
	saveBudget,
	spentCentsFor,
	updateBudget
} = await import('./dashboard');
import type { CategorySpending } from './dashboard';
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');

describe('parseManualAmountCents', () => {
	it('convertit un montant manuel en centimes', () => {
		expect.assertions(4);

		expect(parseManualAmountCents('12,34', DEFAULT_DENOMINATION)).toBe(1_234);
		expect(parseManualAmountCents('-42.10', DEFAULT_DENOMINATION)).toBe(-4_210);
		expect(parseManualAmountCents('100', DEFAULT_DENOMINATION)).toBe(10_000);
		expect(parseManualAmountCents('1 234,5', DEFAULT_DENOMINATION)).toBe(123_450);
	});

	it('rejette les montants invalides ou nuls', () => {
		expect.assertions(4);

		expect(parseManualAmountCents('0', DEFAULT_DENOMINATION)).toBeNull();
		expect(parseManualAmountCents('12.345', DEFAULT_DENOMINATION)).toBeNull();
		expect(parseManualAmountCents('abc', DEFAULT_DENOMINATION)).toBeNull();
		expect(parseManualAmountCents('1000000.01', DEFAULT_DENOMINATION)).toBeNull();
	});

	it('rejette un + explicite (contrairement à parseAmountCents côté import)', () => {
		expect(parseManualAmountCents('+42.90', DEFAULT_DENOMINATION)).toBeNull();
	});

	it('accepte un montant juste sous la borne de 100 000 000 centimes', () => {
		expect(parseManualAmountCents('999999.99', DEFAULT_DENOMINATION)).toBe(99_999_999);
	});

	it('rejette un montant juste au-dessus de la borne de 100 000 000 centimes', () => {
		expect(parseManualAmountCents('1000000.01', DEFAULT_DENOMINATION)).toBeNull();
	});

	it('accepte un montant exactement à la borne de 100 000 000 centimes (borne inclusive)', () => {
		expect(parseManualAmountCents('1000000.00', DEFAULT_DENOMINATION)).toBe(100_000_000);
	});

	it("rejette une saisie composée uniquement d'espaces", () => {
		expect(parseManualAmountCents('   ', DEFAULT_DENOMINATION)).toBeNull();
	});
});

describe('saveBudget validation', () => {
	it('réutilise une conversion qui rejette les budgets nuls', () => {
		expect.assertions(1);

		expect(parseManualAmountCents('0', DEFAULT_DENOMINATION)).toBeNull();
	});

	it('rejette une categorie invalide', async () => {
		expect.assertions(1);

		await expect(
			saveBudget('user-a', {
				category: 'Budget<',
				limit: '100'
			})
		).rejects.toMatchObject({ body: { message: 'Catégorie invalide' } });
	});

	it('rejette le nom sentinel "uncategorized" avec le meme message que /categories', async () => {
		expect.assertions(2);

		await expect(
			saveBudget('user-a', {
				category: 'uncategorized',
				limit: '100'
			})
		).rejects.toMatchObject({ status: 400, body: { message: 'Ce nom est réservé.' } });
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
	});

	it('rejette un montant nul', async () => {
		await expect(saveBudget('user-a', { category: 'Loisirs', limit: '0' })).rejects.toMatchObject({
			status: 400
		});
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
	});

	it('rejette un montant négatif (un budget ne peut pas être négatif)', async () => {
		await expect(saveBudget('user-a', { category: 'Loisirs', limit: '-50' })).rejects.toMatchObject(
			{
				status: 400
			}
		);
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
	});

	it('rejette un montant au-dessus de MAX_MANUAL_AMOUNT_MAJOR (1 000 000 €, 100 000 000 centimes)', async () => {
		await expect(
			saveBudget('user-a', { category: 'Loisirs', limit: '1000000.01' })
		).rejects.toMatchObject({ status: 400 });
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
	});

	it('accepte un montant valide', async () => {
		db.prisma.category.upsert.mockResolvedValue({ id: 'cat-1' });
		db.prisma.monthlyBudget.upsert.mockResolvedValue({ id: 'budget-1' });

		await saveBudget('user-a', { category: 'Loisirs', limit: '250' });

		expect(db.prisma.monthlyBudget.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				update: expect.objectContaining({ amountCents: 25_000 })
			})
		);
	});

	it('accepte un montant juste sous MAX_MANUAL_AMOUNT_MAJOR', async () => {
		db.prisma.category.upsert.mockResolvedValue({ id: 'cat-1' });
		db.prisma.monthlyBudget.upsert.mockResolvedValue({ id: 'budget-1' });

		await saveBudget('user-a', { category: 'Loisirs', limit: '999999.99' });

		expect(db.prisma.monthlyBudget.upsert).toHaveBeenCalledWith(
			expect.objectContaining({
				update: expect.objectContaining({ amountCents: 99_999_999 })
			})
		);
	});
});

describe('parseMonth', () => {
	it('accepte un mois YYYY-MM valide', () => {
		expect.assertions(1);

		expect(parseMonth('2026-06')).toBe('2026-06');
	});

	it('rejette un mois hors plage', () => {
		expect.assertions(1);

		expect(() => parseMonth('2026-13')).toThrow();
	});
});

describe('readDashboardData', () => {
	const userId = 'user-a';

	beforeEach(() => {
		vi.clearAllMocks();
		// resolveCategoryByName / upsertBudgetByFoldedName look for an existing folded match
		// before upserting; "none yet" is the default these specs assume.
		db.prisma.category.findFirst.mockResolvedValue(null);
		db.prisma.monthlyBudget.findFirst.mockResolvedValue(null);
		db.prisma.transaction.findMany.mockResolvedValue([
			{
				id: 'income-any-source',
				date: new Date('2026-06-05T00:00:00.000Z'),
				label: 'Salaire',
				amountCents: 200_000,
				currency: 'EUR',
				exponent: 2,
				type: 'income',
				source: 'unknown_source',
				manualCategory: null,
				natureManual: null,
				category: { name: 'Revenus' },
				splits: [],
				transferPairId: null
			},
			{
				id: 'expense-any-source',
				date: new Date('2026-06-10T00:00:00.000Z'),
				label: 'Courses',
				amountCents: -12_000,
				currency: 'EUR',
				exponent: 2,
				type: 'expense',
				source: 'legacy_import',
				manualCategory: 'Maison',
				natureManual: null,
				category: { name: 'Alimentation' },
				splits: [],
				transferPairId: null
			}
		]);
		db.prisma.monthlyBudget.findMany.mockResolvedValue([]);
		db.prisma.categoryNatureMapping.findMany.mockResolvedValue([
			{
				categoryName: 'Maison',
				nature: 'transfer',
				id: 'mapping-1',
				createdAt: new Date(),
				updatedAt: new Date()
			}
		]);
	});

	it('récupère toutes les transactions du mois sans filtre source', async () => {
		expect.assertions(6);

		const data = await readDashboardData(userId, '2026-06');

		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				// #1453: every currency is read, then converted into the base (convertRows); the
				// pair is SELECTED so the conversion can tell a base row from a foreign one.
				select: expect.objectContaining({ currency: true, exponent: true }),
				where: {
					userId,
					date: {
						gte: new Date('2026-06-01T00:00:00.000Z'),
						lt: new Date('2026-07-01T00:00:00.000Z')
					}
				}
			})
		);
		expect(db.prisma.monthlyBudget.findMany.mock.calls[0][0].where.userId).toBe(userId);
		expect(db.prisma.transaction.findMany.mock.calls[0][0].where).not.toHaveProperty('source');
		expect(data.transactions.map((transaction) => transaction.id)).toEqual([
			'income-any-source',
			'expense-any-source'
		]);
		expect(data.transactions[1].category).toBe('Maison');
		expect(data.transactions[1].nature).toBe('transfer');
	});

	it('récupère les transactions sur une période glissante sans filtre source', async () => {
		expect.assertions(7);

		db.prisma.transaction.findMany.mockResolvedValueOnce([
			{
				id: 'income-last-month',
				date: new Date('2026-05-28T00:00:00.000Z'),
				label: 'Salaire',
				amountCents: 177_000,
				currency: 'EUR',
				exponent: 2,
				type: 'income',
				source: 'legacy_import',
				manualCategory: 'Revenus exceptionnels',
				natureManual: null,
				category: { name: 'Revenus' },
				splits: [],
				transferPairId: null
			}
		]);

		const data = await readDashboardDataForRange(userId, {
			from: new Date('2026-05-27T00:00:00.000Z'),
			to: new Date('2026-06-26T00:00:00.000Z'),
			budgetMonth: '2026-05'
		});

		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				// #1453: every currency is read, then converted into the base (convertRows); the
				// pair is SELECTED so the conversion can tell a base row from a foreign one.
				select: expect.objectContaining({ currency: true, exponent: true }),
				where: {
					userId,
					date: {
						gte: new Date('2026-05-27T00:00:00.000Z'),
						lt: new Date('2026-06-26T00:00:00.000Z')
					}
				}
			})
		);
		expect(db.prisma.monthlyBudget.findMany.mock.calls[0][0].where.userId).toBe(userId);
		expect(db.prisma.transaction.findMany.mock.calls[0][0].where).not.toHaveProperty('source');
		expect(data.transactions[0].id).toBe('income-last-month');
		expect(data.transactions[0].amountCents).toBe(177_000);
		expect(data.transactions[0].category).toBe('Revenus exceptionnels');
		expect(data.transactions[0].nature).toBe('income');
	});
});

describe('écritures dashboard', () => {
	const userId = 'user-a';

	beforeEach(() => {
		vi.clearAllMocks();
		// resolveCategoryByName / upsertBudgetByFoldedName look for an existing folded match
		// before upserting; "none yet" is the default these specs assume.
		db.prisma.category.findFirst.mockResolvedValue(null);
		db.prisma.monthlyBudget.findFirst.mockResolvedValue(null);
		db.prisma.account.upsert.mockResolvedValue({ id: 'account-a', currency: 'EUR', exponent: 2 });
		db.prisma.account.findUnique.mockResolvedValue({
			id: 'account-a',
			netWorthAccountId: null,
			currency: 'EUR',
			exponent: 2
		});
		db.prisma.category.upsert.mockResolvedValue({ id: 'category-a', name: 'Alimentation' });
		db.prisma.category.findMany.mockResolvedValue([]);
		db.prisma.transaction.create.mockResolvedValue({ id: 'transaction-a' });
		db.prisma.monthlyBudget.findFirst.mockResolvedValue({
			id: 'budget-a',
			userId,
			categoryName: 'Alimentation',
			amountCents: 50_000
		});
		db.prisma.monthlyBudget.findMany.mockResolvedValue([
			{
				id: 'budget-a',
				categoryName: 'Alimentation',
				amountCents: 50_000,
				createdAt: new Date('2026-06-01T00:00:00.000Z'),
				updatedAt: new Date('2026-06-02T00:00:00.000Z')
			}
		]);
		db.prisma.monthlyBudget.upsert.mockResolvedValue({ id: 'budget-a' });
		db.prisma.monthlyBudget.updateMany.mockResolvedValue({ count: 1 });
		db.prisma.monthlyBudget.deleteMany.mockResolvedValue({ count: 1 });
	});

	it('crée une transaction manuelle avec le userId serveur', async () => {
		expect.assertions(3);

		await createManualTransaction(userId, {
			date: '2026-06-25',
			label: 'Courses',
			amount: '-42,10',
			category: 'Alimentation'
		});

		expect(db.prisma.account.upsert.mock.calls[0][0].where.userId_name_source.userId).toBe(userId);
		expect(db.prisma.category.upsert.mock.calls[0][0].where.userId_nameKey.userId).toBe(userId);
		expect(db.prisma.transaction.create.mock.calls[0][0].data).toMatchObject({
			userId,
			accountId: 'account-a',
			categoryId: 'category-a'
		});
	});

	it('rejette le nom sentinel "uncategorized" pour une transaction manuelle', async () => {
		expect.assertions(3);

		await expect(
			createManualTransaction(userId, {
				date: '2026-06-25',
				label: 'Courses',
				amount: '-42,10',
				category: 'uncategorized'
			})
		).rejects.toMatchObject({ status: 400, body: { message: 'Ce nom est réservé.' } });
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
		expect(db.prisma.transaction.create).not.toHaveBeenCalled();
	});

	/**
	 * `validateTransaction` now reports CODES, and the dashboard's `LEGACY_FR` shim maps them
	 * back to today's exact French sentences so this route's HTTP 400 body is byte identical
	 * to what it was before the refusal contract landed. This is the ONLY test that ever
	 * exercised that 400: dashboard.spec.ts's other three 400 assertions belong to
	 * saveBudget/updateBudget/deleteBudget and check the status only, with no message, and
	 * the "uncategorized" test above throws from the reserved-name guard, before
	 * validateTransaction is ever reached. So this is the measurement that backs the "no
	 * behaviour change" claim, not a re-run of an existing guard.
	 */
	it('rejette une transaction manuelle avec un libellé trop long, message legacy inchangé', async () => {
		expect.assertions(3);

		await expect(
			createManualTransaction(userId, {
				date: '2026-06-25',
				label: 'a'.repeat(500),
				amount: '-42,10',
				category: 'Alimentation'
			})
		).rejects.toMatchObject({ status: 400, body: { message: 'libellé trop long' } });
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
		expect(db.prisma.transaction.create).not.toHaveBeenCalled();
	});

	/**
	 * #758 on the manual path. A date input admits year 0050, `isValidIsoDate` accepts it, and
	 * MariaDB reads such a row back as 1950. Separates « refused before any write, naming the range »
	 * from « written » (the defect). The sentence is compared whole: it is what the user reads.
	 */
	it('rejette une date manuelle dont l’année sort de la plage stockable', async () => {
		expect.assertions(2);

		await expect(
			createManualTransaction(userId, {
				date: '0050-06-15',
				label: 'Courses',
				amount: '-42,10',
				category: 'Alimentation'
			})
		).rejects.toMatchObject({
			status: 400,
			body: { message: 'année hors plage (de 1000 à 9999)' }
		});
		expect(db.prisma.transaction.create).not.toHaveBeenCalled();
	});

	/** #1565: the real clock, so the date is one no clock brings within a year. */
	it('refuses a manual date more than a year ahead, by its reason, and writes nothing', async () => {
		await expect(
			createManualTransaction(userId, {
				date: '9999-12-31',
				label: 'Courses',
				amount: '-42,10',
				category: 'Alimentation'
			})
		).rejects.toMatchObject({
			status: 400,
			body: { message: m.dashboard_error_date_too_far_ahead({ years: 1 }) }
		});
		expect(db.prisma.transaction.create).not.toHaveBeenCalled();
	});

	/**
	 * Two violations, and the assertion is the ORDER, not merely the two sentences: label
	 * ('label-too-long') is pushed before category ('category-required') by
	 * `validateTransaction`'s source order, which is the opposite of alphabetical
	 * ('category-required' < 'label-too-long'). A shim that sorted or deduped the violations
	 * before joining would still print two French sentences here, and this is the assertion
	 * that would catch it: it fails on the ORDER of the join, not merely its content.
	 */
	it('rejette une transaction manuelle avec deux violations, jointes dans l’ordre source', async () => {
		expect.assertions(3);

		await expect(
			createManualTransaction(userId, {
				date: '2026-06-25',
				label: 'a'.repeat(500),
				amount: '-42,10',
				category: ''
			})
		).rejects.toMatchObject({
			status: 400,
			body: { message: 'libellé trop long, catégorie requise' }
		});
		expect(db.prisma.category.upsert).not.toHaveBeenCalled();
		expect(db.prisma.transaction.create).not.toHaveBeenCalled();
	});

	it('scopes every budget write to the calling user', async () => {
		expect.assertions(3);

		await saveBudget(userId, {
			category: 'Alimentation',
			limit: '500'
		});

		// One upsert per table, each keyed on the folded name and scoped to the caller's own
		// userId. No read-then-write: the database decides whether the row already exists, so
		// two concurrent saves cannot each insert their own.
		expect(db.prisma.category.upsert.mock.calls[0][0].where.userId_nameKey.userId).toBe(userId);
		expect(db.prisma.monthlyBudget.upsert.mock.calls[0][0].where).toEqual({
			userId_categoryNameKey: { userId, categoryNameKey: computeNameKey('Alimentation') }
		});
		expect(db.prisma.monthlyBudget.upsert.mock.calls[0][0].update).toEqual({
			currency: 'EUR',
			exponent: 2,
			amountCents: 50_000,
			carryFromMonth: null
		});
	});

	it('met a jour un budget existant du user courant', async () => {
		expect.assertions(1);

		await updateBudget(userId, 'budget-a', {
			category: 'Alimentation',
			limit: '250'
		});

		expect(db.prisma.monthlyBudget.updateMany).toHaveBeenCalledWith({
			where: { id: 'budget-a', userId },
			data: { currency: 'EUR', exponent: 2, amountCents: 25_000, carryFromMonth: null }
		});
	});

	it('supprime un budget seulement pour le user courant', async () => {
		expect.assertions(1);

		await deleteBudget(userId, 'budget-a');

		expect(db.prisma.monthlyBudget.deleteMany).toHaveBeenCalledWith({
			where: { id: 'budget-a', userId }
		});
	});

	it('liste les budgets du user courant', async () => {
		expect.assertions(2);

		const budgets = await readMonthlyBudgets(userId);

		expect(db.prisma.monthlyBudget.findMany).toHaveBeenCalledWith({
			where: { userId, currency: 'EUR', exponent: 2 },
			orderBy: { categoryName: 'asc' }
		});
		expect(budgets[0].categoryName).toBe('Alimentation');
	});

	it('propose les categories manuelles en priorite effective', async () => {
		expect.assertions(1);

		db.prisma.category.upsert.mockResolvedValue({ id: 'category-a', name: 'Alimentation' });
		db.prisma.category.findMany = vi.fn(async () => [{ name: 'Alimentation' }]);
		db.prisma.transaction.findMany.mockResolvedValue([
			{ manualCategory: 'Maison' },
			{ manualCategory: 'Alimentation' }
		]);

		await expect(readBudgetCategoryOptions(userId)).resolves.toEqual(['Alimentation', 'Maison']);
	});
});

/**
 * The /budgets under-report, reproduced end to end at the two functions that produce it.
 *
 * Measured in a real browser before the fix: /budgets showed 70,00 € for a budget the dashboard
 * showed 74,50 € for, in the same month, and 0,00 € for Transport against the dashboard's 27,00 €.
 * The cause is a spelling: `manualCategory` is free text, so a user who types "alimentation" on
 * one transaction and picks "Alimentation" on another produces two keys in a map every other
 * reader in the app folds into one, and /budgets looked one of them up raw.
 *
 * The fixture is deliberately mixed-case. A fixture spelling every row the way the budget is
 * spelled cannot see this defect at all, which is exactly how it survived.
 */
/**
 * A raw, UNFOLDED lookup into the spending map — the thing production code can no longer express,
 * reconstructed here on purpose.
 *
 * These two tests exist to pin the PRE-FIX figure: what /budgets printed when it looked the category
 * up by its own raw spelling. Stating that requires performing the mistake, so the cast is confined
 * to this one helper, named for what it is, rather than spread across the assertions where a reader
 * might take it for the supported access pattern.
 */
function rawLookup(spending: CategorySpending, rawName: string): number {
	return (spending as ReadonlyMap<string, number>).get(rawName) ?? 0;
}

describe('readCurrentMonthSpending + spentCentsFor — the /budgets under-report', () => {
	const userId = 'user-a';
	/** The instant the whole block is pinned to, stated so a diff cannot be blamed on the calendar. */
	const PINNED_NOW = '2026-08-15T12:00:00.000Z';

	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.setSystemTime(new Date(PINNED_NOW));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	function unsplit(manualCategory: string, amountCents: number) {
		return {
			date: new Date(PINNED_NOW),
			amountCents,
			currency: 'EUR',
			exponent: 2,
			manualCategory,
			category: { name: 'Divers' },
			splits: []
		};
	}

	it('merges two spellings of one category: 70,00 € raw becomes the true 74,50 €', async () => {
		expect.assertions(3);

		db.prisma.transaction.findMany.mockResolvedValue([
			unsplit('Alimentation', -7_000),
			unsplit('alimentation', -450)
		]);

		const spending = await readCurrentMonthSpending(userId);

		// The pre-fix figure, and the reason it was wrong: a raw lookup still finds only one of the
		// two spellings, so this is what /budgets printed. Reached through `rawLookup` because the
		// map's key type is now branded and `spending.get('Alimentation')` does not compile — which
		// is the point of the brand, and does not make this assertion less true.
		expect(rawLookup(spending, 'Alimentation')).toBe(0);
		expect(spentCentsFor(spending, 'Alimentation')).toBe(7_450);
		// Folding is symmetric: the budget's own spelling does not decide the answer.
		expect(spentCentsFor(spending, 'ALIMENTATION')).toBe(7_450);
	});

	it('finds a category spelled only in lower case: 0,00 € becomes 27,00 €', async () => {
		expect.assertions(2);

		db.prisma.transaction.findMany.mockResolvedValue([unsplit('transport', -2_700)]);

		const spending = await readCurrentMonthSpending(userId);

		expect(rawLookup(spending, 'Transport')).toBe(0);
		expect(spentCentsFor(spending, 'Transport')).toBe(2_700);
	});

	it('folds accents too, the other half of what normalizeForMatch decides', async () => {
		expect.assertions(1);

		db.prisma.transaction.findMany.mockResolvedValue([unsplit('Épargne', -1_000)]);

		const spending = await readCurrentMonthSpending(userId);

		expect(spentCentsFor(spending, 'epargne')).toBe(1_000);
	});

	it('folds the parts of a répartition, not only the parent', async () => {
		expect.assertions(1);

		db.prisma.transaction.findMany.mockResolvedValue([
			{
				date: new Date(PINNED_NOW),
				amountCents: -8_000,
				currency: 'EUR',
				exponent: 2,
				manualCategory: null,
				category: { name: 'Courses' },
				splits: [
					{ amountCents: -6_000, position: 0, category: { name: 'Alimentation' } },
					{ amountCents: -2_000, position: 1, category: { name: 'alimentation' } }
				]
			}
		]);

		const spending = await readCurrentMonthSpending(userId);

		expect(spentCentsFor(spending, 'Alimentation')).toBe(8_000);
	});

	it('reads the pinned UTC month, so the range is not the test machine', async () => {
		expect.assertions(1);

		db.prisma.transaction.findMany.mockResolvedValue([]);
		await readCurrentMonthSpending(userId);

		expect(db.prisma.transaction.findMany.mock.calls[0][0].where.AND[0].date).toEqual({
			gte: new Date('2026-08-01T00:00:00.000Z'),
			lt: new Date('2026-09-01T00:00:00.000Z')
		});
	});
});

/**
 * The /budgets header naming the wrong month, reproduced at the function that names it.
 *
 * Measured before the fix, on a UTC+2 host at 2026-08-31 23:30 UTC: /budgets printed
 * « septembre 2026 » above August's figures, and `loadDashboardInsights` read September, so the
 * budget alerts silently vanished while the dashboard beside them still said August.
 *
 * THE CLOCK AND THE TIMEZONE ARE BOTH STATED, in the test and in its assertions. A harness that
 * embeds a clock must expose the value it used, or a diff is ambiguous between "the code changed"
 * and "the day changed" — and the timezone has to be MOVED for any of this to mean anything: on a
 * UTC host the local and UTC implementations agree at every instant, so every assertion below
 * passes on the broken code. Node re-reads `process.env.TZ` on assignment (tzset), so the swap
 * takes effect in-process.
 */
describe('getCurrentMonth — the /budgets header month', () => {
	const originalTz = process.env.TZ;

	afterEach(() => {
		vi.useRealTimers();
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	function pin(tz: string, instantIso: string) {
		process.env.TZ = tz;
		vi.useFakeTimers();
		vi.setSystemTime(new Date(instantIso));
	}

	it('names August at 2026-08-31 23:30 UTC on a UTC+2 host, where the header printed septembre', () => {
		expect.assertions(3);
		pin('Europe/Paris', '2026-08-31T23:30:00.000Z');

		// The host clock really has rolled into September locally — without this the assertion
		// below is vacuous, which is the failure mode this whole block exists to avoid.
		expect(new Date().getMonth() + 1).toBe(9);
		expect(getCurrentMonth()).toBe('2026-08');
		// The reason, not just the value: it agrees with the UTC clock every figure it labels is
		// read against (readDashboardData's Date.UTC range, readCurrentMonthSpending's bounds,
		// the forecast's todayIso).
		expect(getCurrentMonth()).toBe(new Date().toISOString().slice(0, 7));
	});

	it('still names August fourteen hours early, at UTC+14', () => {
		expect.assertions(2);
		pin('Pacific/Kiritimati', '2026-08-31T10:30:00.000Z');

		expect(new Date().getMonth() + 1).toBe(9);
		expect(getCurrentMonth()).toBe('2026-08');
	});

	it('does not lag on a negative-offset host at the other edge of the month', () => {
		expect.assertions(2);
		pin('America/Los_Angeles', '2026-09-01T00:30:00.000Z');

		// Locally it is still August 31st; UTC has already turned.
		expect(new Date().getMonth() + 1).toBe(8);
		expect(getCurrentMonth()).toBe('2026-09');
	});
});

/**
 * L4b-2 rev 3b (#250, owner rule « every deletion a member triggers is traced »): an edit that
 * moves a budget onto a category another budget already holds folds the edited row into that one
 * and deletes it, so it writes `sensitive_delete` merge_budget, scope budget, no count, only when
 * the delete removed the row. Wire names as literals.
 */
describe('updateBudget merging into another budget writes sensitive_delete', () => {
	const userId = 'user-a';
	const deletes = () =>
		logged.filter((line) => (line as { event: string }).event === 'sensitive_delete');

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
		db.prisma.category.findFirst.mockResolvedValue(null);
		db.prisma.category.upsert.mockResolvedValue({ id: 'category-m', name: 'Maison' });
		db.prisma.category.findMany.mockResolvedValue([]);
		db.prisma.monthlyBudget.findFirst.mockResolvedValue({
			id: 'budget-a',
			userId,
			categoryName: 'Alimentation',
			amountCents: 50_000
		});
		// Another budget already holds « Maison »: the upsert answers its id, not the edited one's.
		db.prisma.monthlyBudget.upsert.mockResolvedValue({ id: 'budget-b' });
	});

	it('the edited budget deleted: one line, merge_budget, scope budget', async () => {
		db.prisma.monthlyBudget.deleteMany.mockResolvedValue({ count: 1 });
		await updateBudget(userId, 'budget-a', { category: 'Maison', limit: '300' });
		expect(deletes()).toEqual([
			{
				event: 'sensitive_delete',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym(userId),
					'budgetpilot.data.operation': 'merge_budget',
					'budgetpilot.data.scope': 'budget'
				}
			}
		]);
	});

	// A concurrent delete got there first: nothing was destroyed here. Green today.
	it('a delete that removed nothing writes none', async () => {
		db.prisma.monthlyBudget.deleteMany.mockResolvedValue({ count: 0 });
		await updateBudget(userId, 'budget-a', { category: 'Maison', limit: '300' });
		expect(deletes()).toEqual([]);
	});

	// No merge at all: the upsert answers the edited row itself. Green today.
	it('a budget moved onto a free category deletes nothing and writes none', async () => {
		db.prisma.monthlyBudget.upsert.mockResolvedValue({ id: 'budget-a' });
		await updateBudget(userId, 'budget-a', { category: 'Maison', limit: '300' });
		expect(deletes()).toEqual([]);
	});
});

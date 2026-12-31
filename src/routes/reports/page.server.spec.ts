import { requestEvent } from '$lib/testing/requestEvent';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

const db = vi.hoisted(() => ({
	prisma: {
		// #1451: the base currency is read per member; none stored reads as EUR.
		user: { findUnique: vi.fn(async () => null) },
		transaction: {
			groupBy: vi.fn(async () => []),
			findMany: vi.fn(async ({ where }) => {
				// The #1453 foreign count reads `{ AND: [..., NOT base] }`: every fixture row is EUR.
				if (!where.date) return [];
				const start = where.date.gte.toISOString();
				return start === '2026-06-01T00:00:00.000Z'
					? [
							{
								id: 'income',
								date: new Date('2026-06-01T00:00:00.000Z'),
								label: 'Salaire',
								amountCents: 200_000,
								type: 'income',
								currency: 'EUR',
								exponent: 2,
								source: 'manual',
								manualCategory: null,
								category: { name: 'Revenus' },
								splits: [],
								transferPairId: null
							},
							{
								id: 'expense',
								date: new Date('2026-06-02T00:00:00.000Z'),
								label: 'Courses',
								amountCents: -50_000,
								type: 'expense',
								currency: 'EUR',
								exponent: 2,
								source: 'unknown_source',
								manualCategory: 'Maison',
								category: { name: 'Alimentation' },
								splits: [],
								transferPairId: null
							}
						]
					: [
							{
								id: 'previous-income',
								date: new Date('2026-05-01T00:00:00.000Z'),
								label: 'Salaire',
								amountCents: 180_000,
								type: 'income',
								currency: 'EUR',
								exponent: 2,
								source: 'csv',
								manualCategory: null,
								category: { name: 'Revenus' },
								splits: [],
								transferPairId: null
							},
							{
								id: 'previous-expense',
								date: new Date('2026-05-02T00:00:00.000Z'),
								label: 'Courses',
								amountCents: -40_000,
								type: 'expense',
								currency: 'EUR',
								exponent: 2,
								source: 'csv',
								manualCategory: 'Maison',
								category: { name: 'Alimentation' },
								splits: [],
								transferPairId: null
							}
						];
			})
		},
		netWorthAccount: {
			// The forecast anchors in another currency (#1453): none in this fixture.
			findMany: vi.fn(async () => [])
		},
		// The forecast view's declarations in another currency (#1584): none in this fixture.
		scheduledTransaction: {
			groupBy: vi.fn(async () => [])
		},
		monthlyBudget: {
			groupBy: vi.fn(async () => []),
			findMany: vi.fn(async () => [
				{
					id: 'budget-food',
					categoryName: 'Maison',
					amountCents: 40_000,
					createdAt: new Date('2026-06-01T00:00:00.000Z'),
					updatedAt: new Date('2026-06-02T00:00:00.000Z')
				}
			])
		},
		categoryNatureMapping: {
			findMany: vi.fn(async () => [
				{
					id: 'mapping-1',
					categoryName: 'Maison',
					nature: 'transfer',
					createdAt: new Date('2026-06-01T00:00:00.000Z'),
					updatedAt: new Date('2026-06-01T00:00:00.000Z')
				}
			])
		},
		category: {
			findMany: vi.fn(async () => [{ name: 'Maison', defaultKey: null }])
		}
	}
}));

const forecast = vi.hoisted(() => ({
	FORECAST_LOOKBACK_MONTHS: 12,
	loadCashFlowForecast: vi.fn(async () => ({
		flows: [],
		ledger: { days: [], todayIndex: 0 },
		hasBalanceAnchor: false
	})),
	toDisplayCashFlowForecast: vi.fn(() => ({
		hasBalanceAnchor: false,
		days: [],
		todayIndex: 0,
		flows: []
	}))
}));

vi.mock('$lib/server/db', async () => {
	const { withStoredRelations } = await import('$lib/testing/storedRelations');
	return { prisma: withStoredRelations(db.prisma) };
});
vi.mock('$lib/server/forecast', () => forecast);

const { load } = await import('./+page.server');
const testUser = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };

describe('/reports load', () => {
	it('affiche le libellé rapport de période et le bloc à retenir', () => {
		expect.assertions(3);

		const page = readFileSync(resolve(root, 'src/routes/reports/+page.svelte'), 'utf8');

		expect(page).toContain('{m.reports_heading()}');
		expect(page).toContain('{m.reports_takeaways_heading()}');
		expect(page).toContain('m.reports_forecast_chart_title()');
	});

	it('projects as far as this browser chose, and three months for any other value (#1739)', async () => {
		for (const [kept, days] of [
			['180', 180],
			['3650', 90]
		] as const) {
			forecast.loadCashFlowForecast.mockClear();
			await load(
				requestEvent({
					cookies: { get: (name: string) => (name === 'bp-forecast' ? kept : undefined) },
					locals: { user: testUser },
					url: new URL('/reports?view=forecast', 'http://localhost')
				}) as Parameters<typeof load>[0]
			);
			expect(forecast.loadCashFlowForecast).toHaveBeenCalledWith(
				testUser.id,
				days,
				expect.anything()
			);
		}
	});

	it('affiche un résumé de période personnalisée sans filtre source', async () => {
		expect.assertions(20);
		forecast.loadCashFlowForecast.mockClear();
		db.prisma.transaction.findMany.mockClear();
		db.prisma.transaction.groupBy.mockClear();

		const data = (await load(
			requestEvent({
				locals: { user: testUser },
				url: new URL('/reports?period=custom&from=2026-06-01&to=2026-06-30', 'http://localhost')
			}) as Parameters<typeof load>[0]
		)) as Awaited<ReturnType<typeof load>> & {
			forecastDays: number;
			report: {
				incomeCents: number;
				expenseCents: number;
				balanceCents: number;
				transactionCount: number;
				expenseAveragePerDayCents: number;
				savingsRate: number | null;
				topCategories: Array<{ category: string; percentageOfExpenses: number }>;
				natureAnalysis: { transferCents: number; spendingCents: number };
				takeaways: unknown[];
				previousMonth?: { expenseDeltaCents: number };
			};
		};

		// The period alone (#1907): the months and the forecast are read by their own views.
		expect(db.prisma.transaction.findMany).toHaveBeenCalledTimes(1);
		expect(db.prisma.transaction.groupBy).not.toHaveBeenCalled();
		expect(db.prisma.transaction.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					userId: testUser.id,
					date: {
						gte: new Date('2026-06-01T00:00:00.000Z'),
						lt: new Date('2026-07-01T00:00:00.000Z')
					}
				}
			})
		);
		expect(db.prisma.transaction.findMany.mock.calls[0][0].where.source).toBeUndefined();
		expect(db.prisma.monthlyBudget.findMany).toHaveBeenCalledWith({
			where: { userId: testUser.id, currency: 'EUR', exponent: 2 },
			orderBy: { categoryName: 'asc' }
		});
		expect(db.prisma.categoryNatureMapping.findMany).toHaveBeenCalledWith({
			where: { userId: testUser.id },
			orderBy: { categoryName: 'asc' }
		});
		expect(forecast.loadCashFlowForecast).not.toHaveBeenCalled();
		expect(data.forecastDays).toBe(90);
		expect(data.report.incomeCents).toBe(200_000);
		expect(data.report.expenseCents).toBe(50_000);
		expect(data.report.balanceCents).toBe(150_000);
		expect(data.report.transactionCount).toBe(2);
		expect(data.report.expenseAveragePerDayCents).toBe(1_667);
		expect(data.report.savingsRate).toBe(0.75);
		expect(data.report.topCategories[0].category).toBe('Maison');
		expect(data.report.topCategories[0].percentageOfExpenses).toBe(1);
		expect(data.report.natureAnalysis.transferCents).toBe(50_000);
		expect(data.report.natureAnalysis.spendingCents).toBe(0);
		expect(data.report.takeaways.length).toBeGreaterThanOrEqual(2);
		expect(data.report.previousMonth).toBeUndefined();
	});

	it('all-time interroge depuis le premier jour stockable et moyenne sur les jours réellement couverts', async () => {
		expect.assertions(4);

		db.prisma.transaction.findMany.mockClear();

		const data = (await load(
			requestEvent({
				locals: { user: testUser },
				url: new URL('/reports?period=all-time', 'http://localhost')
			}) as Parameters<typeof load>[0]
		)) as Awaited<ReturnType<typeof load>> & {
			report: { expenseAveragePerDayCents: number; previousMonth?: unknown };
		};

		// No comparison period for all-time → one period query (the first call), floored at the first
		// storable day (#758): the epoch floor dropped every row from 1000 to 1969 out of the totals.
		expect(db.prisma.transaction.findMany).toHaveBeenCalledTimes(1);
		const starts = db.prisma.transaction.findMany.mock.calls
			.filter(([args]) => args.where.date)
			.map(([args]) => args.where.date.gte);
		expect(starts).toContainEqual(new Date('1000-01-01T00:00:00.000Z'));
		// dayCount falls back to the covered span (May 1 → May 2 = 2 days), not the floor's centuries.
		expect(data.report.expenseAveragePerDayCents).toBe(20_000);
		expect(data.report.previousMonth).toBeUndefined();
	});
});

// The view is read against a closed list at the server; anything else is the period view.
describe('/reports view parameter', () => {
	it.each([
		['monthly', 'monthly'],
		['forecast', 'forecast'],
		['period', 'period'],
		['<script>', 'period'],
		[null, 'period']
	])('?view=%s reads as %s', async (raw, expected) => {
		const url = new URL('/reports?period=this-month', 'http://localhost');
		if (raw !== null) url.searchParams.set('view', raw);
		const data = (await load(
			requestEvent({
				locals: { user: testUser },
				url
			}) as Parameters<typeof load>[0]
		)) as {
			view: string;
		};
		expect(data.view).toBe(expected);
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';

const db = vi.hoisted(() => ({
	prisma: {
		user: { findUnique: vi.fn(async () => null) },
		scheduledTransaction: {
			count: vi.fn(async () => 0),
			create: vi.fn(async () => ({})),
			deleteMany: vi.fn(async () => ({ count: 1 }))
		}
	}
}));

vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

const { createScheduledTransaction, deleteScheduledTransaction } = await import('./service');

const valid = {
	label: 'Rent',
	amount: '950,00',
	direction: 'expense',
	cadence: 'monthly',
	firstDate: '2026-12-08'
};

beforeEach(() => vi.clearAllMocks());

describe('createScheduledTransaction', () => {
	it('writes the magnitude in the member’s base, scoped to the member', async () => {
		await createScheduledTransaction('user-1', valid);
		expect(db.prisma.scheduledTransaction.create).toHaveBeenCalledWith({
			data: {
				userId: 'user-1',
				label: 'Rent',
				direction: 'expense',
				amountCents: 95_000,
				currency: 'EUR',
				exponent: 2,
				cadence: 'monthly',
				firstDate: new Date('2026-12-08T00:00:00.000Z')
			}
		});
	});

	it.each([
		['an empty label', { label: '  ' }, m.scheduled_error_label()],
		['a label past 120 characters', { label: 'a'.repeat(121) }, m.scheduled_error_label()],
		['a label with markup', { label: '<b>Rent</b>' }, m.scheduled_error_label()],
		['a zero amount', { amount: '0' }, m.scheduled_error_amount()],
		['a negative amount', { amount: '-950' }, m.scheduled_error_amount()],
		['an unknown cadence', { cadence: 'daily' }, m.scheduled_error_choice()],
		['an unknown direction', { direction: 'transfer' }, m.scheduled_error_choice()],
		['an impossible date', { firstDate: '2026-02-30' }, m.scheduled_error_date()]
	])('refuses %s, by its reason, and writes nothing', async (_, override, message) => {
		await expect(
			createScheduledTransaction('user-1', { ...valid, ...override })
		).rejects.toMatchObject({ status: 400, body: { message } });
		expect(db.prisma.scheduledTransaction.create).not.toHaveBeenCalled();
	});
});

describe('deleteScheduledTransaction', () => {
	it('names the member in the same where clause as the id', async () => {
		await deleteScheduledTransaction('user-1', 'sched-0001');
		expect(db.prisma.scheduledTransaction.deleteMany).toHaveBeenCalledWith({
			where: { id: 'sched-0001', userId: 'user-1' }
		});
	});

	it('refuses an id that matched nothing as not found', async () => {
		db.prisma.scheduledTransaction.deleteMany.mockResolvedValueOnce({ count: 0 });
		await expect(deleteScheduledTransaction('user-1', 'sched-0001')).rejects.toMatchObject({
			status: 404,
			body: { message: m.scheduled_error_not_found() }
		});
	});
});

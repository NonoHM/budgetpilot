import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
	readNetWorthAccounts: vi.fn(),
	getManualAccountNetWorthLink: vi.fn(async () => null),
	setManualAccountNetWorthLink: vi.fn(),
	updateNetWorthAccount: vi.fn()
}));
const logReferenceRefused = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/net-worth/service', () => service);
vi.mock('$lib/server/logging/authz', () => ({ logReferenceRefused }));
vi.mock('$lib/server/money/totalsCurrency', () => ({
	totalsCurrency: async () => ({ currency: 'EUR', exponent: 2 })
}));

const { load } = await import('./+page.server');

const terms = { paymentCents: 110_920, ratePpm: 30_000, firstDueDate: '2026-01-05' };
const loan = {
	id: 'loan-1',
	name: 'Home loan',
	type: 'debt',
	balanceCents: 19_939_080,
	currency: 'EUR',
	exponent: 2,
	debt: { balanceCents: 20_000_000, since: '2026-11-12', terms },
	plan: null
};
const tracked = {
	plan: { paymentCents: 11_800, ratePpm: 180_000 },
	start: { owedCents: 120_000, day: '2026-01-10' },
	latest: { owedCents: 110_000, day: '2026-02-28' }
};
const open = (accountId: string) =>
	load({ locals: { user: { id: 'user-a' } }, params: { accountId } } as never) as Promise<
		Record<string, unknown>
	>;

describe('/net-worth/[accountId] load', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		service.readNetWorthAccounts.mockResolvedValue([
			loan,
			{ ...loan, id: 'debt-1', debt: { ...loan.debt, terms: null } },
			{ ...loan, id: 'checking-1', type: 'checking', debt: null, plan: tracked },
			{ ...loan, id: 'savings-1', type: 'savings', debt: null }
		]);
	});

	it('gives the terms and the balance they start from', async () => {
		expect(await open('loan-1')).toMatchObject({
			loan: { terms, from: { balanceCents: 20_000_000, day: '2026-11-12' } },
			plan: null,
			account: { balanceCents: 19_939_080 },
			connected: false
		});
		expect(service.readNetWorthAccounts.mock.calls[0][0]).toBe('user-a');
	});

	it('gives the plan of an overdraft, which has no terms', async () => {
		expect(await open('checking-1')).toMatchObject({ loan: null, plan: tracked });
	});

	it('answers 404 to an account that is not the member’s, and logs it', async () => {
		await expect(open('someone-elses')).rejects.toMatchObject({ status: 404 });
		expect(logReferenceRefused).toHaveBeenCalledWith('user-a', 'net_worth_account');
	});

	it.each(['debt-1', 'savings-1'])('sends %s, with no schedule, back to the list', async (id) => {
		await expect(open(id)).rejects.toMatchObject({ status: 303, location: '/net-worth' });
	});
});

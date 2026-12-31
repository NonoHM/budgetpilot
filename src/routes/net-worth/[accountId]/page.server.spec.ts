import { error } from '@sveltejs/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
	readNetWorthAccounts: vi.fn(),
	getManualAccountNetWorthLink: vi.fn(async () => null),
	setManualAccountNetWorthLink: vi.fn(),
	updateNetWorthAccount: vi.fn()
}));
const positions = vi.hoisted(() => ({ readPositions: vi.fn(), changePositions: vi.fn() }));
const logReferenceRefused = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/net-worth/service', () => service);
vi.mock('$lib/server/net-worth/positions', () => positions);
vi.mock('$lib/server/logging/authz', () => ({ logReferenceRefused }));
vi.mock('$lib/server/money/totalsCurrency', () => ({
	totalsCurrency: async () => ({ currency: 'EUR', exponent: 2 })
}));

const { load, actions } = await import('./+page.server');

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
const held = { ...loan, type: 'investment', debt: null, synced: false, hasPositions: true };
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
			{ ...loan, id: 'savings-1', type: 'savings', debt: null },
			{ ...held, id: 'held-1' },
			{ ...held, id: 'followed-1', synced: true },
			{ ...held, id: 'synced-1', synced: true, hasPositions: false }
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

	it.each(['held-1', 'followed-1'])('gives what %s holds', async (id) => {
		const holdings = { positions: [], seen: 'state' };
		positions.readPositions.mockResolvedValue(holdings);
		expect(await open(id)).toMatchObject({ loan: null, plan: null, holdings });
		expect(positions.readPositions).toHaveBeenCalledWith('user-a', id);
	});

	it('answers 404 to an account that is not the member’s, and logs it', async () => {
		await expect(open('someone-elses')).rejects.toMatchObject({ status: 404 });
		expect(logReferenceRefused).toHaveBeenCalledWith('user-a', 'net_worth_account');
	});

	it.each(['debt-1', 'savings-1', 'synced-1'])(
		'sends %s, with no schedule, back to the list',
		async (id) => {
			await expect(open(id)).rejects.toMatchObject({ status: 303, location: '/net-worth' });
		}
	);
});

describe('/net-worth/[accountId], a change of positions', () => {
	const post = (action: keyof typeof actions, fields: Record<string, string>) => {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		return actions[action]!({
			locals: { user: { id: 'user-a' } },
			params: { accountId: 'held-1' },
			request: new Request('http://localhost', { method: 'POST', body })
		} as never);
	};
	const window = { cash: '63,40', seen: 'state', worth: '906340' };

	it.each([
		[
			'savePosition',
			{ name: 'ETF', quantity: '5', price: '24,10' },
			{
				kind: 'save',
				id: null,
				name: 'ETF',
				quantity: '5',
				price: '24,10',
				currency: null,
				reprice: false,
				paid: null,
				found: null
			}
		],
		[
			'savePosition',
			{ name: 'Apple', quantity: '5', price: '200', currency: 'USD', reprice: '1' },
			{
				kind: 'save',
				id: null,
				name: 'Apple',
				quantity: '5',
				price: '200',
				currency: 'USD',
				reprice: true,
				paid: null,
				found: null
			}
		],
		[
			'updatePrices',
			{ 'price:pos-1': '31,84', 'price:pos-2': '62,15' },
			{
				kind: 'prices',
				prices: [
					{ id: 'pos-1', price: '31,84' },
					{ id: 'pos-2', price: '62,15' }
				]
			}
		],
		['removePosition', { id: 'pos-1' }, { kind: 'remove', id: 'pos-1' }]
	] as const)(
		'%s reads its window, and the account from the address',
		async (action, sent, change) => {
			vi.clearAllMocks();
			await post(action, { ...sent, ...window, accountId: 'someone-elses', userId: 'user-b' });
			expect(positions.changePositions).toHaveBeenCalledWith(
				'user-a',
				'held-1',
				{ change, ...window },
				expect.any(String)
			);
		}
	);

	it('reads the code a price was found by, or that it has none any more', async () => {
		vi.stubEnv('BP_SECURITY_PRICES', 'yahoo');
		const sent = { name: 'ETF', quantity: '5', price: '24,10', ...window };
		const found = async (fields: Record<string, string>) => {
			positions.changePositions.mockClear();
			const answer = await post('savePosition', { ...sent, ...fields });
			return positions.changePositions.mock.calls[0]?.[2].change.found ?? answer;
		};
		const cw8 = { code: 'CW8.PA', day: '2026-12-31' };
		expect(await found({ ...cw8, source: 'yahoo' })).toEqual({ ...cw8, source: 'yahoo' });
		expect(await found({ code: '' })).toBe('none');
		// Found before the administrator changed the source: its code means nothing to the new one.
		expect(await found({ ...cw8, source: 'eodhd' })).toMatchObject({ status: 409 });
		vi.stubEnv('BP_SECURITY_PRICES', 'off');
		expect(await found({ ...cw8, source: 'yahoo' })).toMatchObject({ status: 409 });
		vi.unstubAllEnvs();
	});

	it('gives the reason of a refusal', async () => {
		positions.changePositions.mockImplementationOnce(() => error(409, 'Out of date'));
		expect(await post('removePosition', { id: 'pos-1', ...window })).toMatchObject({
			status: 409,
			data: { error: 'Out of date' }
		});
	});
});

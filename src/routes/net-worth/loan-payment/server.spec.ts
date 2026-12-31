import { beforeEach, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const detectLoanPayment = vi.hoisted(() => vi.fn());
const readNetWorthAccounts = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/net-worth/detectLoan', () => ({ detectLoanPayment }));
vi.mock('$lib/server/net-worth/service', () => ({ readNetWorthAccounts }));

const { GET } = await import('./+server');
const user = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };
const event = (member: typeof user | null) =>
	requestEvent({
		url: new URL('http://localhost/net-worth/loan-payment?userId=user-b'),
		locals: { user: member }
	}) as never;

beforeEach(() => vi.clearAllMocks());

it('looks for a payment no debt of the signed-in member follows yet', async () => {
	const terms = { paymentCents: 110_920, ratePpm: 30_000, firstDueDate: '2026-01-05' };
	readNetWorthAccounts.mockResolvedValue([
		{ debt: { balanceCents: 1, since: '2026-01-01', terms } },
		{ debt: { balanceCents: 1, since: '2026-01-01', terms: null } },
		{ debt: null }
	]);
	const found = { label: 'PRET IMMO', amountCents: 72_000 };
	detectLoanPayment.mockResolvedValue(found);
	expect(await (await GET(event(user))).json()).toEqual(found);
	expect(readNetWorthAccounts.mock.calls.map(([userId]) => userId)).toEqual(['user-a']);
	expect(detectLoanPayment.mock.calls).toEqual([['user-a', new Set([110_920])]]);
});

it('answers null when nothing looks like a loan', async () => {
	readNetWorthAccounts.mockResolvedValue([]);
	detectLoanPayment.mockResolvedValue(null);
	expect(await (await GET(event(user))).json()).toBeNull();
});

it('reads nothing for a visitor', async () => {
	await expect((async () => GET(event(null)))()).rejects.toMatchObject({
		status: expect.any(Number)
	});
	expect(readNetWorthAccounts).not.toHaveBeenCalled();
	expect(detectLoanPayment).not.toHaveBeenCalled();
});

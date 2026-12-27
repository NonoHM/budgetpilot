import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatShortDate } from '$lib/domain/dateFormat';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';

/**
 * The statement route's boundary: whose account, which posted fields, and which sentence each
 * refusal gets. What the service decides is `reconciliation.db-smoke.ts`'s, on a real engine.
 */
const service = vi.hoisted(() => ({
	readReconciliation: vi.fn(),
	stateBalance: vi.fn(),
	adjustGap: vi.fn(),
	startOver: vi.fn()
}));
vi.mock('$lib/server/db', () => ({ prisma: {} }));
vi.mock('$lib/server/accounts/reconciliation', () => service);

const { load, actions } = await import('./+page.server');

const ACCOUNT = {
	id: 'acc-1',
	displayName: 'Joint',
	currency: 'EUR',
	exponent: 2,
	openingCents: 15_000,
	last: { date: '2026-01-31', balanceCents: 80_000, differenceCents: 0 },
	synced: null
};
const user = { id: 'user-1', email: 'a@example.test', role: 'USER' };

function event(fields: Record<string, string> = {}, accountId = 'acc-1', query = '') {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return {
		locals: { user },
		params: { accountId },
		url: new URL(`http://localhost/settings/accounts/${accountId}${query}`),
		request: new Request('http://localhost/', { method: 'POST', body })
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any;
}

beforeEach(() => {
	vi.resetAllMocks();
	service.readReconciliation.mockResolvedValue(ACCOUNT);
});

describe('load', () => {
	it('reads the account of the signed-in member', async () => {
		expect(await load(event())).toMatchObject({ account: ACCOUNT });
		expect(service.readReconciliation).toHaveBeenCalledWith({
			userId: 'user-1',
			accountId: 'acc-1'
		});
	});

	// Closed list: the address is the member's, so any other value is the default parent (#1672).
	it.each([
		['', false],
		['?from=net-worth', true],
		['?from=https://example.test', false],
		['?from=/net-worth', false]
	])('reads the parent screen from « %s »', async (query, fromNetWorth) => {
		expect(await load(event({}, 'acc-1', query))).toMatchObject({ fromNetWorth });
	});

	it('answers 404 for an account that is not theirs', async () => {
		service.readReconciliation.mockResolvedValue(null);
		await expect(load(event())).rejects.toMatchObject({ status: 404 });
	});
});

describe('compare', () => {
	it('takes the member from the session and the account from the address, never from the form', async () => {
		service.stateBalance.mockResolvedValue({ status: 'matched' });

		const result = await actions.compare(
			event({ date: '2026-02-28', balance: '640,00', userId: 'user-2', accountId: 'acc-2' })
		);

		expect(result).toEqual({
			success: m.statement_matched()
		});
		expect(service.stateBalance).toHaveBeenCalledWith({
			userId: 'user-1',
			accountId: 'acc-1',
			date: '2026-02-28',
			balance: '640,00'
		});
	});

	it('never calls a starting balance a match', async () => {
		service.stateBalance.mockResolvedValue({ status: 'started' });
		expect(await actions.compare(event())).toMatchObject({ success: m.statement_started() });
	});

	it('hands a difference to the screen', async () => {
		const gap = { status: 'gap', differenceCents: 5 };
		service.stateBalance.mockResolvedValue(gap);
		expect(await actions.compare(event())).toMatchObject({ gap });
	});

	it.each([
		['date', () => m.statement_error_date()],
		['date-future', () => m.statement_error_date_future()],
		[
			'date-before-last',
			() => m.statement_error_date_before_last({ date: formatShortDate('2026-01-31', getLocale()) })
		],
		[
			'balance',
			() => m.statement_error_balance({ example: getLocale() === 'fr' ? '1234,56' : '1234.56' })
		],
		['other-currency', () => m.statement_error_other_currency()],
		['conflict', () => m.statement_error_conflict()]
	])('says why it refused: %s', async (reason, sentence) => {
		service.stateBalance.mockResolvedValue({ status: 'refused', reason });
		const result = await actions.compare(event({ date: 'x', balance: 'y' }));
		expect(result).toMatchObject({
			status: 400,
			data: { refused: reason, error: sentence(), values: { date: 'x', balance: 'y' } }
		});
	});

	it('answers 404 when the account is not theirs', async () => {
		service.stateBalance.mockResolvedValue({ status: 'refused', reason: 'not-found' });
		await expect(actions.compare(event())).rejects.toMatchObject({ status: 404 });
	});
});

describe('adjust', () => {
	const FIELDS = { date: '2026-02-28', balance: '640,00', difference: '-1000' };

	it('posts the difference that was shown and a label, for the member of the session', async () => {
		service.adjustGap.mockResolvedValue({ status: 'adjusted', transactionId: 'tx-9' });

		const result = await actions.adjust(
			event({ ...FIELDS, userId: 'user-2', accountId: 'acc-2', label: 'FORGED' })
		);

		expect(result).toEqual({ success: m.statement_adjusted(), adjustmentId: 'tx-9' });
		expect(service.adjustGap).toHaveBeenCalledWith({
			userId: 'user-1',
			accountId: 'acc-1',
			date: '2026-02-28',
			balance: '640,00',
			differenceCents: -1_000,
			label: m.statement_adjustment_label(),
			removeId: null
		});
	});

	it('hands over the adjustment to remove, and says it is gone', async () => {
		service.adjustGap.mockResolvedValue({ status: 'removed' });
		expect(await actions.adjust(event({ ...FIELDS, remove: 'tx-9' }))).toEqual({
			success: m.statement_adjustment_removed()
		});
		expect(service.adjustGap).toHaveBeenCalledWith(expect.objectContaining({ removeId: 'tx-9' }));
	});

	it('answers a second click as a match', async () => {
		service.adjustGap.mockResolvedValue({ status: 'matched' });
		expect(await actions.adjust(event(FIELDS))).toEqual({ success: m.statement_matched() });
	});

	it.each(['', '12.5', '1e3', 'abc', '0x10', '99999999999999999999'])(
		'compares nothing it cannot read as minor units: %j',
		async (difference) => {
			service.adjustGap.mockResolvedValue({ status: 'refused', reason: 'conflict' });
			await actions.adjust(event({ ...FIELDS, difference }));
			expect(service.adjustGap).toHaveBeenCalledWith(
				expect.objectContaining({ differenceCents: null })
			);
		}
	);

	it.each([
		['conflict', () => m.statement_error_conflict()],
		['not-adjustable', () => m.statement_error_not_adjustable()]
	])('says why it refused: %s', async (reason, sentence) => {
		service.adjustGap.mockResolvedValue({ status: 'refused', reason });
		expect(await actions.adjust(event(FIELDS))).toMatchObject({
			status: 400,
			data: { error: sentence(), values: { date: '2026-02-28', balance: '640,00' } }
		});
	});

	it('answers 404 when the account is not theirs', async () => {
		service.adjustGap.mockResolvedValue({ status: 'refused', reason: 'not-found' });
		await expect(actions.adjust(event(FIELDS))).rejects.toMatchObject({ status: 404 });
	});
});

describe('clear', () => {
	it('clears the account of the address', async () => {
		service.startOver.mockResolvedValue(true);
		expect(await actions.clear(event())).toEqual({ success: m.statement_cleared() });
		expect(service.startOver).toHaveBeenCalledWith({ userId: 'user-1', accountId: 'acc-1' });
	});

	it('answers 404 when the account is not theirs', async () => {
		service.startOver.mockResolvedValue(false);
		await expect(actions.clear(event())).rejects.toMatchObject({ status: 404 });
	});
});

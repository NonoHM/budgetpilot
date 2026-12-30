import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { transferPairActions } from './transferPairActions';
import { confirmTransferPairs } from './transferPairs';

vi.mock('./transferPairs', () => ({ confirmTransferPairs: vi.fn(), undoTransferPairs: vi.fn() }));

const PAIRS = [
	['aaaaaaaa1', 'bbbbbbbb1'],
	['aaaaaaaa2', 'bbbbbbbb2']
] as [string, string][];
const POSTED = 'aaaaaaaa1:bbbbbbbb1,aaaaaaaa2:bbbbbbbb2';

function link(pairs?: string, user: object | null = { id: 'member' }) {
	const body = new FormData();
	if (pairs !== undefined) body.set('pairs', pairs);
	const request = new Request('http://localhost/transactions/transfers', { method: 'POST', body });
	return transferPairActions.linkTransferPairs({ locals: { user }, request } as never);
}

/** #1913: the one action behind « Link » and « Link all », on both screens. */
describe('linkTransferPairs', () => {
	beforeEach(() => vi.mocked(confirmTransferPairs).mockReset());

	it('links the pairs posted, for the member of the session, and answers the ones linked', async () => {
		vi.mocked(confirmTransferPairs).mockResolvedValue({ linked: [PAIRS[1]], refusal: null });
		expect(await link(POSTED)).toEqual({ transferPairLinked: [PAIRS[1]] });
		expect(confirmTransferPairs).toHaveBeenCalledExactlyOnceWith('member', PAIRS);
	});

	it.each([
		['not-found', 404, m.transactions_error_transaction_not_found()],
		['already-paired', 409, m.transfer_pairs_error_refused()]
	] as const)('says so when none could be linked: %s', async (refusal, status, message) => {
		vi.mocked(confirmTransferPairs).mockResolvedValue({ linked: [], refusal });
		expect(await link(POSTED)).toMatchObject({ status, data: { transferPairError: message } });
	});

	it.each([undefined, '', 'aaaaaaaa1', `${POSTED},!!`])('refuses %s whole', async (pairs) => {
		expect(await link(pairs)).toMatchObject({ status: 400 });
		expect(confirmTransferPairs).not.toHaveBeenCalled();
	});

	it('refuses a visitor with no session', async () => {
		await expect(link(POSTED, null)).rejects.toBeDefined();
		expect(confirmTransferPairs).not.toHaveBeenCalled();
	});
});

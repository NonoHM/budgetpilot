import { fail, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { confirmTransferPairs, undoTransferPairs } from './transferPairs';
import { parseTransferPairList } from './where';

type Event = Pick<RequestEvent, 'locals' | 'request'>;

/** The pairs the page names, `a:b,c:d`, refused whole rather than trimmed. */
const postedPairs = async (request: Request) =>
	parseTransferPairList(String((await request.formData()).get('pairs') ?? ''));

/** Linking and unlinking, the same on Transactions and on the page of every proposal (#1913). */
export const transferPairActions = {
	linkTransferPairs: async ({ locals, request }: Event) => {
		const user = requireUser(locals.user);
		const pairs = await postedPairs(request);
		if (!pairs) {
			return fail(400, { transferPairError: m.transactions_error_invalid_transaction() });
		}
		const { linked, refusal } = await confirmTransferPairs(user.id, pairs);
		if (refusal === 'not-found') {
			// authz-exempt: logged by confirmTransferPairs, whose userId-scoped lookup refused it
			return fail(404, { transferPairError: m.transactions_error_transaction_not_found() });
		}
		if (refusal) return fail(409, { transferPairError: m.transfer_pairs_error_refused() });
		return { transferPairLinked: linked };
	},

	unlinkTransferPair: async ({ locals, request }: Event) => {
		const user = requireUser(locals.user);
		const pairs = await postedPairs(request);
		if (!pairs) {
			return fail(400, { transferPairError: m.transactions_error_invalid_transaction() });
		}
		const result = await undoTransferPairs(user.id, pairs);
		if (!result.ok) {
			// authz-exempt: logged by undoTransferPairs, the function that ran the userId-scoped lookup
			return fail(404, { transferPairError: m.transactions_error_transaction_not_found() });
		}
		return { transferPairUnlinked: result.unlinked };
	}
};

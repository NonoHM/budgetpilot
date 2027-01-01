import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { resolveTransactionScope, type TransactionScope } from '$lib/server/transactions/scope';

/**
 * The rows an export request names, for the file and for its count: « download what I'm looking at »
 * with no page to compare the result against, so both go through the resolver the list and bulk
 * tagging use. Under a category filter, a transaction filed there whose parts all went elsewhere is
 * on the list and not in the file, which has nothing to write for it (#1816): `money` says which of
 * the two is asked for. Refuses with a 400 a filter that cannot be read.
 */
export async function exportScope(
	userId: string,
	url: URL,
	money: 'here' | 'elsewhere' = 'here'
): Promise<Exclude<TransactionScope, { kind: 'invalid' }>> {
	const scope = await resolveTransactionScope(userId, url, { categoryMoney: money });
	// The answer holds ONE message, so range wins when both are invalid, as in `bulkTag`.
	if (scope.kind === 'invalid') {
		error(
			400,
			scope.reasons.range
				? m.date_range_error_invalid_custom()
				: m.transactions_error_invalid_regex_query()
		);
	}
	return scope;
}

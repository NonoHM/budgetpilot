import * as m from '$lib/paraglide/messages';

/** The `OutcomeList` row for the rows of an import a checked statement covers (#187), if any. */
export const lockedRowsOutcome = (count: number) =>
	count === 0
		? []
		: [
				{
					what: count === 1 ? m.statement_lock_rows_one() : m.statement_lock_rows_many({ count }),
					becomes: m.statement_lock_outcome()
				}
			];

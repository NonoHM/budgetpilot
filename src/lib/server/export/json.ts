import { prisma } from '$lib/server/db';
import {
	ACCOUNT_ROW_ORDER,
	ACCOUNT_ROW_SELECT,
	accountRow,
	NOTE_ROW_SELECT,
	noteRow,
	TRANSACTION_ROW_SELECT,
	transactionRow
} from '$lib/server/api/rows';
import type { ExportWriter } from './formats';
import { readExportRows } from './rows';
import { textStream } from './textStream';

const select = {
	...TRANSACTION_ROW_SELECT,
	notes: true,
	memberNote: true,
	splits: {
		...TRANSACTION_ROW_SELECT.splits,
		select: { ...TRANSACTION_ROW_SELECT.splits.select, ...NOTE_ROW_SELECT.splits.select }
	}
} as const;

/** Names the shape of the file. Another number the day a script written for this one would break. */
const SCHEMA = 'budgetpilot-transactions/v1';

/**
 * For a script (#1725): the rows of the API, so one contract holds for both. Whole transactions with
 * all their parts, as the API gives them. It carries no `formatVersion`, which is how the restore
 * knows a backup.
 */
export const writeJson: ExportWriter['write'] = async (userId, scope) => {
	const [{ natures, transactions }, owned] = await Promise.all([
		readExportRows(userId, scope, select),
		prisma.account.findMany({
			where: { userId },
			select: ACCOUNT_ROW_SELECT,
			orderBy: ACCOUNT_ROW_ORDER
		})
	]);
	const used = new Set(transactions.map(({ accountId }) => accountId));
	// Named here: the rows are written once the request, and the language it carries, are gone.
	const accounts = owned.filter(({ id }) => used.has(id)).map(accountRow);
	const exportedAt = new Date().toISOString();

	function* notes() {
		for (const row of transactions)
			if (
				row.notes !== null ||
				row.memberNote !== null ||
				row.splits.some(({ note }) => note !== null)
			)
				yield noteRow(row);
	}
	function* rows() {
		for (const row of transactions) yield transactionRow(row, natures);
	}
	function* pieces() {
		yield `{\n"schema": ${JSON.stringify(SCHEMA)},\n"exportedAt": ${JSON.stringify(exportedAt)}`;
		yield* list('accounts', accounts);
		yield* list('transactions', rows());
		yield* list('notes', notes());
		yield '\n}\n';
	}
	return { body: textStream(pieces()), transactions: transactions.length };
};

/** One row per line, so that a line tool and a comparison of two files work on it too. */
function* list(name: string, rows: Iterable<object>): Generator<string> {
	yield `,\n${JSON.stringify(name)}: [`;
	let separator = '\n';
	for (const row of rows) {
		yield separator + JSON.stringify(row);
		separator = ',\n';
	}
	yield '\n]';
}

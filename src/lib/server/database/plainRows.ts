// Relative, `.ts`-suffixed imports, like client.ts, which plain Node loads for the scripts.
import { toMinorUnits } from './minorUnits.ts';

/**
 * Reading many rows without paying for the money extension on each one (#1902).
 *
 * The extension (moneyColumns.ts) turns every row into an object that computes its amounts when
 * asked, and that costs more than the database does: a year of 100,000 rows took 2.4 s to read and
 * use, against 0.6 s for the same rows as plain objects. A batched read therefore goes through the
 * client under the extension and converts the same columns here, once, with the same check.
 *
 * Only for a read that passes its rows to `withPlainMoney` before anyone sees them: a row of the
 * client underneath still holds `bigint` amounts.
 */
const underneath = new WeakMap<object, object>();

export function rememberUnderlyingClient(extended: object, base: object): void {
	underneath.set(extended, base);
}

/** The client under the money extension, or the one given when it carries none (a test's own). */
export function underlyingClient<Client extends object>(client: Client): Client {
	return (underneath.get(client) as Client | undefined) ?? client;
}

/** The rows with every 64-bit amount as a number, nested ones too. They are changed in place. */
export function withPlainMoney<Row>(rows: Row[], model: string): Row[] {
	for (const row of rows) narrowAmounts(row as object, model);
	return rows;
}

function narrowAmounts(value: object, path: string): void {
	const record = value as Record<string, unknown>;
	for (const key in record) {
		const field = record[key];
		if (typeof field === 'bigint') record[key] = toMinorUnits(field, `${path}.${key}`);
		else if (typeof field === 'object' && field !== null && !(field instanceof Date)) {
			narrowAmounts(field, `${path}.${key}`);
		}
	}
}

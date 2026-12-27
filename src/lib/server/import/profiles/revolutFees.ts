/** A completed row's money, in minor units; `null` for a cell that cannot be read. */
export interface RevolutMovement {
	line: number;
	/** The balance this row belongs to: one per product and currency. */
	chain: string;
	amount: number | null;
	fee: number | null;
	balance: number | null;
}

/**
 * The signed fee to store as its own row, by line, read off a Revolut file's balances (#1659). No
 * public source says whether the fee is inside the amount or on top of it, nor what its sign means,
 * so only the arithmetic counts: the balance moved by the amount alone (inside, no row), or by the
 * amount and the fee (on top, in the direction the balance shows).
 *
 * Decided per ROW and not a `FileVerdict`: a row's own balances prove it, so two rows proving
 * different readings do not contradict each other. A row they do not prove gets no fee row whatever
 * the others prove, because an overlapping statement may prove its fee inside the amount.
 *
 * The file may list its rows oldest or newest first: the order that explains more rows is the
 * file's, and a tie proves nothing, because the row after can imitate the row before.
 *
 * `null` in `movements` is a row whose chain is unknown: no balance is compared across it.
 */
export function separateFees(
	movements: ReadonlyArray<RevolutMovement | null>
): ReadonlyMap<number, number> {
	const down = readInOrder(movements);
	const up = readInOrder(movements.toReversed());
	if (down.explained === up.explained) return new Map();
	return down.explained > up.explained ? down.onTop : up.onTop;
}

/**
 * How many rows follow from the balance before them, and the fees proven on top. A fee is proven by
 * its row following from the balance before AND the next row of the chain following from its own:
 * rows listed out of order can imitate the first half, and the second gives them away. The last row
 * of a chain has no next one, and stands on the first half.
 */
function readInOrder(movements: ReadonlyArray<RevolutMovement | null>): {
	explained: number;
	onTop: ReadonlyMap<number, number>;
} {
	type Fee = { line: number; taken: number };
	const chains = new Map<string, { balance: number; unconfirmed?: Fee }>();
	const onTop = new Map<number, number>();
	let explained = 0;

	for (const movement of movements) {
		if (movement === null) {
			chains.clear();
			continue;
		}
		const { line, chain, amount, fee, balance } = movement;
		const previous = chains.get(chain);
		if (balance === null) {
			chains.delete(chain);
			continue;
		}
		const next: { balance: number; unconfirmed?: Fee } = { balance };
		chains.set(chain, next);
		if (previous === undefined || amount === null || fee === null) continue;
		const taken = balance - previous.balance - amount;
		if (taken !== 0 && Math.abs(taken) !== Math.abs(fee)) continue;
		explained += 1;
		if (taken !== 0) next.unconfirmed = { line, taken };
		if (previous.unconfirmed) onTop.set(previous.unconfirmed.line, previous.unconfirmed.taken);
	}
	for (const { unconfirmed } of chains.values())
		if (unconfirmed) onTop.set(unconfirmed.line, unconfirmed.taken);
	return { explained, onTop };
}

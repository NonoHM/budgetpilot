import { normalizeForMatch } from './normalize';

/**
 * A category proposed from the member's own history, with no model (#1014, decided in #1009).
 *
 * « The same label » is `historyKey`: the label folded by `normalizeForMatch`, keeping only the
 * tokens made of letters, so a card date (` 12/03`) or a reference does not split one merchant.
 * There is no similarity stage beyond that: a merchant the member never filed gets nothing, which
 * the measurement reports as its own figure (#1014). A label whose only words are generic
 * (« VIR SEPA » followed by a reference number) shares one key with every such label, so the floor
 * below is what keeps it from proposing unless the member filed them all alike.
 *
 * A key's proposal is the category holding 2 of its member's latest 3 rows (YNAB's « two of
 * the three most recent », #1521), or the single row's when there is one: one stray correction
 * then teaches nothing, and a second agreeing one is followed. When the latest rows disagree,
 * nothing is proposed, which is what keeps a generic key (above) silent, since « Accept all »
 * writes proposals in bulk. It replaced a 0.90 share over the latest 10 (GnuCash's floor, #1014),
 * which took nine rows to follow a member who changed their mind.
 *
 * Pure: the caller passes rows the member set (`categorySetBy` is `member`), never a rule's or an
 * imported file's category, which is the poisoning route the plan names.
 */
export const HISTORY_WINDOW = 3;
/** Rows of the window that must agree: YNAB's « two of the three most recent ». */
const MIN_AGREE = 2;

/** Where a proposed category comes from: one definition for the server, the page and its strings. */
export type ProposalSource = 'rule' | 'history' | 'similar';

export type HistoryRow = { label: string; category: string; date: Date };
export type HistoryIndex = ReadonlyMap<string, readonly string[]>;

export function historyKey(label: string): string {
	return normalizeForMatch(label)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((token) => /^\p{L}+$/u.test(token))
		.join(' ');
}

/** Each key's latest `HISTORY_WINDOW` categories, newest first, whatever order rows arrive in. */
export function buildHistoryIndex(rows: readonly HistoryRow[]): HistoryIndex {
	const index = new Map<string, string[]>();
	const newestFirst = [...rows].sort((a, b) => b.date.getTime() - a.date.getTime());
	for (const row of newestFirst) {
		const key = historyKey(row.label);
		if (key === '') continue;
		const window = index.get(key) ?? [];
		if (window.length < HISTORY_WINDOW) window.push(row.category);
		index.set(key, window);
	}
	return index;
}

export function suggestFromHistory(index: HistoryIndex, label: string): string | null {
	const window = index.get(historyKey(label));
	if (!window || window.length === 0) return null;
	const needed = Math.min(MIN_AGREE, window.length);
	return window.find((category) => window.filter((c) => c === category).length >= needed) ?? null;
}

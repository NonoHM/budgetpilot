import { SvelteMap } from 'svelte/reactivity';
import { MAX_SELECTED, sumSelected, type SelectedRow } from '$lib/domain/transactionSelection';

/**
 * The rows ticked in a list (#1879). It is a mode: off, a row opens its detail. The ticks outlive a
 * page turned and an order changed, since they hold the rows themselves and not their places.
 */
export function createRowSelection() {
	let on = $state(false);
	const picked = new SvelteMap<string, SelectedRow>();
	const sums = $derived(sumSelected(picked.values()));

	/** Takes these rows too, or none of them past the limit. */
	function add(rows: readonly SelectedRow[]): boolean {
		const more = rows.filter(({ id }) => !picked.has(id));
		if (picked.size + more.length > MAX_SELECTED) return false;
		for (const { id, amountCents, currency, exponent } of more)
			picked.set(id, { id, amountCents, currency, exponent });
		return true;
	}

	return {
		get on() {
			return on;
		},
		get size() {
			return picked.size;
		},
		get sums() {
			return sums;
		},
		get ids() {
			return [...picked.keys()];
		},
		has: (id: string) => picked.has(id),
		add,
		drop: (ids: readonly string[]) => ids.forEach((id) => picked.delete(id)),
		clear: () => picked.clear(),
		start: () => void (on = true),
		stop: () => {
			on = false;
			picked.clear();
		}
	};
}

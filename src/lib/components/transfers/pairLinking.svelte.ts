import type { SubmitFunction } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import { onDestroy, tick } from 'svelte';
import { focusNeighbour } from '$lib/focus';

type Ids = { outId: string; inId: string };

const LINK_FORM = 'link-transfer-pairs';
const named = ({ outId, inId }: Ids) => `${outId}:${inId}`;

/**
 * One screen's « Link » buttons. They all send the one form `TransferPairList` draws, each with the
 * pairs it stands for, so « Link all » can sit anywhere and names exactly what is on screen. The
 * page never decides a pair: the server checks each one again.
 *
 * `waiting` says that fresher proposals are on their way (#1917): nothing is linked from the old ones.
 */
export function pairLinking(waiting: () => boolean = () => false) {
	let pending = $state<string | null>(null);

	// A linked pair stays drawn until the fresher proposals are in: its button keeps working until
	// then, and only after is there a neighbour to give the focus to.
	let fresh: (() => void) | null = null;
	$effect(() => {
		if (!waiting()) fresh?.();
	});
	onDestroy(() => fresh?.());

	const button = (value: string) => ({
		form: LINK_FORM,
		name: 'pairs',
		value,
		loading: pending === value,
		disabled: pending !== null || waiting()
	});
	const submit: SubmitFunction = ({ submitter }) => {
		pending = submitter?.getAttribute('value') ?? null;
		const refocus = focusNeighbour(submitter?.closest('[data-row]'));
		return async ({ update, result }) => {
			const held = document.activeElement;
			try {
				await update({ reset: false });
				// What was refused is no longer proposed: show what is.
				if (result.type === 'failure') await invalidateAll();
				await tick();
				if (waiting()) await new Promise<void>((done) => (fresh = done));
			} finally {
				pending = null;
				await tick();
				refocus(held);
			}
		};
	};

	return {
		form: LINK_FORM,
		submit,
		one: (pair: Ids) => button(named(pair)),
		all: (pairs: readonly Ids[]) => button(pairs.map(named).join(',')),
		/** Its row leaves because it was linked, not because the page turned. */
		sent: (pair: Ids) => pending?.split(',').includes(named(pair)) ?? false
	};
}

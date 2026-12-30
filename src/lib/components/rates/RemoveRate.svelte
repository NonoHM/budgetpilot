<script lang="ts">
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import Icon from '$lib/components/ui/Icon.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { focusNeighbour } from '$lib/focus';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/** « Remove » beside a typed rate. Its row carries `data-row`: the focus goes to the next one. */
	let {
		rate,
		leaving = $bindable(null)
	}: {
		rate: { id: string; currency: string; date: string };
		/** The rate being removed, for its row to leave as one dealt with. */
		leaving?: string | null;
	} = $props();
</script>

<form
	method="POST"
	action={actionHere(page.url, 'removeRate')}
	use:enhance={({ formElement, cancel }) => {
		// The rows move up once one has gone: a second press would take the next one.
		if (leaving) return cancel();
		const refocus = focusNeighbour(formElement.closest('[data-row]'));
		leaving = rate.id;
		return async ({ update }) => {
			const held = document.activeElement;
			try {
				await update();
			} finally {
				leaving = null;
				await tick();
				refocus(held);
			}
		};
	}}
>
	<input type="hidden" name="id" value={rate.id} />
	<IconButton
		type="submit"
		tone="danger"
		title={m.rates_remove()}
		class="shrink-0 !text-zinc-500 hover:!text-rose-700"
		label={m.rates_remove_label({
			currency: rate.currency,
			date: formatShortDate(rate.date, getLocale())
		})}
	>
		<Icon name="delete" class="h-[18px] w-[18px]" />
	</IconButton>
</form>

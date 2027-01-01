<script lang="ts">
	import { enhance } from '$lib/forms/enhance';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';

	/**
	 * The deleted transactions an import or a sync left out, and the button that lets them back in
	 * (#1870). Posts to /imports from both screens and keeps the answer here: applied to the page, it
	 * would replace the summary this line stands in.
	 */
	let { ids, from }: { ids: string[]; from: 'file' | 'bank' } = $props();

	let submitting = $state(false);
	let outcome = $state<'done' | 'failed' | null>(null);
	const bank = $derived(from === 'bank');
</script>

{#if ids.length > 0}
	<div class="flex flex-wrap items-center gap-x-3 text-sm text-zinc-700">
		<span class="flex items-center">
			{ids.length === 1 ? m.deleted_left_out_one() : m.deleted_left_out_many({ count: ids.length })}
			<InfoTip text={bank ? m.deleted_left_out_help_bank() : m.deleted_left_out_help_file()} />
		</span>
		{#if outcome !== 'done'}
			<form
				method="POST"
				action="/imports?/bringBackDeleted"
				use:enhance={() => {
					submitting = true;
					return ({ result }) => {
						submitting = false;
						// None forgotten: a restore replaced them since this page was drawn, and they still hold.
						outcome = result.type === 'success' && result.data?.broughtBack ? 'done' : 'failed';
					};
				}}
			>
				<input type="hidden" name="ids" value={ids.join(',')} />
				<input type="hidden" name="from" value={from} />
				<TapLink type="submit" disabled={submitting}>{m.deleted_left_out_bring_back()}</TapLink>
			</form>
		{/if}
		<span role="status" class={outcome === 'failed' ? 'text-rose-700' : 'font-semibold'}>
			{#if outcome === 'done'}
				{bank ? m.deleted_left_out_done_bank() : m.deleted_left_out_done_file()}
			{:else if outcome === 'failed'}
				{m.deleted_left_out_failed()}
			{/if}
		</span>
	</div>
{/if}

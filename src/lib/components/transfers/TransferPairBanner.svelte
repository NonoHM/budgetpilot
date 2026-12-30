<script lang="ts">
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';

	/**
	 * What `transferPairActions` answered. #1189: a link is reversible, so it is confirmed by an undo
	 * rather than by a dialog (PRODUCT.md, principle 1). The undo stays until dismissed.
	 */
	let {
		form
	}: {
		form: {
			transferPairLinked?: [string, string][];
			transferPairUnlinked?: number;
			transferPairError?: string;
		} | null;
	} = $props();
</script>

{#key form}
	{#if form?.transferPairLinked?.length}
		{@const linked = form.transferPairLinked}
		<AlertBanner variant="success" autoDismissMs={Infinity}>
			{linked.length === 1
				? m.transfer_pairs_linked_one()
				: m.transfer_pairs_linked_many({ count: linked.length })}
			{#snippet action()}
				<form
					method="POST"
					action={actionHere(page.url, 'unlinkTransferPair')}
					use:enhance
					class="-my-2.5 shrink-0"
				>
					<input
						type="hidden"
						name="pairs"
						value={linked.map((pair) => pair.join(':')).join(',')}
					/>
					<button
						type="submit"
						class="inline-flex min-h-11 items-center rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none"
					>
						{m.transfer_pairs_undo()}
					</button>
				</form>
			{/snippet}
		</AlertBanner>
	{:else if form?.transferPairUnlinked}
		<AlertBanner variant="success">{m.transfer_pairs_unlinked()}</AlertBanner>
	{:else if form?.transferPairError}
		<AlertBanner variant="error">{form.transferPairError}</AlertBanner>
	{/if}
{/key}

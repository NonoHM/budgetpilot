<script lang="ts">
	import * as m from '$lib/paraglide/messages';

	/** « Undo » in a success banner's `action`, for what was done without asking first. */
	let { busy = false, onclick }: { busy?: boolean; onclick: () => void } = $props();
</script>

<!-- -my-2.5: 44 px to press without making the banner taller. -->
<button
	type="button"
	class="-my-2.5 inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none aria-disabled:cursor-default aria-disabled:opacity-60"
	aria-disabled={busy || undefined}
	onclick={() => !busy && onclick()}
>
	{m.transactions_accepted_undo()}
</button>

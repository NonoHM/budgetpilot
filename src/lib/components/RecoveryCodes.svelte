<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import * as m from '$lib/paraglide/messages';

	/** The ten codes, shown once: the caller keeps them on screen until the member says they are kept. */
	let { codes }: { codes: string[] } = $props();

	const text = $derived(codes.map((code) => `${code}\n`).join(''));
</script>

<p class="text-sm text-zinc-600">{m.settings_mfa_recovery_codes_description()}</p>
<div class="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4">
	{#each codes as code (code)}
		<span class="font-mono text-sm text-amber-900">{code}</span>
	{/each}
</div>
<div class="mt-3 flex flex-wrap items-center gap-2">
	<CopyButton value={text} size="field" class="flex-1 lg:flex-none" />
	<Button
		variant="secondary"
		size="field"
		class="flex-1 gap-1.5 lg:flex-none"
		href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
		download="budgetpilot-recovery-codes.txt"
	>
		<Icon name="download" />
		{m.receipts_download()}
	</Button>
</div>

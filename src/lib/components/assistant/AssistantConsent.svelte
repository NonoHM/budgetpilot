<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Button from '../Button.svelte';

	/**
	 * Before the first question to an AI that runs elsewhere: where the questions go, and with what.
	 * Two buttons alike, since refusing must be as easy as accepting.
	 */
	let {
		host,
		saving,
		failed,
		onchoose
	}: {
		host: string;
		saving: 'on' | 'off' | null;
		failed: boolean;
		onchoose: (use: 'on' | 'off') => void;
	} = $props();

	const rows = [
		{ what: m.assistant_consent_figures(), sent: true },
		{ what: m.assistant_consent_rows(), sent: true },
		{ what: m.assistant_consent_names(), sent: true },
		{ what: m.assistant_consent_labels(), sent: false }
	];
</script>

<div data-assistant-consent>
	<p class="font-heading text-2xl font-bold text-balance wrap-anywhere">
		{m.assistant_consent_title({ host })}
	</p>
	<p class="mt-2 text-sm text-muted">{m.assistant_consent_why()}</p>
	<ul class="mt-4 divide-y divide-zinc-100 border-y border-zinc-100 text-sm">
		{#each rows as { what, sent } (what)}
			<li class="flex min-h-11 items-center justify-between gap-4 py-2">
				<span>{what}</span>
				<span class="shrink-0 {sent ? 'text-muted' : 'font-medium text-ink'}">
					{sent ? m.assistant_consent_sent() : m.assistant_consent_never()}
				</span>
			</li>
		{/each}
	</ul>
	<div class="mt-6 flex flex-wrap gap-3 *:min-w-max *:flex-1">
		<Button
			variant="secondary"
			size="field"
			loading={saving === 'off'}
			disabled={saving !== null}
			onclick={() => onchoose('off')}
		>
			{m.assistant_consent_refuse()}
		</Button>
		<Button
			variant="secondary"
			size="field"
			loading={saving === 'on'}
			disabled={saving !== null}
			onclick={() => onchoose('on')}
		>
			{m.assistant_consent_accept()}
		</Button>
	</div>
	<p
		class="mt-3 text-xs {failed ? 'text-rose-600' : 'text-muted'}"
		role={failed ? 'alert' : undefined}
	>
		{failed ? m.assistant_choice_failed() : m.assistant_consent_later()}
	</p>
</div>

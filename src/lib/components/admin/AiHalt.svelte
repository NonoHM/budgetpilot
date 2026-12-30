<script lang="ts">
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase } from '$lib/styles';

	/** The instance-wide AI kill switch (#986). */
	let {
		halt,
		configured,
		asksCode,
		error,
		success
	}: {
		halt: { haltedAt: Date; haltedByEmail: string | null } | null;
		configured: boolean;
		asksCode: boolean;
		error?: string;
		success?: string;
	} = $props();

	let resumeOpen = $state(false);

	const formatDateTime = (value: Date) =>
		new Intl.DateTimeFormat(getLocale(), {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		}).format(value);
</script>

<div class="space-y-4 {cardBase} p-5">
	<span role="status" class="flex">
		<!-- Three states: halted wins; otherwise « Enabled » only when AI is configured, or the
			     badge would contradict the sentence below it (found on the walk). -->
		{#if halt}
			<Badge tone="warning">{m.admin_ai_state_halted()}</Badge>
		{:else if configured}
			<Badge tone="success">{m.admin_ai_state_running()}</Badge>
		{:else}
			<Badge tone="neutral">{m.admin_ai_state_off()}</Badge>
		{/if}
	</span>

	{#if error}
		<AlertBanner variant="error">{error}</AlertBanner>
	{/if}
	{#if success}
		<AlertBanner variant="success">{success}</AlertBanner>
	{/if}

	{#if halt}
		<p class="text-sm text-zinc-500">
			{halt.haltedByEmail
				? m.admin_ai_halted_by({
						email: halt.haltedByEmail,
						date: formatDateTime(halt.haltedAt)
					})
				: m.admin_ai_halted_by_deleted({ date: formatDateTime(halt.haltedAt) })}
		</p>
		<Button
			type="button"
			variant="secondary"
			class="h-11 w-full !rounded-xl lg:h-auto lg:w-auto lg:!rounded-lg"
			onclick={() => (resumeOpen = true)}
		>
			{m.admin_ai_resume()}
		</Button>
	{:else}
		<p class="text-sm text-zinc-500">
			{configured ? m.admin_ai_running_body() : m.admin_ai_not_configured()}
		</p>
		<form method="POST" action="?/haltInference">
			<!-- Red only when there is something to stop; while AI is off the halt is a precaution (#1295). -->
			<Button
				type="submit"
				variant={configured ? 'danger' : 'secondary'}
				class="h-11 w-full !rounded-xl lg:h-auto lg:w-auto lg:!rounded-lg"
			>
				{m.admin_ai_halt()}
			</Button>
		</form>
	{/if}
</div>

<!-- Confirm resuming AI (#986): the admin's own secrets, like the two dialogs above. -->
<form method="POST" action="?/liftInferenceHalt">
	<ConfirmDialog
		open={resumeOpen}
		title={m.admin_ai_resume_confirm_title()}
		confirmLabel={m.admin_ai_resume()}
		onClose={() => (resumeOpen = false)}
	>
		<ReauthFields {asksCode} idPrefix="admin-ai-resume" />
	</ConfirmDialog>
</form>

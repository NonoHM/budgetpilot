<script lang="ts">
	import { fade } from 'svelte/transition';
	import { createFlash } from '$lib/flash.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { easeOut, MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { cardBase, sectionTitle } from '$lib/styles';
	import Button from '$lib/components/Button.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import SettingRow from '$lib/components/ui/SettingRow.svelte';

	/**
	 * The mail server of the instance (#1735), read from `.env` and only shown here: what an
	 * administrator does with it is send themselves a message, to learn whether it works.
	 */
	let {
		mail
	}: {
		/** Null when none is set. */
		mail: { server: string; encrypted: boolean; from: string; to: string } | null;
	} = $props();

	let sending = $state(false);
	let error = $state('');
	/** Stays, unlike the flash on the button: the address and the spam folder are read after it. */
	let accepted = $state(false);
	const sent = createFlash();
</script>

{#snippet value(text: string)}
	<span class="max-w-[62%] text-right text-sm wrap-anywhere text-zinc-900">{text}</span>
{/snippet}

<section class="space-y-2">
	<h2 class={sectionTitle}>{m.admin_mail_title()}</h2>
	<div class="{cardBase} divide-y divide-zinc-100 px-5 py-1">
		<SettingRow label={m.admin_mail_server()}>
			{#snippet control()}
				{#if mail}
					{@render value(mail.encrypted ? mail.server : `${mail.server}, ${m.admin_mail_clear()}`)}
				{:else}
					<span class="flex shrink-0 items-center text-sm text-zinc-500">
						{m.admin_mail_off()}
						<span class="-mr-3"><InfoTip text={m.admin_mail_off_info()} /></span>
					</span>
				{/if}
			{/snippet}
		</SettingRow>
		{#if mail}
			<SettingRow label={m.admin_mail_from()}>
				{#snippet control()}{@render value(mail.from)}{/snippet}
			</SettingRow>
			<form
				method="POST"
				action="?/sendTestMail"
				use:enhance={() => {
					sending = true;
					error = '';
					accepted = false;
					return async ({ result, update }) => {
						sending = false;
						if (result.type === 'success') {
							accepted = true;
							sent.show();
						} else if (result.type === 'failure') {
							error = String(result.data?.mailError ?? m.error_generic_description());
						} else if (result.type === 'error') error = m.admin_mail_error_no_answer();
						else await update();
					};
				}}
			>
				<SettingRow label={m.admin_mail_test()} info={m.admin_mail_test_info({ to: mail.to })}>
					{#snippet control()}
						<Button
							type="submit"
							variant="secondary"
							size="field"
							class="shrink-0"
							aria-describedby={error ? 'mail-test-error' : undefined}
							loading={sending}
							busyLabel={m.alert_push_testing()}
							done={sent.on}
							doneLabel={m.alert_push_tested()}
						>
							{m.alert_push_test()}
						</Button>
					{/snippet}
					{#snippet below()}
						{#if error}
							<p
								id="mail-test-error"
								role="alert"
								in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
								class="pb-3 text-sm wrap-anywhere text-rose-700"
							>
								{error}
							</p>
						{:else if accepted}
							<p
								in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
								class="pb-3 text-sm wrap-anywhere text-zinc-600"
							>
								{m.admin_mail_sent({ to: mail.to })}
							</p>
						{/if}
					{/snippet}
				</SettingRow>
			</form>
		{/if}
	</div>
</section>

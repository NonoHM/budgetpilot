<script lang="ts">
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import { NEW_TOTP_CODE_FIELD, REAUTH_FIELDS } from '$lib/domain/reauthFields';
	import * as m from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';

	/** What the form that turns two-factor on holds, in Settings and on `/two-factor-setup`. */
	let {
		offer,
		replacing,
		password = $bindable(''),
		code = $bindable('')
	}: {
		offer: { secretBase32: string; qrDataUrl: string };
		/** Another authenticator is in force, and proves the change: which codes it can still give. */
		replacing?: 'code' | 'recovery-code';
		password?: string;
		code?: string;
	} = $props();
</script>

<input type="hidden" name="secretBase32" value={offer.secretBase32} />

<div class="flex justify-center">
	<img
		src={offer.qrDataUrl}
		alt={m.settings_mfa_setup_qr_alt()}
		class="h-44 w-44 rounded-md border border-zinc-200"
	/>
</div>

<div class="space-y-1.5 text-sm">
	<p class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
		{m.settings_mfa_setup_secret_label()}
	</p>
	<!-- Copied rather than retyped: on a phone the code cannot be scanned from its own screen. -->
	<div class="flex items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50 pl-3">
		<p class="min-w-0 flex-1 py-2 font-mono text-sm break-all text-zinc-900">
			{offer.secretBase32}
		</p>
		<CopyButton value={offer.secretBase32} label={m.settings_mfa_setup_copy_key()} iconOnly />
	</div>
</div>

{#if replacing}{@render deviceCode()}{/if}

<label class="block space-y-2 text-sm">
	<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
		{m.settings_current_password_label()}
	</span>
	<PasswordInput
		name={REAUTH_FIELDS.password}
		required
		autocomplete="current-password"
		bind:value={password}
	/>
</label>

{#if !replacing}{@render deviceCode()}{/if}

{#if replacing}
	<label class="block space-y-2 text-sm">
		<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
			{replacing === 'code'
				? m.settings_mfa_replace_current_code_label()
				: m.settings_mfa_recovery_code_label()}
		</span>
		<!-- A recovery code holds letters, so the keyboard is a text one, as at sign-in. -->
		<input
			class="w-full {inputBase}"
			type="text"
			inputmode="text"
			name={REAUTH_FIELDS.code}
			required
			autocomplete="off"
		/>
	</label>
{/if}

{#snippet deviceCode()}
	<label class="block space-y-2 text-sm">
		<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
			{replacing ? m.settings_mfa_replace_new_code_label() : m.settings_mfa_setup_code_label()}
		</span>
		<input
			class="w-full {inputBase}"
			type="text"
			inputmode="numeric"
			name={replacing ? NEW_TOTP_CODE_FIELD : REAUTH_FIELDS.code}
			required
			autocomplete="one-time-code"
			bind:value={code}
		/>
	</label>
{/snippet}

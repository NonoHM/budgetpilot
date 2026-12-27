<script lang="ts">
	import { tick } from 'svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import type { AccessMethod } from '$lib/domain/reauthFields';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import ReauthFields from './ui/ReauthFields.svelte';
	import TapLink from './ui/TapLink.svelte';

	/**
	 * The one dialog for an action that a single factor allows (`one-factor` in `REAUTH_FACTORS`): it
	 * names the action and holds the proof, so confirming access never opens a second dialog. The
	 * member picks the method, one field at a time; while a recent confirmation holds, there is no
	 * field at all. The server decides either way: `access` only says what to draw.
	 */
	let {
		open,
		action,
		errorKey,
		title,
		description,
		confirmLabel,
		tone = 'default',
		access,
		fields = {},
		onClose
	}: {
		open: boolean;
		action: string;
		/** The key the action's `fail` carries its sentence under. */
		errorKey: string;
		title: string;
		description?: string;
		confirmLabel: string;
		tone?: 'default' | 'danger';
		access: { confirmed: boolean; methods: AccessMethod[] };
		/** The action's own fields, posted hidden. */
		fields?: Record<string, string>;
		onClose: () => void;
	} = $props();

	const dialog = new ReauthDialog(
		() => errorKey,
		() => {
			chosen = null;
			onClose();
		}
	);

	const USE: Record<AccessMethod, () => string> = {
		password: m.access_use_password,
		code: m.access_use_code
	};
	let chosen = $state<AccessMethod | null>(null);
	const method = $derived(
		chosen !== null && access.methods.includes(chosen) ? chosen : access.methods[0]
	);

	async function choose(next: AccessMethod) {
		chosen = next;
		dialog.resume();
		await tick();
		dialog.formEl?.querySelector<HTMLInputElement>('input:not([type="hidden"])')?.focus();
	}
</script>

<form
	bind:this={dialog.formEl}
	method="POST"
	{action}
	autocomplete="off"
	oninput={dialog.resume}
	use:enhance={dialog.submit}
>
	{#each Object.entries(fields) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
	<ConfirmDialog
		{open}
		{title}
		{description}
		{confirmLabel}
		{tone}
		phase={dialog.phase}
		error={dialog.error}
		onClose={dialog.close}
		children={access.confirmed ? undefined : proof}
	/>
</form>

{#snippet proof()}
	<div class="space-y-2 pt-2">
		<ReauthFields only={method} idPrefix="access" passwordLabel={m.login_password_label()} />
		{#each access.methods.filter((other) => other !== method) as other (other)}
			<TapLink onclick={() => choose(other)} disabled={dialog.phase === 'busy'}>
				{USE[other]()}
			</TapLink>
		{/each}
	</div>
{/snippet}

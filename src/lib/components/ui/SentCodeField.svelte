<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';
	import IconButton from './IconButton.svelte';
	import Icon from './Icon.svelte';
	import InfoTip from './InfoTip.svelte';
	import TapLink from './TapLink.svelte';

	/**
	 * The code sent by mail: where it went, with the pencil that changes that address, and the field
	 * with what sends it again. Nothing under the form's own buttons (#2030).
	 */
	let {
		id,
		name,
		address,
		value = $bindable(''),
		resent,
		disabled,
		invalid = false,
		describedby,
		labelClass = 'text-sm text-zinc-700',
		inputClass = '',
		onresend,
		onother
	}: {
		id: string;
		name: string;
		/** As shown: dots in discreet mode. */
		address: string;
		value?: string;
		resent: boolean;
		disabled: boolean;
		invalid?: boolean;
		describedby?: string;
		labelClass?: string;
		inputClass?: string;
		onresend: () => void;
		onother: () => void;
	} = $props();
</script>

<div class="flex items-center gap-1 text-left">
	<p class="min-w-0 flex-1 text-sm break-words text-zinc-700">
		{m.alert_mail_sent({ address })}
	</p>
	<IconButton label={m.alert_push_other()} class="-mr-3 shrink-0" {disabled} onclick={onother}>
		<Icon name="edit" class="h-4 w-4" />
	</IconButton>
</div>
<div class="text-left {inputClass}">
	<div class="flex items-center">
		<label for={id} class={labelClass}>{m.alert_mail_code()}</label>
		<InfoTip text={m.alert_mail_sent_help()} />
		<span class="flex-1"></span>
		<TapLink class="gap-1.5 whitespace-nowrap" {disabled} onclick={onresend}>
			<Icon name="sync" class="h-3.5 w-3.5" />
			<span aria-live="polite">{resent ? m.alert_mail_resent() : m.alert_mail_resend()}</span>
		</TapLink>
	</div>
	<input
		{id}
		{name}
		type="text"
		inputmode="numeric"
		autocomplete="one-time-code"
		maxlength="12"
		required
		bind:value
		aria-invalid={invalid ? 'true' : undefined}
		aria-describedby={describedby}
		class="{inputBase} w-full tabular-nums"
	/>
</div>

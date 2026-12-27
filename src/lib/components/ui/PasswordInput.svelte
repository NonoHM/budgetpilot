<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import * as m from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';

	// Password field with a show/hide eye icon — the only field type that
	// carries this icon in the app (never email / token / TOTP code).
	let {
		value = $bindable(''),
		name,
		id,
		required = false,
		minlength,
		autocomplete,
		class: extraClass = '',
		onblur,
		...rest
	}: {
		value?: string;
		name: string;
		id?: string;
		required?: boolean;
		minlength?: HTMLInputAttributes['minlength'];
		autocomplete?: HTMLInputAttributes['autocomplete'];
		class?: string;
		onblur?: (event: FocusEvent) => void;
		[key: string]: unknown;
	} = $props();

	let show = $state(false);
</script>

<div class="relative">
	<input
		{id}
		{name}
		type={show ? 'text' : 'password'}
		class="w-full {inputBase} {extraClass} pr-12"
		{required}
		{minlength}
		{autocomplete}
		bind:value
		{onblur}
		{...rest}
	/>
	<IconButton
		class="absolute inset-y-0 right-0"
		label={show ? m.settings_password_hide_aria() : m.settings_password_show_aria()}
		onclick={() => (show = !show)}
	>
		<Icon name="eye">
			<path d="m2 2 20 20" pathLength="1" class={['stroke', { drawn: show }]} data-stroke />
		</Icon>
	</IconButton>
</div>

<style>
	/* Past 1, so the round cap leaves no dot on the open eye. */
	.stroke {
		stroke-dasharray: 1 2;
		stroke-dashoffset: 1.2;
		transition: stroke-dashoffset 180ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.drawn {
		stroke-dashoffset: 0;
	}
</style>

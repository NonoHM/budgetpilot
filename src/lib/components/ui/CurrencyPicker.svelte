<script lang="ts">
	import Combobox from './Combobox.svelte';
	import { currencyOptions } from './currencyOptions';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * One picker for every currency choice (#1451): the member's base in /settings, an account's
	 * currency at creation. Searchable, because the list is the whole of ISO 4217. The server checks
	 * the posted code against the same table; this is an affordance, not the control.
	 */
	let {
		id,
		name,
		value = $bindable(),
		ariaLabel,
		'aria-describedby': ariaDescribedby,
		class: className,
		onValueChange
	}: {
		id?: string;
		name?: string;
		value?: string;
		ariaLabel: string;
		'aria-describedby'?: string;
		class?: string;
		onValueChange?: (value: string) => void;
	} = $props();

	const options = currencyOptions(getLocale());
</script>

<Combobox
	{options}
	{id}
	class={className}
	{name}
	bind:value
	{ariaLabel}
	aria-describedby={ariaDescribedby}
	required
	{onValueChange}
/>

<script lang="ts">
	import Switch from '../Switch.svelte';
	import SettingRow from './SettingRow.svelte';

	/** A setting that is on or off: its name, what it does behind the « i », and its switch. */
	let {
		id,
		label,
		info,
		checked,
		onchange
	}: {
		id: string;
		label: string;
		info: string;
		checked: boolean;
		onchange: (on: boolean) => void;
	} = $props();
</script>

<SettingRow {id} {label} {info}>
	{#snippet control()}<Switch {id} {checked} ariaLabel={label} {onchange} />{/snippet}
</SettingRow>

<script lang="ts">
	import Switch from '../Switch.svelte';
	import InfoTip from './InfoTip.svelte';

	/** One line of a settings card: its name, what it does behind the « i », and its switch. */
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

<div class="flex min-h-14 items-center gap-1">
	<label for={id} class="flex min-h-11 items-center text-sm font-medium text-zinc-900">
		{label}
	</label>
	<InfoTip text={info} />
	<span class="flex-1"></span>
	<Switch {id} {checked} ariaLabel={label} {onchange} />
</div>

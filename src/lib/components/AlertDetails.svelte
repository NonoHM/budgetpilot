<script lang="ts">
	import { tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import SwitchSetting from './ui/SwitchSetting.svelte';

	/** What a message says, wherever it goes (#1458, #1734): how many alerts, or which ones. */
	let { details }: { details: boolean } = $props();

	/** What the server holds, or what was just pressed until it answers. */
	let chosen = $derived(details);
	/** One answer at a time: two out of order would leave the older choice. */
	let pending = false;
	let form = $state<HTMLFormElement>();

	async function toggle(on: boolean): Promise<void> {
		if (pending) return;
		pending = true;
		chosen = on;
		await tick();
		form?.requestSubmit();
	}
</script>

<form
	method="POST"
	action="?/pushDetails"
	bind:this={form}
	use:enhance={() =>
		async ({ result, update }) => {
			pending = false;
			// Not `update`, which would move the focus to the top of the page.
			if (result.type === 'success') await invalidateAll();
			else await update();
		}}
>
	{#if chosen}<input type="hidden" name="details" value="on" />{/if}
	<SwitchSetting
		id="alert-push-details"
		label={m.alert_push_details()}
		info={m.alert_push_details_info()}
		checked={chosen}
		onchange={toggle}
	/>
</form>

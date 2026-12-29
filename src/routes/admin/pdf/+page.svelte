<script lang="ts">
	import { resolve } from '$app/paths';
	import PdfStyleEditor from '$lib/components/pdf/PdfStyleEditor.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const { panelOff, ...style } = $derived(data);
</script>

<svelte:head>
	<title>{m.pdf_style_title()} · BudgetPilot</title>
</svelte:head>

<PdfStyleEditor
	{...style}
	forEveryone
	closed={panelOff ? m.admin_settings_panel_off() : undefined}
	back={{ href: `${resolve('/admin')}?view=settings`, label: m.account_menu_admin() }}
/>

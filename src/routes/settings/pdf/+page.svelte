<script lang="ts">
	import PdfStyleEditor from '$lib/components/pdf/PdfStyleEditor.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{m.pdf_style_title()} · BudgetPilot</title>
</svelte:head>

<PdfStyleEditor {...data} />

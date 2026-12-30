<script lang="ts">
	import AdminHeader from '$lib/components/admin/AdminHeader.svelte';
	import AiHalt from '$lib/components/admin/AiHalt.svelte';
	import InstanceSettings from '$lib/components/admin/InstanceSettings.svelte';
	import SettingsCategories from '$lib/components/admin/SettingsCategories.svelte';
	import { inForce } from '$lib/components/admin/settingRows';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { ADMIN_SETTINGS_CATEGORIES, type AdminSettingsCategory } from '$lib/domain/adminSettings';
	import { ADMIN_SETTINGS_LABELS } from '$lib/navigation/adminSettings';
	import * as m from '$lib/paraglide/messages';
	import { pageShell } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form, params }: PageProps = $props();

	// The list is a screen of its own on a phone. From `lg` it always has a page beside it, and the
	// server cannot know which of the two is on screen: it sends the first page, hidden below `lg`.
	const current = $derived(params.category ?? null);
	const opened = $derived(current ?? ADMIN_SETTINGS_CATEGORIES[0]);

	const aiState = $derived(
		data.inferenceHalt
			? m.admin_ai_state_halted()
			: data.aiConfigured
				? m.admin_ai_state_running()
				: m.admin_ai_state_off()
	);
	const values = $derived(
		Object.fromEntries(
			ADMIN_SETTINGS_CATEGORIES.map((id) => [
				id,
				id === 'ai' ? aiState : inForce(id, data.settings.rows)
			])
		) as Record<AdminSettingsCategory, string>
	);
</script>

<svelte:head>
	<title
		>{current
			? `${ADMIN_SETTINGS_LABELS[current].label()} - ${m.admin_page_title()}`
			: m.admin_page_title()}</title
	>
</svelte:head>

<main class={pageShell}>
	<div class="mx-auto max-w-5xl">
		{#if current}
			<div class="lg:hidden"><PageTrail of="/admin/settings/[category]" /></div>
		{/if}
		<div class={current ? 'max-lg:hidden' : undefined}><AdminHeader on="settings" /></div>
		<div class="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-8">
			<div class={current ? 'max-lg:hidden' : undefined}>
				<SettingsCategories {current} {opened} {values} />
			</div>
			<div class={current ? undefined : 'max-lg:hidden'}>
				<InstanceSettings {...data.settings} category={opened}>
					{#snippet ai()}
						<AiHalt
							halt={data.inferenceHalt}
							configured={data.aiConfigured}
							asksCode={data.settings.asksCode}
							error={form?.haltError}
							success={form?.haltSuccess}
						/>
					{/snippet}
				</InstanceSettings>
			</div>
		</div>
	</div>
</main>

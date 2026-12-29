<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import { readOrigin, returnTo, type Origin } from '$lib/navigation/origin';
	import { nameOf, TRAILS, type Place, type TrailPage } from '$lib/navigation/places';
	import { pressable } from '$lib/press';
	import { trailLink } from '$lib/styles';
	import BackLink from './BackLink.svelte';
	import Icon from './Icon.svelte';

	/**
	 * The line above the title of every page below a main screen. One line, never two (GOV.UK: a back
	 * link never sits beside a breadcrumb): the way back when another screen opened the page, else
	 * where the page sits. On a phone, or with one screen above, the second is a way back too. The
	 * page itself is left out, since its title is right under.
	 */
	let { of }: { of: TrailPage } = $props();

	const trail: readonly Place[] = $derived(TRAILS[of]);
	const parent = $derived(trail[trail.length - 1]);

	// Read once in the page: the server cannot know it, and draws the parent.
	let origin = $state.raw<Origin | null>(null);
	onMount(() => {
		origin = readOrigin();
	});

	const elsewhere = $derived.by(() => {
		if (!origin) return null;
		if (origin.left === 'export') return m.transactions_export_button();
		if (origin.pathname === trail[0].href) return null;
		const name = nameOf(origin.pathname);
		return typeof name === 'function' ? name() : null;
	});
	const deep = $derived(trail.length > 1 && !elsewhere);

	function goBack(event: MouseEvent) {
		// A new tab or window has no history to go back in: the browser follows the address.
		if (!origin || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		event.preventDefault();
		returnTo(origin);
	}

	const withoutHash = (href: string) => href.split('#')[0];
	const openedBy = (place: Place) =>
		origin !== null && withoutHash(origin.href) === withoutHash(place.href);
</script>

<div class={['flex', deep && 'lg:hidden']}>
	<BackLink
		href={origin?.href ?? parent.href}
		label={elsewhere ?? trail[0].label()}
		onclick={goBack}
	/>
</div>
{#if deep}
	<nav aria-label={m.page_trail_aria()} class="hidden lg:block">
		<ol class="-ml-2 flex items-center">
			{#each trail as place, i (place.href)}
				<li class="flex items-center">
					{#if i > 0}
						<Icon name="chevron-right" class="size-4 shrink-0 text-zinc-400 rtl:-scale-x-100" />
					{/if}
					<!-- The addresses are the ones of `TRAILS` -->
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						use:pressable
						href={place.href}
						class="px-2 {trailLink}"
						onclick={openedBy(place) ? goBack : undefined}
					>
						{place.label()}
					</a>
					<!-- eslint-enable svelte/no-navigation-without-resolve -->
				</li>
			{/each}
		</ol>
	</nav>
{/if}

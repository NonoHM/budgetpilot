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
	 * trail ends with the page itself, as plain text (NN/g, Visa, the European Commission).
	 */
	let { of }: { of: TrailPage } = $props();

	const trail: readonly Place[] = $derived(TRAILS[of]);
	const parent = $derived(trail[trail.length - 1]);

	/** A tab goes by the name of its screen. */
	const above = $derived(parent.href.startsWith(`${trail[0].href}?`) ? trail[0] : parent);

	// Read once in the page: the server cannot know it, and draws the parent.
	let origin = $state.raw<Origin | null>(null);
	onMount(() => {
		origin = readOrigin();
	});

	const elsewhere = $derived.by(() => {
		if (!origin) return null;
		if (origin.left === 'export') return m.page_trail_export();
		if (origin.pathname === trail[0].href) return null;
		const name = nameOf(origin.pathname);
		return typeof name === 'function' ? name() : null;
	});
	const deep = $derived(trail.length > 1 && !elsewhere);
	const here = $derived.by(() => {
		const name = nameOf(of);
		return typeof name === 'function' ? name() : null;
	});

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
		label={elsewhere ?? above.label()}
		onclick={goBack}
	/>
</div>
{#snippet separator()}
	<Icon name="chevron-right" class="size-4 shrink-0 text-zinc-400 rtl:-scale-x-100" />
{/snippet}

{#if deep}
	<nav aria-label={m.page_trail_aria()} class="hidden lg:block">
		<ol class="-ml-2 flex items-center">
			{#each trail as place, i (place.href)}
				<li class="flex items-center">
					{#if i > 0}{@render separator()}{/if}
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
			<li class="flex items-center">
				{@render separator()}
				<span aria-current="page" class="px-2 text-sm font-medium text-zinc-950">{here}</span>
			</li>
		</ol>
	</nav>
{/if}

<script lang="ts">
	import { untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { deserialize } from '$app/forms';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import BrandSymbol from '$lib/components/ui/BrandSymbol.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import FileDropZone from '$lib/components/ui/FileDropZone.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import OptionTiles from '$lib/components/ui/OptionTiles.svelte';
	import SettingRow from '$lib/components/ui/SettingRow.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import { easeIn, MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { dataUrl, logoFromFile } from '$lib/pdf/logoFile';
	import {
		PDF_ACCENTS,
		PDF_FACES,
		PDF_GROUNDS,
		PDF_LOGOS,
		PDF_MOTIFS,
		type PdfFace,
		type PdfGround,
		type PdfLogo,
		type PdfMotif as Motif,
		type PdfStyle
	} from '$lib/pdf/style';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import PdfMotif from './PdfMotif.svelte';
	import PdfPreview, { printFont } from './PdfPreview.svelte';

	/** The look of the PDFs, a member's or everyone's start (#1722), saved on each change. */
	let {
		start,
		startLogo,
		chosen,
		ownLogo,
		back,
		forEveryone = false,
		closed
	}: {
		/** What « default » goes back to: BudgetPilot's look, or the administrator's. */
		start: PdfStyle;
		startLogo: string | null;
		chosen: PdfStyle | null;
		ownLogo: string | null;
		back: { href: string; label: string };
		forEveryone?: boolean;
		/** Why nothing can be changed here, when that is so. */
		closed?: string;
	} = $props();

	let style = $state(untrack(() => ({ ...(chosen ?? start) })));
	let ownPicture = $state(untrack(() => ownLogo));
	let changed = $state(untrack(() => chosen !== null));

	const drawnLogo = $derived.by(() => {
		if (style.logo === 'none') return null;
		return style.logo === 'own' && ownPicture ? ownPicture : startLogo;
	});

	const FACES: Record<PdfFace, string> = {
		budgetpilot: 'BudgetPilot',
		geist: m.pdf_style_face_neutral(),
		serif: m.pdf_style_face_classic(),
		mono: m.pdf_style_face_mono()
	};
	const GROUNDS: Record<PdfGround, string> = {
		ink: m.pdf_style_ground_ink(),
		paper: m.pdf_style_ground_paper()
	};
	const MOTIFS: Record<Motif, string> = {
		ribbon: m.pdf_style_motif_ribbon(),
		weave: m.pdf_style_motif_weave(),
		none: m.pdf_style_none()
	};
	const LOGOS: Record<PdfLogo, string> = {
		default: untrack(() => startLogo) === 'budgetpilot' ? 'BudgetPilot' : m.pdf_style_logo_shared(),
		own: m.pdf_style_logo_own(),
		none: m.pdf_style_none()
	};
	const ACCENTS: Record<(typeof PDF_ACCENTS)[number], string> = {
		'#a3e635': m.pdf_style_color_lime(),
		'#38bdf8': m.pdf_style_color_sky(),
		'#8b5cf6': m.pdf_style_color_violet(),
		'#f59e0b': m.pdf_style_color_amber(),
		'#a1a1aa': m.pdf_style_color_grey()
	};
	const list = <T extends string>(ids: readonly T[], names: Record<T, string>) =>
		ids.map((value) => ({ value, label: names[value] }));
	const custom = $derived(!(PDF_ACCENTS as readonly string[]).includes(style.accent));

	const saved = createFlash();
	let failure = $state<string | null>(null);
	interface Look {
		style: PdfStyle;
		ownPicture: string | null;
		changed: boolean;
	}
	const shown = (): Look => ({ style: { ...style }, ownPicture, changed });
	/** What the server holds, which the screen goes back to when a change is refused. */
	let stored = untrack(shown);

	/** A change on its way, with the whole look it leaves, as it was when it was asked for. */
	type Write = { look: Look } & ({ action: 'save' | 'reset' } | { action: 'logo'; png: Blob });
	// One at a time, in order: two answered out of order would keep the older choice.
	let queue: Write[] = [];
	let sending = false;

	/** The refusal to show, or null once it is stored. */
	async function post(action: 'save' | 'logo' | 'reset', body: FormData): Promise<string | null> {
		try {
			const response = await fetch(`?/${action}`, {
				method: 'POST',
				signal: AbortSignal.timeout(30_000),
				headers: { 'x-sveltekit-action': 'true' },
				body
			});
			const result = deserialize(await response.text());
			if (result.type === 'success') return null;
			// The session ended: the page says so better than a sentence here.
			if (result.type === 'redirect') location.reload();
			const said = result.type === 'failure' ? result.data?.pdfStyleError : undefined;
			return typeof said === 'string' ? said : m.pdf_style_error();
		} catch {
			return m.pdf_style_error();
		}
	}

	function bodyOf(write: Write): FormData {
		const body = new FormData();
		if (write.action === 'logo') body.set('logo', write.png, 'logo.png');
		if (write.action === 'save') {
			const { style: sent } = write.look;
			for (const name of ['face', 'ground', 'motif', 'accent', 'logo'] as const)
				body.set(name, sent[name]);
			for (const name of ['totals', 'categories'] as const) if (sent[name]) body.set(name, 'on');
		}
		return body;
	}

	async function send(write: Write): Promise<void> {
		// Choices made one after the other leave together, once.
		if (write.action === 'save' && queue.at(-1)?.action === 'save') queue.pop();
		queue.push(write);
		if (sending) return;
		sending = true;
		for (let next = queue.shift(); next; next = queue.shift()) {
			failure = await post(next.action, bodyOf(next));
			if (failure === null) {
				stored = next.look;
				if (!queue.length) saved.show();
			} else {
				// What waits was built on the refused change: it goes too, and the screen says so.
				queue = [];
				({ ownPicture, changed } = stored);
				style = { ...stored.style };
			}
		}
		sending = false;
	}

	/** The tile of a logo of one's own is pressed, and its picture not given yet. */
	let picking = $state(false);

	function choose(change: Partial<PdfStyle>): void {
		picking = change.logo === 'own' && !ownPicture;
		if (picking) return;
		if (
			Object.entries({ ...style, ...change }).every(
				([key, to]) => style[key as keyof PdfStyle] === to
			)
		)
			return;
		Object.assign(style, change);
		changed = true;
		void send({ action: 'save', look: shown() });
	}

	let files = $state<FileList>();
	$effect(() => {
		const file = files?.[0];
		if (file) untrack(() => void upload(file));
	});

	async function upload(file: File): Promise<void> {
		failure = null;
		const png = await logoFromFile(file);
		files = undefined;
		if (!png) {
			failure = m.pdf_style_logo_error();
			return;
		}
		ownPicture = await dataUrl(png);
		style.logo = 'own';
		changed = true;
		picking = false;
		await send({ action: 'logo', png, look: shown() });
	}

	function reset(): void {
		style = { ...start };
		ownPicture = null;
		changed = false;
		picking = false;
		void send({ action: 'reset', look: shown() });
	}
</script>

<main class={pageShell}>
	<section class="mx-auto max-w-5xl space-y-4">
		<BackLink {...back} />
		<div class="flex min-h-8 items-center gap-3">
			<h1 class={pageTitle}>{m.pdf_style_title()}</h1>
			{#if forEveryone}
				<span class="-ml-3"><InfoTip text={m.pdf_style_everyone_info()} /></span>
			{/if}
			{#if saved.on}
				<span
					class="flex items-center gap-1 text-sm text-emerald-700"
					aria-hidden="true"
					out:fade={{ duration: motionDuration(MOTION.popoverOutMs), easing: easeIn }}
				>
					<Icon name="check" draw />{m.common_saved()}
				</span>
			{/if}
		</div>
		<p role="status" class="sr-only">{saved.on ? m.common_saved() : ''}</p>
		{#if closed}<p class="text-sm text-zinc-600">{closed}</p>{/if}

		<div
			class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,27rem)]"
		>
			<!-- First on a phone, where it stays in sight: each choice below shows here. -->
			<div
				class="z-10 max-lg:-mx-1 max-lg:-mt-3 max-lg:bg-zinc-50 max-lg:px-1 max-lg:pt-3 max-lg:pb-2 lg:order-last [@media(min-height:36rem)]:sticky [@media(min-height:36rem)]:top-0 [@media(min-height:36rem)]:self-start lg:[@media(min-height:36rem)]:top-8"
			>
				<div
					class="aspect-[595/330] overflow-hidden rounded-lg border border-zinc-200 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.28)] lg:aspect-auto"
				>
					<PdfPreview {style} logo={drawnLogo} />
				</div>
			</div>

			<div class="min-w-0 space-y-4">
				{#if failure}<AlertBanner variant="error" size="sm">{failure}</AlertBanner>{/if}
				<fieldset disabled={closed !== undefined} class="{cardBase} min-w-0 space-y-6 p-5">
					<legend class="sr-only">{m.pdf_style_title()}</legend>
					<OptionTiles
						legend={m.pdf_style_face()}
						name="face"
						options={list(PDF_FACES, FACES)}
						value={style.face}
						onchange={(face) => choose({ face })}
						class="grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
					>
						{#snippet picture(face)}
							<svg viewBox="0 0 72 40" class="h-10 fill-current text-zinc-950">
								<text
									x="36"
									y="30"
									text-anchor="middle"
									font-size="28"
									font-family={printFont(face, 'title')}
								>
									Agi
								</text>
							</svg>
						{/snippet}
					</OptionTiles>

					<OptionTiles
						legend={m.pdf_style_ground()}
						name="ground"
						options={list(PDF_GROUNDS, GROUNDS)}
						value={style.ground}
						onchange={(ground) => choose({ ground })}
						class="grid-cols-2"
					>
						{#snippet picture(ground)}
							<svg viewBox="0 0 56 40" class="h-10">
								<rect
									x="0.5"
									y="0.5"
									width="55"
									height="39"
									rx="4"
									fill="#ffffff"
									stroke="#d4d4d8"
								/>
								{#if ground === 'ink'}<path
										d="M0.5 20V4.5a4 4 0 0 1 4-4h47a4 4 0 0 1 4 4V20Z"
										fill="#09090b"
									/>{/if}
								<path
									d="M7 13h16"
									stroke={ground === 'ink' ? '#fafafa' : '#09090b'}
									stroke-width="3"
									stroke-linecap="round"
								/>
								<path
									d="M7 27h42M7 33h28"
									stroke="#d4d4d8"
									stroke-width="2"
									stroke-linecap="round"
								/>
							</svg>
						{/snippet}
					</OptionTiles>

					<OptionTiles
						legend={m.pdf_style_motif()}
						name="motif"
						options={list(PDF_MOTIFS, MOTIFS)}
						value={style.motif}
						onchange={(motif) => choose({ motif })}
					>
						{#snippet picture(motif)}
							<PdfMotif {motif} ground={style.ground} accent={style.accent} />
						{/snippet}
					</OptionTiles>

					<fieldset class="min-w-0">
						<legend class="mb-1 text-sm font-medium text-zinc-900">{m.pdf_style_color()}</legend>
						<div class="-mx-1.5 grid max-w-66 grid-cols-6">
							{#each PDF_ACCENTS as accent (accent)}
								<label
									class="flex h-11 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-zinc-900"
								>
									<input
										type="radio"
										name="accent"
										value={accent}
										aria-label={ACCENTS[accent]}
										checked={style.accent === accent}
										onchange={() => choose({ accent })}
										class="sr-only"
									/>
									{@render dot(accent, style.accent === accent)}
								</label>
							{/each}
							<label
								class="relative flex h-11 cursor-pointer items-center justify-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-zinc-900"
							>
								<!-- `change` and not `input`: one save when the picker closes, not one per shade. -->
								<input
									type="color"
									value={style.accent}
									aria-label={m.pdf_style_color_other()}
									onchange={(event) => choose({ accent: event.currentTarget.value.toLowerCase() })}
									class="absolute inset-0 size-full cursor-pointer opacity-0"
								/>
								{#if custom}
									{@render dot(style.accent, true)}
								{:else}
									<span
										class="flex size-7 items-center justify-center rounded-full border border-dashed border-zinc-400 text-zinc-600"
									>
										<Icon name="add" />
									</span>
								{/if}
							</label>
						</div>
					</fieldset>

					<div class="space-y-3">
						<OptionTiles
							legend={m.pdf_style_logo()}
							name="logo"
							options={list(PDF_LOGOS, LOGOS)}
							value={picking ? 'own' : style.logo}
							onchange={(logo) => choose({ logo })}
						>
							{#snippet picture(logo)}
								{@const address =
									logo === 'default' ? startLogo : logo === 'own' ? ownPicture : null}
								{#if address === 'budgetpilot'}
									<BrandSymbol />
								{:else if address}
									<img
										src={address}
										alt=""
										class="max-h-10 max-w-full rounded bg-[#fff] object-contain p-0.5"
									/>
								{:else if logo === 'own'}
									<Icon name="image" class="h-5 w-5 text-zinc-500" />
								{:else}
									<span class="h-px w-6 bg-zinc-400"></span>
								{/if}
							{/snippet}
						</OptionTiles>
						{#if picking}
							<FileDropZone
								name="logoFile"
								accept="image/*"
								chooseLabel={m.pdf_style_logo_choose()}
								noFileLabel={m.pdf_style_logo_hint()}
								bind:files
							/>
						{:else if style.logo === 'own'}
							<Button variant="secondary" size="sm" onclick={() => (picking = true)}>
								{m.pdf_style_logo_replace()}
							</Button>
						{/if}
					</div>

					<fieldset class="min-w-0">
						<legend class="text-sm font-medium text-zinc-900">{m.pdf_style_parts()}</legend>
						<div class="divide-y divide-zinc-100">
							<SettingRow id="pdf-totals" label={m.pdf_style_totals()}>
								{#snippet control()}
									<Switch
										id="pdf-totals"
										checked={style.totals}
										disabled={closed !== undefined}
										ariaLabel={m.pdf_style_totals()}
										onchange={(totals) => choose({ totals })}
									/>
								{/snippet}
							</SettingRow>
							<SettingRow id="pdf-categories" label={m.export_pdf_by_category()}>
								{#snippet control()}
									<Switch
										id="pdf-categories"
										checked={style.categories}
										disabled={closed !== undefined}
										ariaLabel={m.export_pdf_by_category()}
										onchange={(categories) => choose({ categories })}
									/>
								{/snippet}
							</SettingRow>
						</div>
					</fieldset>
				</fieldset>
				{#if changed && !closed}
					<Button variant="secondary" class="max-lg:h-11 max-lg:w-full" onclick={reset}>
						{m.pdf_style_reset()}
					</Button>
				{/if}
			</div>
		</div>
	</section>
</main>

{#snippet dot(color: string, on: boolean)}
	<svg viewBox="0 0 28 28" class="size-7" aria-hidden="true">
		<circle
			cx="14"
			cy="14"
			r={on ? 9 : 13}
			fill={color}
			class="transition-[r] duration-150 ease-out"
		/>
		<circle
			cx="14"
			cy="14"
			r="13"
			fill="none"
			stroke-width="2"
			class={on ? 'stroke-zinc-900' : 'stroke-transparent'}
		/>
	</svg>
{/snippet}

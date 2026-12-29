<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { deserialize } from '$app/forms';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import BrandSymbol from '$lib/components/ui/BrandSymbol.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import FileDropZone from '$lib/components/ui/FileDropZone.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import OptionTiles from '$lib/components/ui/OptionTiles.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import SettingRow from '$lib/components/ui/SettingRow.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import { easeIn, MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { fontFromFiles, type FontRefusal } from '$lib/pdf/fontFile';
	import { dataUrl, logoFromFile } from '$lib/pdf/logoFile';
	import {
		cleanPdfText,
		headColors,
		MAX_PDF_FOOTER,
		MAX_PDF_TITLE,
		PDF_ACCENTS,
		PDF_FACE_CHOICES,
		PDF_GROUNDS,
		PDF_LOGO_SIZES,
		PDF_LOGOS,
		PDF_MOTIFS,
		type PdfFace,
		type PdfGround,
		type PdfLogo,
		type PdfLogoSize,
		type PdfMotif as Motif,
		type PdfStyle
	} from '$lib/pdf/style';
	import { cardBase, inputBase, pageShell, pageTitle } from '$lib/styles';
	import PdfMotif from './PdfMotif.svelte';
	import PdfPreview, { printFont } from './PdfPreview.svelte';

	/** The look of the PDFs, a member's or everyone's start (#1722), saved on each change. */
	let {
		start,
		startLogo,
		startFont = null,
		chosen,
		ownLogo,
		ownFont = null,
		back,
		forEveryone = false,
		closed
	}: {
		/** What « default » goes back to: BudgetPilot's look, or the administrator's. */
		start: PdfStyle;
		startLogo: string | null;
		/** Fonts as base64 (`drawnFont.ts`): the administrator's, then one's own. */
		startFont?: string | null;
		chosen: PdfStyle | null;
		ownLogo: string | null;
		ownFont?: string | null;
		back: { href: string; label: string };
		forEveryone?: boolean;
		/** Why nothing can be changed here, when that is so. */
		closed?: string;
	} = $props();

	let style = $state(untrack(() => ({ ...(chosen ?? start) })));
	let ownPicture = $state(untrack(() => ownLogo));
	let ownLetters = $state(untrack(() => ownFont));
	let changed = $state(untrack(() => chosen !== null));
	const drawnFont = $derived(ownLetters ?? startFont);

	const drawnLogo = $derived.by(() => {
		if (style.logo === 'none') return null;
		return style.logo === 'own' && ownPicture ? ownPicture : startLogo;
	});

	const FACES: Record<PdfFace, string> = {
		budgetpilot: 'BudgetPilot',
		geist: m.pdf_style_face_neutral(),
		rounded: m.pdf_style_face_rounded(),
		narrow: m.pdf_style_face_narrow(),
		serif: m.pdf_style_face_classic(),
		mono: m.pdf_style_face_mono(),
		own: m.pdf_style_face_own()
	};
	const GROUNDS: Record<PdfGround, string> = {
		ink: m.pdf_style_ground_ink(),
		paper: m.pdf_style_ground_paper(),
		accent: m.pdf_style_ground_accent()
	};
	const MOTIFS: Record<Motif, string> = {
		ribbon: m.pdf_style_motif_ribbon(),
		weave: m.pdf_style_motif_weave(),
		relief: m.pdf_style_motif_relief(),
		none: m.pdf_style_none()
	};
	const LOGOS: Record<PdfLogo, string> = {
		default: untrack(() => startLogo) === 'budgetpilot' ? 'BudgetPilot' : m.pdf_style_logo_shared(),
		own: m.pdf_style_logo_own(),
		none: m.pdf_style_none()
	};
	const LOGO_SIZES: Record<PdfLogoSize, string> = {
		small: m.pdf_style_logo_small(),
		medium: m.pdf_style_logo_medium(),
		large: m.pdf_style_logo_large()
	};
	const ACCENTS: Record<string, string> = {
		'#a3e635': m.pdf_style_color_lime(),
		'#38bdf8': m.pdf_style_color_sky(),
		'#8b5cf6': m.pdf_style_color_violet(),
		'#f59e0b': m.pdf_style_color_amber(),
		'#a1a1aa': m.pdf_style_color_grey()
	};
	const list = <T extends string>(ids: readonly T[], names: Record<T, string>) =>
		ids.map((value) => ({ value, label: names[value] }));
	const custom = $derived(!(PDF_ACCENTS as readonly string[]).includes(style.accent));

	/** Each block of the page, folded but for one: what is chosen in it stays in sight. */
	type Block = 'fonts' | 'head' | 'color' | 'logo' | 'texts' | 'parts';
	let open = $state<Block | null>('fonts');
	const rows: Partial<Record<Block, HTMLElement>> = {};
	/** The heading pressed stays where it was pressed, though the block above it folds. */
	async function unfold(id: Block): Promise<void> {
		const before = rows[id]!.getBoundingClientRect().top;
		open = open === id ? null : id;
		await tick();
		scrollBy({ top: rows[id]!.getBoundingClientRect().top - before, behavior: 'instant' });
	}
	const parts = $derived(
		(
			[
				['totals', m.pdf_style_totals()],
				['categories', m.export_pdf_by_category()],
				['bars', m.pdf_style_bars()],
				['accounts', m.pdf_style_accounts()],
				['date', m.pdf_style_date()]
			] as const
		).filter(([part]) => part !== 'bars' || style.categories)
	);
	const kept = $derived(parts.filter(([part]) => style[part]).length);
	const chosenIn = $derived<Record<Block, string>>({
		fonts: [...new Set([FACES[style.titleFace], FACES[style.face]])].join(' · '),
		head: `${GROUNDS[style.ground]} · ${MOTIFS[style.motif]}`,
		color: ACCENTS[style.accent] ?? style.accent.toUpperCase(),
		logo: LOGOS[style.logo],
		texts: style.title || m.nav_transactions(),
		parts:
			kept === parts.length
				? m.pdf_style_parts_all()
				: m.pdf_style_parts_some({ count: kept, total: parts.length })
	});

	/** As they are typed. They are saved when the field is left. */
	let typed = $state(untrack(() => ({ title: style.title, footer: style.footer })));
	const TEXTS = [
		{
			key: 'title',
			label: m.pdf_style_title_text(),
			empty: m.nav_transactions(),
			max: MAX_PDF_TITLE
		},
		{ key: 'footer', label: m.pdf_style_footer_text(), empty: 'BudgetPilot', max: MAX_PDF_FOOTER }
	] as const;
	let inFooter = $state(false);
	/** On a phone the preview is a window on the page: it goes to what is being changed. */
	const shownPart = $derived.by(() => {
		if (open === 'parts') return 'max-lg:-translate-y-[25%]';
		return open === 'texts' && inFooter ? 'max-lg:-translate-y-[60.8%]' : '';
	});

	const saved = createFlash();
	let failure = $state<string | null>(null);
	interface Look {
		style: PdfStyle;
		ownPicture: string | null;
		ownLetters: string | null;
		changed: boolean;
	}
	const shown = (): Look => ({ style: { ...style }, ownPicture, ownLetters, changed });
	/** What the server holds, which the screen goes back to when a change is refused. */
	let stored = untrack(shown);

	/** A change on its way, with the whole look it leaves, as it was when it was asked for. */
	interface Write {
		look: Look;
		action: 'save' | 'reset';
		/** Sent with the look that turns it on. */
		file?: { name: 'logo' | 'font'; body: Blob };
	}
	// One at a time, in order: two answered out of order would keep the older choice.
	let queue: Write[] = [];
	let sending = false;
	/** An answer was lost: which files the server holds is not known until a save says so. */
	let unsure = false;

	/** The refusal to show, or null once it is stored. */
	async function post(action: Write['action'], body: FormData): Promise<string | null> {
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
			unsure = true;
			return m.pdf_style_error();
		}
	}

	const blobOf = (base64: string) =>
		new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))]);

	function bodyOf(write: Write): FormData {
		const body = new FormData();
		const { look } = write;
		if (unsure && write.action === 'save') {
			if (look.ownPicture) body.set('logo', blobOf(look.ownPicture.split(',')[1]), 'logo');
			if (look.ownLetters) body.set('font', blobOf(look.ownLetters), 'font');
		}
		if (write.file) body.set(write.file.name, write.file.body, write.file.name);
		if (write.action === 'save') body.set('style', JSON.stringify(write.look.style));
		return body;
	}

	async function send(write: Write): Promise<void> {
		// Choices made one after the other leave together, once.
		const waiting = queue.at(-1);
		// But for a file that waits: it is sent with its own look.
		if (write.action === 'save' && waiting?.action === 'save' && !waiting.file) queue.pop();
		queue.push(write);
		if (sending) return;
		sending = true;
		for (let next = queue.shift(); next; next = queue.shift()) {
			failure = await post(next.action, bodyOf(next));
			if (failure === null) {
				stored = next.look;
				unsure = false;
				if (!queue.length) saved.show();
			} else {
				// What waits was built on the refused change: it goes too, and the screen says so.
				queue = [];
				({ ownPicture, ownLetters, changed } = stored);
				// But for a text still being typed, which was in no write.
				for (const { key } of TEXTS) if (typed[key] === style[key]) typed[key] = stored.style[key];
				style = { ...stored.style };
			}
		}
		sending = false;
	}

	/** The tile of a file of one's own is pressed, and the file not given yet. */
	let picking = $state<'logo' | 'titleFace' | 'face' | null>(null);

	function choose(change: Partial<PdfStyle>): void {
		if (change.logo === 'own' && !ownPicture) picking = 'logo';
		else if (change.titleFace === 'own' && !drawnFont) picking = 'titleFace';
		else if (change.face === 'own' && !drawnFont) picking = 'face';
		else picking = null;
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
		const given = files?.length ? [...files] : null;
		if (given) untrack(() => void (picking === 'logo' ? uploadLogo(given[0]) : uploadFont(given)));
	});

	async function uploadLogo(file: File): Promise<void> {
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
		picking = null;
		await send({ action: 'save', look: shown(), file: { name: 'logo', body: png } });
	}

	const REFUSED: Record<FontRefusal, () => string> = {
		unreadable: m.pdf_style_font_error,
		protected: m.pdf_style_font_protected,
		letters: m.pdf_style_font_letters,
		heavy: m.pdf_style_font_heavy
	};
	/** Reading a font can take a second or two on a phone. */
	let reading = $state(false);

	async function uploadFont(given: File[]): Promise<void> {
		const use = picking === 'face' ? 'face' : 'titleFace';
		failure = null;
		reading = true;
		const font = await fontFromFiles(given);
		reading = false;
		files = undefined;
		if (typeof font === 'string') {
			failure = REFUSED[font]();
			return;
		}
		const body = new Blob([font]);
		ownLetters = (await dataUrl(body)).split(',')[1];
		style[use] = 'own';
		changed = true;
		picking = null;
		await send({ action: 'save', look: shown(), file: { name: 'font', body } });
	}

	function reset(): void {
		style = { ...start };
		typed = { title: start.title, footer: start.footer };
		ownPicture = null;
		ownLetters = null;
		changed = false;
		picking = null;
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
					<PdfPreview
						style={{ ...style, ...typed }}
						logo={drawnLogo}
						font={drawnFont}
						class="transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none {shownPart}"
					/>
				</div>
			</div>

			<div class="min-w-0 space-y-4">
				{#if failure}<AlertBanner variant="error" size="sm">{failure}</AlertBanner>{/if}
				<fieldset disabled={closed !== undefined} class="{cardBase} min-w-0 p-1.5">
					<legend class="sr-only">{m.pdf_style_title()}</legend>
					<div class="divide-y divide-zinc-100 [overflow-anchor:none]">
						{@render block('fonts', m.pdf_style_fonts(), fonts)}
						{@render block('head', m.pdf_style_ground(), header)}
						{@render block('color', m.pdf_style_color(), colors)}
						{@render block('logo', m.pdf_style_logo(), logos)}
						{@render block('texts', m.pdf_style_texts(), texts)}
						{@render block('parts', m.pdf_style_parts(), content)}
					</div>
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

<!-- No duration: a fold is pressed often and answers at once, as every other one of the app. -->
{#snippet block(id: Block, label: string, inside: Snippet)}
	<div class="py-0.5" bind:this={rows[id]}>
		<Collapsible {label} value={chosenIn[id]} open={open === id} ontoggle={() => void unfold(id)}>
			<div class="space-y-5 px-3 pt-1 pb-4">{@render inside()}</div>
		</Collapsible>
	</div>
{/snippet}

{#snippet letters(face: PdfFace, use: 'title' | 'text')}
	{#if face === 'own' && !drawnFont}
		<Icon name="upload" class="h-5 w-5 text-zinc-500" />
	{:else}
		<svg viewBox="0 0 72 40" class="h-10 fill-current text-zinc-950">
			<text x="36" y="30" text-anchor="middle" font-size="28" font-family={printFont(face, use)}>
				Agi
			</text>
		</svg>
	{/if}
{/snippet}

{#snippet ownFontOf(use: 'titleFace' | 'face')}
	{#if picking === use}
		<div aria-busy={reading}>
			<FileDropZone
				name="{use}File"
				accept=".ttf,.otf,.woff,.woff2"
				multiple
				chooseLabel={reading ? m.pdf_style_font_reading() : m.pdf_style_font_choose()}
				noFileLabel={m.pdf_style_font_hint()}
				bind:files
			/>
		</div>
	{:else if style[use] === 'own'}
		<Button variant="secondary" size="sm" onclick={() => (picking = use)}>
			{m.pdf_style_font_replace()}
		</Button>
	{/if}
{/snippet}

{#snippet fonts()}
	<div class="space-y-3">
		<OptionTiles
			legend={m.pdf_style_title_face()}
			name="titleFace"
			options={list(PDF_FACE_CHOICES, FACES)}
			wideLast
			value={picking === 'titleFace' ? 'own' : style.titleFace}
			onchange={(titleFace) => choose({ titleFace })}
		>
			{#snippet picture(face)}{@render letters(face, 'title')}{/snippet}
		</OptionTiles>
		{@render ownFontOf('titleFace')}
	</div>
	<div class="space-y-3">
		<OptionTiles
			legend={m.pdf_style_face()}
			name="face"
			options={list(PDF_FACE_CHOICES, FACES)}
			wideLast
			value={picking === 'face' ? 'own' : style.face}
			onchange={(face) => choose({ face })}
		>
			{#snippet picture(face)}{@render letters(face, 'text')}{/snippet}
		</OptionTiles>
		{@render ownFontOf('face')}
	</div>
{/snippet}

{#snippet header()}
	<OptionTiles
		legend={m.pdf_style_ground_label()}
		name="ground"
		options={list(PDF_GROUNDS, GROUNDS)}
		value={style.ground}
		onchange={(ground) => choose({ ground })}
		class="grid-cols-3"
	>
		{#snippet picture(ground)}
			<svg viewBox="0 0 56 40" class="h-10">
				<rect x="0.5" y="0.5" width="55" height="39" rx="4" fill="#ffffff" stroke="#d4d4d8" />
				{#if ground !== 'paper'}<path
						d="M0.5 20V4.5a4 4 0 0 1 4-4h47a4 4 0 0 1 4 4V20Z"
						fill={headColors(ground, style.accent).ground}
					/>{/if}
				<path
					d="M7 13h16"
					stroke={headColors(ground, style.accent).ink}
					stroke-width="3"
					stroke-linecap="round"
				/>
				<path d="M7 27h42M7 33h28" stroke="#d4d4d8" stroke-width="2" stroke-linecap="round" />
			</svg>
		{/snippet}
	</OptionTiles>

	<OptionTiles
		legend={m.pdf_style_motif()}
		name="motif"
		options={list(PDF_MOTIFS, MOTIFS)}
		value={style.motif}
		onchange={(motif) => choose({ motif })}
		class="grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
	>
		{#snippet picture(motif)}
			<PdfMotif {motif} ground={style.ground} accent={style.accent} />
		{/snippet}
	</OptionTiles>
{/snippet}

{#snippet colors()}
	<fieldset class="min-w-0">
		<legend class="sr-only">{m.pdf_style_color()}</legend>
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
{/snippet}

{#snippet logos()}
	<div class="space-y-3">
		<OptionTiles
			legend={m.pdf_style_logo()}
			legendHidden
			name="logo"
			options={list(PDF_LOGOS, LOGOS)}
			value={picking === 'logo' ? 'own' : style.logo}
			onchange={(logo) => choose({ logo })}
		>
			{#snippet picture(logo)}
				{@const address = logo === 'default' ? startLogo : logo === 'own' ? ownPicture : null}
				{#if address === 'budgetpilot'}
					<BrandSymbol />
				{:else if address}
					<!-- On what it stands on in the page, or a white logo would not show. -->
					<svg viewBox="0 0 80 40" class="h-10 max-w-full">
						<rect
							width="80"
							height="40"
							rx="6"
							fill={style.logoPlate ? '#ffffff' : headColors(style.ground, style.accent).ground}
						/>
						<image href={address} x="6" y="6" width="68" height="28" />
					</svg>
				{:else if logo === 'own'}
					<Icon name="image" class="h-5 w-5 text-zinc-500" />
				{:else}
					<span class="h-px w-6 bg-zinc-400"></span>
				{/if}
			{/snippet}
		</OptionTiles>
		{#if picking === 'logo'}
			<FileDropZone
				name="logoFile"
				accept="image/*"
				chooseLabel={m.pdf_style_logo_choose()}
				noFileLabel={m.pdf_style_logo_hint()}
				bind:files
			/>
		{:else if style.logo === 'own'}
			<Button variant="secondary" size="sm" onclick={() => (picking = 'logo')}>
				{m.pdf_style_logo_replace()}
			</Button>
		{/if}
		{#if drawnLogo && picking !== 'logo'}
			<div>
				<p class="mb-2 text-sm font-medium text-zinc-900">{m.pdf_style_logo_size()}</p>
				<SegmentedControl
					options={list(PDF_LOGO_SIZES, LOGO_SIZES)}
					value={style.logoSize}
					onValueChange={(logoSize) => choose({ logoSize: logoSize as PdfLogoSize })}
					ariaLabel={m.pdf_style_logo_size()}
				/>
			</div>
			<!-- Our own has the plate it needs, and on white paper there is nothing to stand out from. -->
			{#if drawnLogo !== 'budgetpilot' && style.ground !== 'paper'}
				{@render onOff('logoPlate', m.pdf_style_logo_plate(), m.pdf_style_logo_plate_info())}
			{/if}
		{/if}
	</div>
{/snippet}

{#snippet texts()}
	{#each TEXTS as { key, label, empty, max } (key)}
		<div>
			<label for="pdf-{key}" class="mb-1.5 block text-sm font-medium text-zinc-900">{label}</label>
			<input
				id="pdf-{key}"
				type="text"
				autocomplete="off"
				maxlength={max}
				placeholder={empty}
				bind:value={typed[key]}
				onfocus={() => (inFooter = key === 'footer')}
				onblur={() => (inFooter = false)}
				onchange={() => {
					typed[key] = cleanPdfText(typed[key]);
					choose({ [key]: typed[key] });
				}}
				class="{inputBase} w-full"
			/>
		</div>
	{/each}
{/snippet}

{#snippet content()}
	<div class="-mt-2 divide-y divide-zinc-100">
		{#each parts as [part, label] (part)}{@render onOff(part, label)}{/each}
	</div>
{/snippet}

{#snippet onOff(
	key: 'logoPlate' | 'totals' | 'categories' | 'bars' | 'accounts' | 'date',
	label: string,
	info?: string
)}
	<SettingRow id="pdf-{key}" {label} {info}>
		{#snippet control()}
			<Switch
				id="pdf-{key}"
				checked={style[key]}
				disabled={closed !== undefined}
				ariaLabel={label}
				onchange={(on) => choose({ [key]: on })}
			/>
		{/snippet}
	</SettingRow>
{/snippet}

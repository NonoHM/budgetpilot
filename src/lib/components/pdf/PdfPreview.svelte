<script lang="ts" module>
	/** The name each print font has on a page that shows this preview. */
	export const printFont = (face: PdfFace, use: Use) => `pdf-${face}-${use}`;
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatCents } from '$lib/domain/budget';
	import { formatMonthLabel, formatReadingDate } from '$lib/domain/dateFormat';
	import {
		HEAD_HEIGHT,
		MOTIF_LEFT,
		PAGE_WIDTH,
		PLAIN_HEAD_HEIGHT,
		RELIEF,
		RELIEF_MARK,
		RIBBON,
		weave
	} from '$lib/pdf/motif';
	import { charactersOf, USES, type Use } from '$lib/pdf/characters';
	import { readDrawnFont, writeTrueType } from '$lib/pdf/drawnFont';
	import { printable } from '$lib/pdf/printable';
	import { headColors, placeLogo, titleSize, type PdfFace, type PdfStyle } from '$lib/pdf/style';

	/**
	 * The first page of a PDF as the server draws it (`src/lib/server/pdf/report.ts`), with made-up
	 * figures, so a choice is seen before anything is exported.
	 */
	let {
		style,
		logo,
		font: drawnFont = null,
		class: extraClass = ''
	}: {
		style: PdfStyle;
		/** The one drawn: an image address, BudgetPilot's own, or none. */
		logo: string | null;
		/** What the face `own` is, as base64 (`drawnFont.ts`). */
		font?: string | null;
		class?: string;
	} = $props();

	const bytesOf = (base64: string) =>
		Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));

	const uid = $props.id();
	const MARGIN = 42;
	const RIGHT = PAGE_WIDTH - MARGIN;
	const PAGE_HEIGHT = 842;
	const LINES = [118, 164, 92, 140, 176, 104, 150, 128, 96, 160, 112, 146, 134, 100, 170, 122];

	const drawn = $derived(drawnFont ? readDrawnFont(bytesOf(drawnFont)) : null);
	/** As the file will write it: a sign the font lacks has a stand-in there. */
	const said = (text: string, ...uses: Use[]) =>
		printable(text, ...uses.map((use) => charactersOf({ ...style, font: drawn }, use))).text;

	const head = $derived(headColors(style.ground, style.accent));
	const plain = $derived(style.ground === 'paper' && style.motif === 'none');
	const across = $derived((style.motif === 'none' ? RIGHT : MOTIF_LEFT - 14) - MARGIN);
	const amount = (cents: number) => formatCents(cents, getLocale());
	const figures = $derived([
		{ label: m.transactions_totals_expense_label(), value: amount(-148_250), color: '#09090b' },
		{ label: m.transactions_totals_income_label(), value: `+${amount(215_000)}`, color: '#047857' }
	]);
	const categories = $derived([
		{ name: m.category_default_housing(), cents: 72_000 },
		{ name: m.category_default_food(), cents: 41_830 },
		{ name: m.category_default_leisure(), cents: 22_410 },
		{ name: m.category_default_transport(), cents: 12_010 }
	]);

	const footer = $derived(
		[style.footer || 'BudgetPilot', style.date && formatReadingDate('2026-07-31', getLocale())]
			.filter(Boolean)
			.join(' · ')
	);

	const font = (use: Use) => printFont(use === 'title' ? style.titleFace : style.face, use);

	// The shape of a picture, which decides its box, its plate and where the title starts.
	let shape = $state<{ of: string; width: number; height: number }>();
	$effect(() => {
		if (!logo || logo === 'budgetpilot') return;
		const address = logo;
		const image = new Image();
		image.onload = () => {
			const { naturalWidth: width, naturalHeight: height } = image;
			if (address === logo) shape = { of: address, width, height };
		};
		image.src = address;
	});
	const place = $derived(
		placeLogo(
			style,
			logo === 'budgetpilot'
				? { width: 129, height: 22, ours: true }
				: logo && shape?.of === logo
					? { ...shape, ours: false }
					: null
		)
	);

	const title = $derived(said(style.title || m.nav_transactions(), 'title', 'strong'));
	/** As the browser laid it out, one line until then. */
	let titleHeight = $state(41);
	const headHeight = $derived(
		Math.max(
			plain ? PLAIN_HEAD_HEIGHT : HEAD_HEIGHT,
			place.titleTop + titleHeight + 20 + (plain ? 8 : 34)
		)
	);
	const top = $derived(headHeight + 26);
	const tableTop = $derived(top + (style.totals ? 64 : 22));
	const linesTop = $derived(tableTop + (style.categories ? 142 : 0));

	/** Goes up when the face `own` is there, or is another one. */
	let fonts = $state(0);
	$effect(() => {
		if (!drawn) return;
		const font = drawn;
		const faces = USES.map(
			(use) =>
				// From its bytes and not an address: the policy lets in the fonts of the app alone.
				new FontFace(
					printFont('own', use),
					writeTrueType(font, use === 'text' ? 'regular' : 'bold').buffer
				)
		);
		for (const face of faces) document.fonts.add(face);
		void Promise.all(faces.map(({ loaded }) => loaded)).then(() => fonts++);
		return () => {
			for (const face of faces) document.fonts.delete(face);
		};
	});

	// The title gives way like the server's, which measures it at its largest first.
	let measured = $state<SVGTextElement>();
	let size = $state(34);
	$effect(() => {
		const [face, room] = [font('title'), across];
		void [title, fonts];
		const fit = () => {
			if (measured) size = titleSize(measured.getComputedTextLength() || 1, room);
		};
		fit();
		let current = true;
		void document.fonts.load(`34px "${face}"`).then(() => current && fit());
		return () => (current = false);
	});
</script>

<svg
	viewBox="0 0 {PAGE_WIDTH} {PAGE_HEIGHT}"
	class={['block w-full bg-[#fff]', extraClass]}
	role="img"
	aria-label={m.pdf_style_preview()}
>
	<defs>
		<clipPath id="{uid}-head">
			<rect width={PAGE_WIDTH} height={headHeight} />
		</clipPath>
		{#each RIBBON as { side, left, right }, index (index)}
			<linearGradient
				id="{uid}-fold-{index}"
				gradientUnits="userSpaceOnUse"
				x1={left}
				x2={(left + right) / 2}
				y1="0"
				y2="0"
			>
				<stop stop-color={head[side][1]} />
				<stop offset="1" stop-color={head[side][0]} />
			</linearGradient>
		{/each}
	</defs>

	<g clip-path="url(#{uid}-head)">
		<rect width={PAGE_WIDTH} height={headHeight} fill={head.ground} />
		<path
			class="layer"
			d={weave(headHeight)}
			fill="none"
			stroke={head.faint}
			stroke-width="0.7"
			stroke-linecap="round"
			opacity={style.motif === 'ribbon' || style.motif === 'weave' ? 1 : 0}
		/>
		<g class="layer" fill="none" stroke-linecap="round" opacity={style.motif === 'relief' ? 1 : 0}>
			{#each RELIEF as d, index (index)}
				{@const marked = index === RELIEF_MARK}
				<path {d} stroke={marked ? head.mark : head.faint} stroke-width={marked ? 1.6 : 0.8} />
			{/each}
		</g>
		<g class="layer" opacity={style.motif === 'ribbon' ? 1 : 0}>
			{#each RIBBON as { d }, index (index)}<path {d} fill="url(#{uid}-fold-{index})" />{/each}
		</g>
	</g>

	{#if place.plate}<rect {...place.plate} rx="8" fill="#fafafa" />{/if}
	{#if place.logo}
		<image
			href={logo === 'budgetpilot'
				? `/brand/logo-${place.plate || style.ground === 'paper' ? 'light' : 'dark'}.svg`
				: logo}
			{...place.logo}
		/>
	{/if}

	<text bind:this={measured} visibility="hidden" font-size="34" font-family={font('title')}>
		{title}
	</text>
	<!-- HTML, since an SVG text takes no second line. Sizes as attributes: the policy has no styles. -->
	<foreignObject
		x={MARGIN}
		y={place.titleTop}
		width={across}
		height="260"
		font-size={size}
		font-family={font('title')}
		color={head.ink}
	>
		<div class="leading-[normal] wrap-anywhere" bind:offsetHeight={titleHeight}>{title}</div>
	</foreignObject>
	<text
		x={MARGIN}
		y={place.titleTop + titleHeight + 16}
		font-size="10.5"
		font-family={font('text')}
		fill={head.muted}
	>
		{said(formatMonthLabel('2026-07', getLocale()), 'text')}
	</text>

	{#if style.totals}
		{#each figures as { label, value, color }, index (label)}
			{@const x = MARGIN + (index * (RIGHT - MARGIN)) / 2}
			<text {x} y={top + 9} font-size="9" font-family={font('text')} fill="#52525b">
				{said(label, 'text')}
			</text>
			<text {x} y={top + 30} font-size="18" font-family={font('strong')} fill={color}>
				{said(value, 'strong')}
			</text>
		{/each}
	{/if}

	{#if style.categories}
		<text x={MARGIN} y={tableTop + 13} font-size="14" font-family={font('title')} fill="#09090b">
			{said(m.export_pdf_by_category(), 'title')}
		</text>
		{#each categories as { name, cents }, index (name)}
			{@const y = tableTop + 28 + index * 21}
			<path d="M{MARGIN} {y}H{RIGHT}" stroke="#d4d4d8" stroke-width="0.5" />
			<text x={MARGIN} y={y + 13.5} font-size="8.5" font-family={font('text')} fill="#09090b">
				{said(name, 'text')}
			</text>
			<rect
				x="195"
				y={y + 7.5}
				height="6"
				width={(148 * cents) / categories[0].cents}
				fill={style.accent}
				class="layer"
				opacity={style.bars ? 1 : 0}
			/>
			<text
				x="440"
				y={y + 13.5}
				text-anchor="end"
				font-size="8.5"
				font-family={font('text')}
				fill="#09090b"
			>
				{said(amount(-cents), 'text')}
			</text>
		{/each}
	{/if}

	<text x={MARGIN} y={linesTop + 13} font-size="14" font-family={font('title')} fill="#09090b">
		{said(m.reports_top_categories_count_many({ count: 32 }), 'title')}
	</text>
	<!-- The lines as strokes: at this size their words would only be noise. -->
	{#each LINES as width, index (index)}
		{@const y = linesTop + 28 + index * 21}
		{#if y < PAGE_HEIGHT - 80}
			<path d="M{MARGIN} {y}H{RIGHT}" stroke="#d4d4d8" stroke-width="0.5" />
			<path
				d="M{MARGIN + 2} {y + 10.5}h40m18 0h{width}M{style.accounts ? 315 : 360} {y + 10.5}h{width /
					2.4}{style.accounts ? `M425 ${y + 10.5}h36` : ''}M{RIGHT - width / 4} {y + 10.5}H{RIGHT -
					2}"
				stroke="#d4d4d8"
				stroke-width="4"
				stroke-linecap="round"
			/>
		{/if}
	{/each}
	<svg x={MARGIN} y={PAGE_HEIGHT - MARGIN - 9} width={RIGHT - MARGIN - 64} height="12">
		<text y="9" font-size="8" font-family={font('text')} fill="#52525b">
			{said(footer, 'text')}
		</text>
	</svg>
	<text
		x={RIGHT}
		y={PAGE_HEIGHT - MARGIN}
		text-anchor="end"
		font-size="8"
		font-family={font('text')}
		fill="#52525b"
	>
		1 / 1
	</text>
</svg>

<style>
	/* The page answers a choice in place: colours turn, a drawing fades, nothing travels. */
	rect,
	stop,
	text,
	path {
		transition:
			fill 200ms ease,
			stroke 200ms ease,
			stop-color 200ms ease;
	}
	.layer {
		transition:
			opacity 200ms cubic-bezier(0.23, 1, 0.32, 1),
			stroke 200ms ease;
	}
	@font-face {
		font-family: 'pdf-budgetpilot-text';
		src: url('../../pdf/fonts/budgetpilot-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-budgetpilot-strong';
		src: url('../../pdf/fonts/budgetpilot-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-budgetpilot-title';
		src: url('../../pdf/fonts/budgetpilot-title.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-geist-text';
		src: url('../../pdf/fonts/geist-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-geist-strong';
		src: url('../../pdf/fonts/geist-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-geist-title';
		src: url('../../pdf/fonts/geist-title.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-rounded-text';
		src: url('../../pdf/fonts/rounded-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-rounded-strong';
		src: url('../../pdf/fonts/rounded-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-rounded-title';
		src: url('../../pdf/fonts/rounded-title.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-narrow-text';
		src: url('../../pdf/fonts/narrow-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-narrow-strong';
		src: url('../../pdf/fonts/narrow-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-narrow-title';
		src: url('../../pdf/fonts/narrow-title.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-serif-text';
		src: url('../../pdf/fonts/serif-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-serif-strong';
		src: url('../../pdf/fonts/serif-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-serif-title';
		src: url('../../pdf/fonts/serif-title.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-mono-text';
		src: url('../../pdf/fonts/mono-text.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-mono-strong';
		src: url('../../pdf/fonts/mono-strong.ttf') format('truetype');
		font-display: block;
	}
	@font-face {
		font-family: 'pdf-mono-title';
		src: url('../../pdf/fonts/mono-title.ttf') format('truetype');
		font-display: block;
	}
</style>

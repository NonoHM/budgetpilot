<script lang="ts" module>
	/** The name each print font has on a page that shows this preview. */
	export const printFont = (face: PdfFace, use: 'text' | 'strong' | 'title') =>
		`pdf-${face}-${use}`;
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatCents } from '$lib/domain/budget';
	import { formatMonthLabel } from '$lib/domain/dateFormat';
	import {
		HEAD_HEIGHT,
		MOTIF_LEFT,
		PAGE_WIDTH,
		PLAIN_HEAD_HEIGHT,
		RIBBON,
		weave
	} from '$lib/pdf/motif';
	import { accentShaded, HEAD_COLORS, LOGO_BOX, type PdfFace, type PdfStyle } from '$lib/pdf/style';

	/**
	 * The first page of a PDF as the server draws it (`src/lib/server/pdf/report.ts`), with made-up
	 * figures, so a choice is seen before anything is exported.
	 */
	let {
		style,
		logo,
		class: extraClass = ''
	}: {
		style: PdfStyle;
		/** The one drawn: an image address, BudgetPilot's own, or none. */
		logo: string | null;
		class?: string;
	} = $props();

	const uid = $props.id();
	const MARGIN = 42;
	const RIGHT = PAGE_WIDTH - MARGIN;
	const PAGE_HEIGHT = 842;
	const LINES = [118, 164, 92, 140, 176, 104, 150, 128, 96, 160, 112, 146, 134, 100, 170, 122];

	const head = $derived(HEAD_COLORS[style.ground]);
	const plain = $derived(style.ground === 'paper' && style.motif === 'none');
	const top = $derived((plain ? PLAIN_HEAD_HEIGHT : HEAD_HEIGHT) + 26);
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
	const tableTop = $derived(top + (style.totals ? 64 : 22));
	const linesTop = $derived(tableTop + (style.categories ? 142 : 0));

	const font = (use: 'text' | 'strong' | 'title') => printFont(style.face, use);

	// Its shape, for the plate that carries it on a dark head.
	let shape = $state<{ of: string; width: number; height: number }>();
	$effect(() => {
		if (!logo || logo === 'budgetpilot') return;
		const address = logo;
		const image = new Image();
		image.onload = () => {
			const { naturalWidth: width, naturalHeight: height } = image;
			const fit = Math.min(LOGO_BOX.width / width, LOGO_BOX.height / height);
			if (address === logo) shape = { of: address, width: width * fit, height: height * fit };
		};
		image.src = address;
	});
	const pad = $derived(style.ground === 'ink' ? 8 : 0);
</script>

<svg
	viewBox="0 0 {PAGE_WIDTH} {PAGE_HEIGHT}"
	class={['block w-full bg-[#fff]', extraClass]}
	role="img"
	aria-label={m.pdf_style_preview()}
>
	<defs>
		<clipPath id="{uid}-head">
			<rect width={PAGE_WIDTH} height={plain ? PLAIN_HEAD_HEIGHT : HEAD_HEIGHT} />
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
				<stop stop-color={side === 'back' ? accentShaded(style.accent) : head.shaded} />
				<stop offset="1" stop-color={side === 'back' ? style.accent : head.ink} />
			</linearGradient>
		{/each}
	</defs>

	<g clip-path="url(#{uid}-head)">
		<rect width={PAGE_WIDTH} height={HEAD_HEIGHT} fill={head.ground} />
		<path
			class="layer"
			d={weave(HEAD_HEIGHT)}
			fill="none"
			stroke={head.faint}
			stroke-width="0.7"
			stroke-linecap="round"
			opacity={style.motif === 'none' ? 0 : 1}
		/>
		<g class="layer" opacity={style.motif === 'ribbon' ? 1 : 0}>
			{#each RIBBON as { d }, index (index)}<path {d} fill="url(#{uid}-fold-{index})" />{/each}
		</g>
	</g>

	{#if logo === 'budgetpilot'}
		<image
			href="/brand/logo-{style.ground === 'ink' ? 'dark' : 'light'}.svg"
			x={MARGIN}
			y="40"
			height="22"
			width="129"
			preserveAspectRatio="xMinYMin"
		/>
	{:else if logo && shape?.of === logo}
		{#if pad}
			<rect
				x={MARGIN}
				y="28"
				width={shape.width + 2 * pad}
				height={shape.height + 2 * pad}
				rx="8"
				fill={head.ink}
			/>
		{/if}
		<image href={logo} x={MARGIN + pad} y={28 + pad} width={shape.width} height={shape.height} />
	{/if}

	<text x={MARGIN} y="134" font-size="34" font-family={font('title')} fill={head.ink}>
		{m.nav_transactions()}
	</text>
	<text x={MARGIN} y="156" font-size="10.5" font-family={font('text')} fill={head.muted}>
		{formatMonthLabel('2026-07', getLocale())}
	</text>

	{#if style.totals}
		{#each figures as { label, value, color }, index (label)}
			{@const x = MARGIN + (index * (RIGHT - MARGIN)) / 2}
			<text {x} y={top + 9} font-size="9" font-family={font('text')} fill="#52525b">{label}</text>
			<text {x} y={top + 30} font-size="18" font-family={font('strong')} fill={color}>{value}</text>
		{/each}
	{/if}

	{#if style.categories}
		<text x={MARGIN} y={tableTop + 13} font-size="14" font-family={font('title')} fill="#09090b">
			{m.export_pdf_by_category()}
		</text>
		{#each categories as { name, cents }, index (name)}
			{@const y = tableTop + 28 + index * 21}
			<path d="M{MARGIN} {y}H{RIGHT}" stroke="#d4d4d8" stroke-width="0.5" />
			<text x={MARGIN} y={y + 13.5} font-size="8.5" font-family={font('text')} fill="#09090b">
				{name}
			</text>
			<rect
				x="195"
				y={y + 7.5}
				height="6"
				width={(148 * cents) / categories[0].cents}
				fill={style.accent}
			/>
			<text
				x="440"
				y={y + 13.5}
				text-anchor="end"
				font-size="8.5"
				font-family={font('text')}
				fill="#09090b"
			>
				{amount(-cents)}
			</text>
		{/each}
	{/if}

	<text x={MARGIN} y={linesTop + 13} font-size="14" font-family={font('title')} fill="#09090b">
		{m.reports_top_categories_count_many({ count: 32 })}
	</text>
	<!-- The lines as strokes: at this size their words would only be noise. -->
	{#each LINES as width, index (index)}
		{@const y = linesTop + 28 + index * 21}
		{#if y < PAGE_HEIGHT - 80}
			<path d="M{MARGIN} {y}H{RIGHT}" stroke="#d4d4d8" stroke-width="0.5" />
			<path
				d="M{MARGIN} {y + 10.5}h42m18 0h{width}M360 {y + 10.5}h{width / 2.4}M{RIGHT -
					width / 4} {y + 10.5}H{RIGHT}"
				stroke="#d4d4d8"
				stroke-width="4"
				stroke-linecap="round"
			/>
		{/if}
	{/each}
	<text x={MARGIN} y={PAGE_HEIGHT - MARGIN} font-size="8" font-family={font('text')} fill="#52525b">
		BudgetPilot
	</text>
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

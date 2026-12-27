<script lang="ts" module>
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Bell from '@lucide/svelte/icons/bell';
	import Calendar from '@lucide/svelte/icons/calendar';
	import Camera from '@lucide/svelte/icons/camera';
	import CalendarClock from '@lucide/svelte/icons/calendar-clock';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import Copy from '@lucide/svelte/icons/copy';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Eye from '@lucide/svelte/icons/eye';
	import Image from '@lucide/svelte/icons/image';
	import House from '@lucide/svelte/icons/house';
	import FileText from '@lucide/svelte/icons/file-text';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Landmark from '@lucide/svelte/icons/landmark';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import Lock from '@lucide/svelte/icons/lock';
	import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Shapes from '@lucide/svelte/icons/shapes';
	import Unplug from '@lucide/svelte/icons/unplug';
	import Wallet from '@lucide/svelte/icons/wallet';
	import Workflow from '@lucide/svelte/icons/workflow';

	// The navigation's set comes from Lucide, one import per icon so the others never ship. A new
	// glyph is taken from there; the ones drawn below predate it. Each page's icon carries its
	// `NavSection` name.
	const LUCIDE = {
		dashboard: House,
		transactions: ArrowLeftRight,
		budgets: Wallet,
		'upcoming-bills': CalendarClock,
		reports: ChartColumn,
		'net-worth': Landmark,
		categories: Shapes,
		rules: Workflow,
		// Not `import`: its arrow into a tray reads as the export button of Transactions.
		imports: FileUp,
		alerts: Bell,
		unplug: Unplug,
		more: Ellipsis,
		calendar: Calendar,
		copy: Copy,
		'external-link': ExternalLink,
		sync: RefreshCw,
		'sidebar-close': PanelLeftClose,
		'sidebar-open': PanelLeftOpen,
		eye: Eye,
		paperclip: Paperclip,
		camera: Camera,
		image: Image,
		document: FileText,
		lock: Lock
	};

	type DrawnName =
		| 'edit'
		| 'delete'
		| 'key'
		| 'download'
		| 'chevron-left'
		| 'chevron-right'
		| 'filter'
		| 'check'
		| 'info'
		| 'computer'
		| 'phone'
		| 'unknown';
	export type IconName = DrawnName | keyof typeof LUCIDE;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	// One glyph per action, drawn once (#1295). Decorative: the control carrying it holds the name.
	// `draw` traces the check as it appears: only for a check the member has just caused.
	// `children`: a stroke added over a Lucide glyph, for the control that animates it.
	let {
		name,
		class: extraClass = 'h-4 w-4',
		draw = false,
		children
	}: { name: IconName; class?: string; draw?: boolean; children?: Snippet } = $props();
	const Glyph = $derived(name in LUCIDE ? LUCIDE[name as keyof typeof LUCIDE] : null);
</script>

{#if Glyph}
	<Glyph data-icon={name} class={extraClass} strokeWidth={1.75} aria-hidden="true">
		{@render children?.()}
	</Glyph>
{:else}
	<svg
		data-icon={name}
		class={extraClass}
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{#if name === 'edit'}
			<path d="m13.5 3.5 3 3L6 17H3v-3L13.5 3.5Z" />
		{:else if name === 'delete'}
			<path
				d="M4 6h12M8.5 6V4.5a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1V6M6.5 6l.6 9.7a1 1 0 0 0 1 .95h3.8a1 1 0 0 0 1-.95L14 6"
			/>
		{:else if name === 'key'}
			<circle cx="7" cy="13" r="3.5" />
			<path d="m9.5 10.5 7-7m-3 3 2 2m-4 0 1.5 1.5" />
		{:else if name === 'filter'}
			<path d="M3.5 4.5h13l-5 6v5l-3-1.5v-3.5l-5-6Z" />
		{:else if name === 'chevron-left'}
			<path d="m12 5-5 5 5 5" />
		{:else if name === 'chevron-right'}
			<path d="m8 5 5 5-5 5" />
		{:else if name === 'check'}
			<path
				d="m5 10.5 3.5 3.5L15 6.5"
				pathLength={draw ? 1 : undefined}
				class={draw ? 'draw-stroke' : undefined}
			/>
		{:else if name === 'info'}
			<circle cx="10" cy="10" r="6.5" />
			<path d="M10 9.5v4M10 6.75v.01" />
		{:else if name === 'computer'}
			<rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
			<path d="M7 16.5h6M10 13.5v3" />
		{:else if name === 'phone'}
			<rect x="5.5" y="2.5" width="9" height="15" rx="2" />
			<path d="M9 15h2" />
		{:else if name === 'unknown'}
			<circle cx="10" cy="10" r="7.5" />
			<path d="M8 8a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.4M10 13.7v.1" />
		{:else}
			<path
				d="M10 3.5v9m-3.5-3.5L10 12.5 13.5 9M3.5 13v2a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-2"
			/>
		{/if}
	</svg>
{/if}

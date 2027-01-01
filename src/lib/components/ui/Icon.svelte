<script lang="ts" module>
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Ban from '@lucide/svelte/icons/ban';
	import Bell from '@lucide/svelte/icons/bell';
	import Calendar from '@lucide/svelte/icons/calendar';
	import CalendarClock from '@lucide/svelte/icons/calendar-clock';
	import Camera from '@lucide/svelte/icons/camera';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import ChartPie from '@lucide/svelte/icons/chart-pie';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleExclamationPoint from '@lucide/svelte/icons/circle-exclamation-point';
	import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
	import Columns3 from '@lucide/svelte/icons/columns-3';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import Eye from '@lucide/svelte/icons/eye';
	import FileText from '@lucide/svelte/icons/file-text';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Funnel from '@lucide/svelte/icons/funnel';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import House from '@lucide/svelte/icons/house';
	import Image from '@lucide/svelte/icons/image';
	import Inbox from '@lucide/svelte/icons/inbox';
	import Info from '@lucide/svelte/icons/info';
	import Key from '@lucide/svelte/icons/key';
	import Landmark from '@lucide/svelte/icons/landmark';
	import LinkHorizontalOff from '@lucide/svelte/icons/link-horizontal-off';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import Lock from '@lucide/svelte/icons/lock';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Mail from '@lucide/svelte/icons/mail';
	import Minus from '@lucide/svelte/icons/minus';
	import Monitor from '@lucide/svelte/icons/monitor';
	import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
	import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import ReceiptText from '@lucide/svelte/icons/receipt-text';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Repeat from '@lucide/svelte/icons/repeat';
	import Search from '@lucide/svelte/icons/search';
	import Settings from '@lucide/svelte/icons/settings';
	import Shapes from '@lucide/svelte/icons/shapes';
	import ShieldOff from '@lucide/svelte/icons/shield-off';
	import ShieldUser from '@lucide/svelte/icons/shield-user';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import Split from '@lucide/svelte/icons/split';
	import Star from '@lucide/svelte/icons/star';
	import Trash from '@lucide/svelte/icons/trash';
	import Tag from '@lucide/svelte/icons/tag';
	import TrendingUp from '@lucide/svelte/icons/trending-up';
	import TriangleExclamationPoint from '@lucide/svelte/icons/triangle-exclamation-point';
	import Unplug from '@lucide/svelte/icons/unplug';
	import Upload from '@lucide/svelte/icons/upload';
	import User from '@lucide/svelte/icons/user';
	import UserCheck from '@lucide/svelte/icons/user-check';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import Wallet from '@lucide/svelte/icons/wallet';
	import Workflow from '@lucide/svelte/icons/workflow';
	import X from '@lucide/svelte/icons/x';
	import Zap from '@lucide/svelte/icons/zap';

	// Every glyph comes from Lucide, one import per icon so the others never ship (#1693). A name says
	// what the glyph means here, not what it draws. Each page's icon carries its `NavSection` name,
	// and the empty state of that page wears it too.
	const LUCIDE = {
		dashboard: House,
		transactions: ArrowLeftRight,
		budgets: Wallet,
		'upcoming-bills': CalendarClock,
		reports: ChartColumn,
		'net-worth': Landmark,
		bank: Landmark,
		categories: Shapes,
		rules: Workflow,
		// Not `import`: its arrow into a tray reads as the export button of Transactions.
		imports: FileUp,
		// Not `receipt`: a dollar sign is drawn on it.
		receipts: ReceiptText,
		alerts: Bell,
		// Not Lucide's `link-broken`: its dashes read as a spinner at this size.
		unlink: LinkHorizontalOff,
		unplug: Unplug,
		more: Ellipsis,
		calendar: Calendar,
		copy: Copy,
		'external-link': ExternalLink,
		sync: RefreshCw,
		'sidebar-close': PanelLeftClose,
		'sidebar-open': PanelLeftOpen,
		'side-panel-close': PanelRightClose,
		reset: RotateCcw,
		eye: Eye,
		paperclip: Paperclip,
		camera: Camera,
		image: Image,
		document: FileText,
		lock: Lock,
		mail: Mail,
		edit: Pencil,
		delete: Trash,
		key: Key,
		download: Download,
		upload: Upload,
		add: Plus,
		user: User,
		administrator: ShieldUser,
		'administrator-off': ShieldOff,
		suspend: Ban,
		reactivate: UserCheck,
		'log-out': LogOut,
		less: Minus,
		'sign-up': UserPlus,
		close: X,
		search: Search,
		filter: Funnel,
		split: Split,
		// The actions of one row. `more` is the phone bar's tab.
		'row-menu': EllipsisVertical,
		'chevron-left': ChevronLeft,
		'chevron-right': ChevronRight,
		'chevron-down': ChevronDown,
		'arrow-left': ArrowLeft,
		'arrow-right': ArrowRight,
		// The three states of a column's title: sorted either way, or not.
		'arrow-up': ArrowUp,
		'arrow-down': ArrowDown,
		'chevrons-up-down': ChevronsUpDown,
		columns: Columns3,
		select: ListChecks,
		drag: GripVertical,
		check: Check,
		'check-circle': CircleCheck,
		info: Info,
		warning: TriangleExclamationPoint,
		'warning-circle': CircleExclamationPoint,
		computer: Monitor,
		phone: Smartphone,
		unknown: CircleQuestionMark,
		suggestion: Star,
		'accept-all': Zap,
		repeat: Repeat,
		'trending-up': TrendingUp,
		pie: ChartPie,
		inbox: Inbox,
		settings: Settings,
		tag: Tag
	};

	export type IconName = keyof typeof LUCIDE;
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
	const Glyph = $derived(LUCIDE[name]);
</script>

<!-- The trash goes without Lucide's two inner bars: too heavy (owner 2026-12-04). -->
<Glyph
	data-icon={name}
	class={[extraClass, { 'draw-check': draw, "[&>path[d$='11v6']]:hidden": name === 'delete' }]}
	strokeWidth={1.75}
	aria-hidden="true"
>
	{@render children?.()}
</Glyph>

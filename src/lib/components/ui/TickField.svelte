<script lang="ts" module>
	/** How far from the pointer a tick still folds, in px. */
	export const FOLD_RADIUS = 190;
	/** The steepest fold, in radians: the logo's ribbon, exaggerated so an 8 px tick shows it. */
	export const FOLD_SLOPE = 0.42;

	/** The angle of a tick at (dx, dy) from the pointer: a valley under it, flat at its reach. */
	export function foldAt(dx: number, dy: number): number {
		const reach = Math.max(0, 1 - Math.hypot(dx, dy) / FOLD_RADIUS);
		const side = Math.max(-1, Math.min(1, dx / 40));
		return -side * FOLD_SLOPE * Math.min(1, 1.8 * reach ** 1.5) || 0;
	}
</script>

<script lang="ts">
	import { prefersReducedMotion } from '$lib/motion';

	const GAP = 26;
	let canvas: HTMLCanvasElement;
	// Until the first mouse move the ground is the CSS below: a phone never runs the canvas.
	let live = $state(false);

	$effect(() => {
		const context = canvas.getContext('2d');
		if (!context) return;
		const pointer = { x: 0, y: 0, toX: 0, toY: 0, strength: 0, toStrength: 0 };
		let frame = 0;

		function paint(ctx: CanvasRenderingContext2D): void {
			const { clientWidth: width, clientHeight: height } = canvas;
			const ratio = Math.min(2, devicePixelRatio);
			if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
			if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
			ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
			ctx.clearRect(0, 0, width, height);
			ctx.lineWidth = 1.25;
			ctx.lineCap = 'round';
			ctx.strokeStyle = getComputedStyle(canvas).color;
			ctx.beginPath();
			for (let row = 0, y = GAP / 2; y < height; row++, y += GAP) {
				for (let x = row % 2 ? 0 : GAP / 2; x <= width; x += GAP) {
					const angle = foldAt(x - pointer.x, y - pointer.y) * pointer.strength;
					const half = 4 + 6 * Math.abs(angle);
					const across = Math.cos(angle) * half;
					const down = Math.sin(angle) * half;
					ctx.moveTo(x - across, y - down);
					ctx.lineTo(x + across, y + down);
				}
			}
			ctx.stroke();
		}

		function step(): void {
			pointer.x += (pointer.toX - pointer.x) * 0.16;
			pointer.y += (pointer.toY - pointer.y) * 0.16;
			pointer.strength += (pointer.toStrength - pointer.strength) * 0.1;
			paint(context!);
			const settled =
				Math.abs(pointer.toX - pointer.x) + Math.abs(pointer.toY - pointer.y) < 0.3 &&
				Math.abs(pointer.toStrength - pointer.strength) < 0.01;
			frame = settled ? 0 : requestAnimationFrame(step);
		}

		function move(event: PointerEvent): void {
			if (event.pointerType !== 'mouse' || prefersReducedMotion()) return;
			const box = canvas.getBoundingClientRect();
			pointer.toX = event.clientX - box.left;
			pointer.toY = event.clientY - box.top;
			pointer.toStrength = 1;
			if (!live) {
				pointer.x = pointer.toX;
				pointer.y = pointer.toY;
				live = true;
			}
			frame ||= requestAnimationFrame(step);
		}

		function rest(): void {
			pointer.toStrength = 0;
			if (live) frame ||= requestAnimationFrame(step);
		}

		const resized = new ResizeObserver(() => {
			if (live) paint(context);
		});
		resized.observe(canvas);
		window.addEventListener('pointermove', move, { passive: true });
		document.documentElement.addEventListener('pointerleave', rest);
		return () => {
			cancelAnimationFrame(frame);
			resized.disconnect();
			window.removeEventListener('pointermove', move);
			document.documentElement.removeEventListener('pointerleave', rest);
		};
	});
</script>

<!--
	The ground of the pages reached before sign-in: short flat ticks that fold around the mouse.
	Decoration only, behind the card. Nothing answers a finger or a reader who asked for less motion.
-->
<canvas
	bind:this={canvas}
	class="field absolute inset-0 -z-10 h-full w-full text-zinc-300"
	data-live={live}
	aria-hidden="true"
></canvas>

<style>
	/* The same ticks, drawn without script: one tile of the staggered grid, painted by the text colour. */
	.field[data-live='false'] {
		background-color: currentColor;
		mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='52'%3E%3Cpath d='M9 13h8M-4 39h8M22 39h8' stroke='%23000' stroke-width='1.25' stroke-linecap='round'/%3E%3C/svg%3E");
		mask-size: 26px 52px;
	}
</style>

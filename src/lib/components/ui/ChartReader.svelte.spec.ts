import '../../../routes/layout.css';
import { tick } from 'svelte';
import { userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ChartReaderHost from './__fixtures__/ChartReaderHost.svelte';

async function chart() {
	const { container, rerender } = await render(ChartReaderHost);
	const drawing = container.querySelector<HTMLElement>('[data-drawing]')!;
	const card = () => container.querySelector<HTMLElement>('[data-card]');
	/** A pointer event at a share of the drawing's width, on the drawing unless said otherwise. */
	async function point(type: string, at: number, pointerType: string, target: Element = drawing) {
		const box = drawing.getBoundingClientRect();
		target.dispatchEvent(
			new PointerEvent(type, {
				bubbles: type !== 'pointerleave',
				pointerType,
				clientX: box.left + at * box.width,
				clientY: box.top + 5
			})
		);
		await tick();
	}
	const group = container.querySelector<HTMLElement>('[role="group"]')!;
	return {
		container,
		rerender,
		drawing,
		group,
		point,
		read: () => card()?.textContent ?? null,
		card,
		marks: () => [...group.querySelectorAll('button')],
		focused: () => document.activeElement?.getAttribute('aria-label')
	};
}

describe('ChartReader with a pointer', () => {
	// 0.29 is nearer 0.1, 0.31 nearer 0.5: a reader that wants the mark itself under the pointer
	// reads nothing at either.
	it('reads the mark nearest to a mouse, and tells the drawing which', async () => {
		const { point, read, drawing } = await chart();
		expect(read()).toBeNull();

		await point('pointermove', 0.29, 'mouse');
		expect(read()).toBe('First, 10');
		await point('pointermove', 0.31, 'mouse');
		expect(read()).toBe('Second, 20');
		expect(drawing.dataset.read).toBe('b');
	});

	it('closes when the mouse leaves', async () => {
		const { point, read, group } = await chart();
		await point('pointermove', 0.5, 'mouse');
		expect(read()).toBe('Second, 20');
		await point('pointerleave', 0.5, 'mouse', group);
		expect(read()).toBeNull();
	});

	// WCAG 2.2, 1.4.13 « Hoverable ». Real hit testing: a card that lets the pointer through, or a
	// gap between it and the chart, would close it on the way. Under the chart, axis included, it
	// covers neither the drawing nor what stands above it.
	it('stands under the chart, where the mouse can travel onto it, gap included', async () => {
		const { point, card, group, drawing } = await chart();
		await point('pointermove', 0.5, 'mouse');
		const box = card()!.closest('[data-chart-card]')!.getBoundingClientRect();
		const top = drawing.getBoundingClientRect().bottom;
		expect(box.top).toBe(top + 20 + 10);
		const x = box.left + box.width / 2;
		for (let y = top + 1; y < box.bottom - 1; y++) {
			expect(group.contains(document.elementFromPoint(x, y))).toBe(true);
		}
	});

	it('keeps what a finger touched after it lifts, follows it when dragged', async () => {
		const { point, read, group } = await chart();
		await point('pointerdown', 0.1, 'touch');
		expect(read()).toBe('First, 10');
		await point('pointermove', 0.85, 'touch');
		expect(read()).toBe('Third, 30');
		await point('pointerup', 0.85, 'touch');
		await point('pointerleave', 0.85, 'touch', group);
		expect(read()).toBe('Third, 30');
	});

	it('keeps what a pen touched after it lifts', async () => {
		const { point, read, group } = await chart();
		await point('pointerdown', 0.1, 'pen');
		await point('pointerleave', 0.1, 'pen', group);
		expect(read()).toBe('First, 10');
	});

	it('closes on a tap elsewhere, and when the finger was scrolling the page', async () => {
		const { container, point, read } = await chart();
		await point('pointerdown', 0.1, 'touch');
		await point('pointerdown', 0.1, 'touch', container.querySelector('[data-elsewhere]')!);
		expect(read()).toBeNull();

		await point('pointerdown', 0.1, 'touch');
		await point('pointercancel', 0.1, 'touch');
		expect(read()).toBeNull();
	});
});

describe('ChartReader with the keyboard', () => {
	it('is one stop in the tab order, and the arrows move between marks', async () => {
		const { marks, focused, read } = await chart();
		expect(marks().map((mark) => mark.tabIndex)).toEqual([0, -1, -1]);

		await userEvent.tab();
		expect(focused()).toBe('First, 10');
		expect(read()).toBe('First, 10');
		await userEvent.keyboard('{ArrowRight}');
		expect(focused()).toBe('Second, 20');
		expect(read()).toBe('Second, 20');
		expect(marks().map((mark) => mark.tabIndex)).toEqual([-1, 0, -1]);
		await userEvent.keyboard('{End}');
		expect(focused()).toBe('Third, 30');
		await userEvent.keyboard('{ArrowRight}');
		expect(focused()).toBe('Third, 30');
		await userEvent.keyboard('{ArrowLeft}');
		expect(focused()).toBe('Second, 20');
		await userEvent.keyboard('{Home}');
		expect(focused()).toBe('First, 10');

		await userEvent.tab();
		expect(read()).toBeNull();
	});

	// WCAG 2.2, 1.4.13 « Dismissible »: without moving the focus.
	it('closes on Escape without moving the focus, and opens again on the next mark', async () => {
		const { focused, read } = await chart();
		await userEvent.tab();
		await userEvent.keyboard('{Escape}');
		expect(read()).toBeNull();
		expect(focused()).toBe('First, 10');
		await userEvent.keyboard('{ArrowRight}');
		expect(read()).toBe('Second, 20');
	});

	it.each(['altKey', 'metaKey', 'ctrlKey'])(
		'leaves %s and an arrow to the browser',
		async (key) => {
			const { focused, marks } = await chart();
			await userEvent.tab();
			const press = (init: KeyboardEventInit) => {
				const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
				marks()[0].dispatchEvent(event);
				return event.defaultPrevented;
			};
			expect(press({ key: 'ArrowRight', [key]: true })).toBe(false);
			expect(focused()).toBe('First, 10');
			expect(press({ key: 'ArrowRight' })).toBe(true);
		}
	);

	it.each(['ArrowDown', 'ArrowUp'])('leaves %s to the page, which scrolls', async (key) => {
		const { focused, marks } = await chart();
		await userEvent.tab();
		const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key });
		marks()[0].dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
		expect(focused()).toBe('First, 10');
	});

	it('reads the focused mark even with the mouse resting on another', async () => {
		const { point, read } = await chart();
		await userEvent.tab();
		await point('pointermove', 0.9, 'mouse');
		expect(read()).toBe('Third, 30');
		await userEvent.keyboard('{ArrowRight}');
		expect(read()).toBe('Second, 20');
	});
});

it('drops a mark the chart no longer has', async () => {
	const { point, read, rerender, marks } = await chart();
	await point('pointerdown', 0.9, 'touch');
	expect(read()).toBe('Third, 30');
	await rerender({ marks: [{ key: 'z', at: 0.2, label: 'Other, 5' }] });
	expect(read()).toBeNull();
	expect(marks().map((mark) => mark.tabIndex)).toEqual([0]);

	// Back to the first chart: nothing was asked of it since, so nothing opens by itself.
	await rerender({ marks: undefined });
	expect(marks()).toHaveLength(3);
	expect(read()).toBeNull();
});

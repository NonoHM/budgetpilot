import '../../../routes/layout.css';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ChartCard from './ChartCard.svelte';

const children = createRawSnippet(() => ({
	render: () => '<div style="width: 80px">Rent</div>'
}));

async function place(props: { at: number; room: number; align?: 'start' | 'center' | 'end' }) {
	const { container } = await render(ChartCard, { ...props, children });
	const card = container.querySelector<HTMLElement>('[data-chart-card]')!;
	return { left: parseFloat(card.style.left), width: card.offsetWidth };
}

describe('ChartCard', () => {
	it('stands on its mark: centred, or from either edge', async () => {
		const centred = await place({ at: 200, room: 400 });
		expect(centred.width).toBeGreaterThan(80);
		expect(centred.left).toBe(200 - centred.width / 2);
		expect((await place({ at: 200, room: 400, align: 'start' })).left).toBe(200);
		const end = await place({ at: 200, room: 400, align: 'end' });
		expect(end.left).toBe(200 - end.width);
	});

	it('never leaves the chart, at either end', async () => {
		expect((await place({ at: 3, room: 400 })).left).toBe(0);
		const last = await place({ at: 398, room: 400 });
		expect(last.left).toBe(400 - last.width);
	});
});

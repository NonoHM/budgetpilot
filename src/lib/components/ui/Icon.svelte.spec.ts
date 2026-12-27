import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import Icon from './Icon.svelte';
import RowActions from './RowActions.svelte';

describe('Icon.svelte (#1295)', () => {
	// One glyph per name, so a trash drawn in two places is the same trash.
	it('draws each named glyph as a decorative svg on the Lucide grid (#1693)', async () => {
		for (const name of ['edit', 'delete', 'key', 'download', 'close', 'row-menu'] as const) {
			const { container } = await render(Icon, { name });
			const svg = container.querySelector(`svg[data-icon="${name}"]`);
			expect(svg, name).not.toBeNull();
			expect(svg!.getAttribute('aria-hidden')).toBe('true');
			expect(svg!.getAttribute('viewBox')).toBe('0 0 24 24');
			expect(svg!.querySelectorAll('path, circle').length).toBeGreaterThan(0);
		}
	});

	// Owner 2026-12-04: the trash reads lighter without the three inner bars.
	it('draws the trash as a single outline, no inner bars', async () => {
		const { container } = await render(Icon, { name: 'delete' });
		const shown = [...container.querySelectorAll<SVGPathElement>('svg path')]
			.filter((path) => getComputedStyle(path).display !== 'none')
			.map((path) => path.getBBox());
		// The can, its lid and the handle. A bar is a vertical stroke: no width at all.
		expect(shown).toHaveLength(3);
		expect(shown.filter((box) => box.width === 0)).toEqual([]);
	});

	// The dash in layout.css is written for this one path: shorter, and the check stays cut.
	it('traces the whole check when asked to draw it', async () => {
		const { container } = await render(Icon, { name: 'check', draw: true });
		const path = container.querySelector<SVGPathElement>('path')!;
		const dash = parseFloat(getComputedStyle(path).strokeDasharray);
		expect(dash).toBeGreaterThanOrEqual(path.getTotalLength());
		expect(dash).toBeLessThan(path.getTotalLength() + 1);
	});

	it('is what RowActions draws', async () => {
		const { container } = await render(RowActions, {
			name: 'Courses',
			actions: [
				{ label: 'Renommer', icon: 'edit', onSelect: () => {} },
				{ label: 'Supprimer', icon: 'delete', onSelect: () => {} }
			]
		});
		expect(
			[...container.querySelectorAll('button svg[data-icon]')].map((s) =>
				s.getAttribute('data-icon')
			)
		).toEqual(['edit', 'delete']);
	});
});

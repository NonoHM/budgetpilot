import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Icon from './Icon.svelte';
import RowActions from './RowActions.svelte';

describe('Icon.svelte (#1295)', () => {
	// One glyph per name, so a trash drawn in two places is the same trash.
	it('draws each named glyph as a decorative 20px-grid svg', async () => {
		for (const name of ['edit', 'delete', 'key', 'download'] as const) {
			const { container } = await render(Icon, { name });
			const svg = container.querySelector(`svg[data-icon="${name}"]`);
			expect(svg, name).not.toBeNull();
			expect(svg!.getAttribute('aria-hidden')).toBe('true');
			expect(svg!.getAttribute('viewBox')).toBe('0 0 20 20');
			expect(svg!.querySelectorAll('path, circle').length).toBeGreaterThan(0);
		}
	});

	// Owner 2026-12-04: the trash reads lighter without the three inner bars.
	it('draws the trash as a single outline, no inner bars', async () => {
		const { container } = await render(Icon, { name: 'delete' });
		const d = [...container.querySelectorAll('svg[data-icon="delete"] path')]
			.map((p) => p.getAttribute('d'))
			.join(' ');
		expect(d).not.toMatch(/M7 8\.5v5/);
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

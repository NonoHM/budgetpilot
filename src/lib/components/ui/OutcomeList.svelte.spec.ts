import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import OutcomeList from './OutcomeList.svelte';

describe('OutcomeList.svelte', () => {
	it('pairs each thing touched with its own outcome, on one line at 390', async () => {
		await page.viewport(390, 700);
		const { container } = await render(OutcomeList, {
			rows: [
				{ what: '12 transactions', becomes: 'Conservées' },
				{ what: 'Budget', becomes: 'Supprimé' }
			]
		});

		const pairs = [...container.querySelectorAll('dl > div')].map((row) => [
			row.querySelector('dt')?.textContent,
			row.querySelector('dd')?.textContent
		]);
		expect(pairs).toEqual([
			['12 transactions', 'Conservées'],
			['Budget', 'Supprimé']
		]);
		for (const row of container.querySelectorAll('dl > div')) {
			expect(row.getBoundingClientRect().height).toBeLessThan(25);
		}
	});
});

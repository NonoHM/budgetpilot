import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import { dashboardBlocks } from '$lib/domain/dashboardLayout';
import DashboardSkeleton from './DashboardSkeleton.svelte';

describe('DashboardSkeleton.svelte', () => {
	it('exposes a role="status" region with the loading accessible label', async () => {
		await render(DashboardSkeleton, { layout: dashboardBlocks.stored(null) });

		const status = page.getByRole('status');
		await expect.element(status).toBeInTheDocument();
		await expect.element(status).toHaveAttribute('aria-label', m.dashboard_loading_aria());
	});

	it('draws the blocks the member sees, and no ghost for a hidden one', async () => {
		const { container } = await render(DashboardSkeleton, {
			layout: {
				grid: null,
				order: null,
				hidden: ['transactions', 'analysis', 'budgets', 'goals', 'forecast']
			}
		});
		const columns = container.querySelectorAll('[data-blocks] > div > div');
		expect([...columns].map((column) => column.children.length)).toEqual([1]);
	});
});

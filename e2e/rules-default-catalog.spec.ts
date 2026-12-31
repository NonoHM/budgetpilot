import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// Extension of the predefined-rules catalog (46 -> 156 entries, see
// src/lib/server/categorization/default-rules/). This spec confirms the extended catalog
// renders correctly on both breakpoints (desktop table + mobile ListCard, both present in
// the DOM per the app's CSS-only responsive pattern) and captures a render-time budget so a
// future further extension has a baseline to compare against — not a strict pass/fail gate
// (no prior baseline existed before this catalog size), just a documented measurement.
test.describe('rules default catalog (extended)', () => {
	test('counts every seeded default rule, and shows a page of them with their badge', async ({
		page
	}) => {
		const start = Date.now();
		await page.goto('/rules');
		// Predefined rules are folded on arrival (#1295); a member with none of their own is led to them.
		await page
			.getByRole('link', { name: m.rules_toggle_show_defaults() })
			.filter({ visible: true })
			.click();
		const table = page.locator('table');
		await expect(table).toBeVisible();
		const renderMs = Date.now() - start;

		// The e2e account only ever gets the seeded defaults (no custom rules created by other
		// specs run before this one touch /rules), so the count should equal the full catalog size.
		const count = page.getByText(new RegExp(`^\\d+${m.rules_count_many({ count: '' })}$`));
		const rowCount = Number.parseInt((await count.textContent())!);
		expect(rowCount).toBeGreaterThanOrEqual(150);
		await expect(page.locator('table tbody tr')).toHaveCount(25);

		await expect(page.getByText(m.rules_badge_default()).first()).toBeVisible();

		console.log(`[perf] /rules desktop table (${rowCount} rows) visible after ${renderMs}ms`);
	});

	test('label filter stays responsive against the full catalog', async ({ page }) => {
		await page.goto('/rules');
		// Predefined rules are folded on arrival (#1295); a member with none of their own is led to them.
		await page
			.getByRole('link', { name: m.rules_toggle_show_defaults() })
			.filter({ visible: true })
			.click();
		await expect(page.locator('table')).toBeVisible();

		const searchStart = Date.now();
		await page.getByRole('searchbox', { name: m.rules_search_placeholder() }).fill('netflix');
		await expect(page.locator('table tbody tr')).toHaveCount(1);
		const searchMs = Date.now() - searchStart;

		console.log(`[perf] /rules label filter narrowed to 1 row after ${searchMs}ms`);
		expect(searchMs).toBeLessThan(2000);
	});

	test('mobile cards come a page at a time', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/rules');
		// Predefined rules are folded on arrival (#1295); a member with none of their own is led to them.
		await page
			.getByRole('link', { name: m.rules_toggle_show_defaults() })
			.filter({ visible: true })
			.click();

		await expect(page.getByTestId('rule-cards').locator('> div')).toHaveCount(25);
	});
});

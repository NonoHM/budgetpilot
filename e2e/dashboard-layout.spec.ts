import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

/**
 * #1882, against the real build: a layout is arranged with a real mouse, saved, still there after a
 * reload and on a phone, then put back, since the specs share one member.
 */
const button = (name: string) => ({ name, exact: true });

test('a layout is arranged on the page, saved, kept, and put back', async ({ page }) => {
	const [forecast, transactions] = [
		m.dashboard_forecast_title(),
		m.dashboard_recent_transactions_heading()
	];
	const edit = page.getByRole('button', button(m.layout_edit()));
	const save = async () => {
		const saved = page.waitForResponse((response) => response.url().includes('?/saveLayout'));
		await page.getByRole('button', button(m.common_save())).click();
		await saved;
		await expect(edit).toBeFocused();
	};
	const recent = page.getByRole('heading', { name: transactions, level: 2 });
	const cards = page.locator('main [data-block]');

	await page.setViewportSize({ width: 1280, height: 1600 });
	await page.goto('/');
	await edit.click();
	const [from, to] = [
		await page.locator('[data-block="forecast"]').boundingBox(),
		await page.locator('[data-block="transactions"]').boundingBox()
	];
	await page.mouse.move(from!.x + 60, from!.y + 20);
	await page.mouse.down();
	await page.mouse.move(to!.x + 60, to!.y + 20, { steps: 12 });
	await page.mouse.up();
	await expect(cards.first()).toHaveAttribute('data-block', 'forecast');
	await page.getByRole('button', button(m.layout_remove_aria({ name: transactions }))).click();
	await save();
	await expect(recent).toHaveCount(0);

	await page.reload();
	await expect(edit).toBeVisible();
	await expect(cards.first()).toHaveAttribute('data-block', 'forecast');
	await expect(recent).toHaveCount(0);

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/');
	await edit.click();
	const rows = page.getByRole('list', { name: m.layout_blocks() }).getByRole('listitem');
	await expect(rows.first()).toContainText(forecast);
	await page.getByRole('button', button(m.layout_default())).click();
	await save();
	await expect(recent).toBeVisible();
});

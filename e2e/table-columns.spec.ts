import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

/**
 * #1879, against the real build: a column is moved with a real mouse and from the keyboard, the
 * server draws the choice again after a reload, and it is put back. The choice lives in this
 * browser, so no other spec meets it.
 */
const button = (name: string) => ({ name, exact: true });

test('columns are dragged, chosen, kept, and put back', async ({ page }) => {
	const titles = () =>
		page
			.locator('thead th')
			.evaluateAll((all) =>
				all
					.filter((th) => th.checkVisibility())
					.map((th) => (th as HTMLElement).dataset.testid!.replace('-header-cell', ''))
			);
	const resting = ['date', 'label', 'category', 'tags', 'amount'];
	const menu = page.getByRole('button', button(m.table_columns()));

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/transactions');
	await expect.poll(titles).toEqual(resting);

	// Taken by the link that sorts, and dropped back over it: a drag is never a sort.
	const box = async (key: string) => (await page.getByTestId(`${key}-header-cell`).boundingBox())!;
	const sorts = page.getByTestId('amount-header-cell').getByRole('link');
	const from = (await sorts.boundingBox())!;
	const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move((await box('category')).x + 10, y, { steps: 10 });
	await expect(page.getByTestId('column-landing')).toBeVisible();
	await page.mouse.move(x, y, { steps: 10 });
	await page.mouse.up();
	await expect(page).toHaveURL(/\/transactions$/);
	expect(await titles()).toEqual(resting);

	await page.mouse.down();
	await page.mouse.move((await box('category')).x + 10, y, { steps: 10 });
	await page.mouse.up();
	const moved = ['date', 'label', 'amount', 'category', 'tags'];
	await expect.poll(titles).toEqual(moved);
	await expect(page).toHaveURL(/\/transactions$/);
	await page.reload();
	expect(await titles()).toEqual(moved);

	await menu.focus();
	await page.keyboard.press('Enter');
	await page.getByRole('checkbox', button(m.transactions_table_note())).press('Space');
	const up = page.getByRole('button', button(m.layout_up({ name: m.transactions_table_note() })));
	await up.press('Enter');
	await expect(up).toBeFocused();
	const chosen = await titles();
	// Shown after Tags, which it follows at rest, then one step up.
	expect(chosen).toEqual(['date', 'label', 'amount', 'category', 'note', 'tags']);
	// Escape closes the menu and gives the focus back.
	await page.keyboard.press('Escape');
	await expect(up).toHaveCount(0);
	await expect(menu).toBeFocused();
	await page.reload();
	expect(await titles()).toEqual(chosen);

	await menu.click();
	await page.getByRole('button', button(m.table_columns_restore())).click();
	await expect.poll(titles).toEqual(resting);
	await page.reload();
	expect(await titles()).toEqual(resting);
});

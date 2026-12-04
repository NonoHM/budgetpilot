import type { Locator, Page } from '@playwright/test';
import * as m from '../src/lib/paraglide/messages';

/**
 * A row's actions sit behind one « ⋮ » named « Actions for {name} » (#1295), on the cards at 390
 * and the table rows at 1280. Returns the menu button, which is where focus comes back to when a
 * dialog the action opened closes.
 */
export async function chooseRowAction(
	page: Page,
	name: string,
	action: string,
	scope: Page | Locator = page
): Promise<Locator> {
	const trigger = scope
		.getByRole('button', { name: m.common_actions_for({ name }), exact: true })
		.first();
	await trigger.click();
	await page.getByRole('menuitem', { name: action, exact: true }).click();
	return trigger;
}

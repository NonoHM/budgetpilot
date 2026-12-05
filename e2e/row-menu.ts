import type { Locator, Page } from '@playwright/test';
import * as m from '../src/lib/paraglide/messages';

/**
 * Runs a row's action (#1295). A table row at 1280 shows it as an icon named « {action} {name} »;
 * a card at 390 holds it behind one « ⋮ » named « Actions for {name} ». Returns the control that
 * was pressed first, which is where focus comes back to when a dialog the action opened closes.
 */
export async function chooseRowAction(
	page: Page,
	name: string,
	action: string,
	scope: Page | Locator = page
): Promise<Locator> {
	const icon = scope
		.getByRole('button', { name: m.common_action_named({ action, name }), exact: true })
		.filter({ visible: true })
		.first();
	if ((await icon.count()) > 0) {
		await icon.click();
		return icon;
	}
	const trigger = scope
		.getByRole('button', { name: m.common_actions_for({ name }), exact: true })
		.first();
	await trigger.click();
	await page.getByRole('menuitem', { name: action, exact: true }).click();
	return trigger;
}

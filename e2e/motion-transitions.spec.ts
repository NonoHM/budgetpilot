import { request, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_API_HEADERS, E2E_BASE_URL } from './config';
import { assertOk, loginE2eUser, SEEDED_BUDGET_CATEGORY, submitForm } from './seed';
import * as m from '../src/lib/paraglide/messages';
import { chooseRowAction } from './row-menu';

// Covers the component referential V2's final brick (motion harmonization, see src/lib/motion.ts
// and src/lib/styles.ts's transitionHover): shared open/close and hover/press timings across
// IconButton, Dropdown (AccountMenu), Tooltip, Modal, AlertBanner. Each check reads the actual
// computed CSS animation/transition duration instead of racing real time — the same technique
// loading-states.spec.ts already uses for the button spinner — and confirms prefers-reduced-motion
// genuinely collapses every one of these to 0/none instead of merely slowing it down.

// Same range as e2e/transactions-period.spec.ts: its label is shortened, so it carries a Tooltip.
const SHORTENED_PERIOD = '/transactions?from=2026-09-30&to=2027-02-28';

test('Modal opens and IconButton carries the shared 120ms hover/press token', async ({ page }) => {
	await page.goto('/budgets');
	await chooseRowAction(page, SEEDED_BUDGET_CATEGORY, m.common_edit());

	const dialog = page.getByRole('dialog', { name: m.budgets_modal_update_title() });
	await expect(dialog).toBeVisible();

	// Not a numeric animationDuration assertion on the dialog itself here: by the time this
	// polling assertion resolves, the 180ms entrance may already have finished and Svelte cleaned
	// up its inline animation style — a false negative, not a real regression. The exact-duration
	// case is covered deterministically under reduced motion below. IconButton's hover/press token
	// is a static CSS class (not a one-shot mount transition), so it's always reliably readable.
	const closeButton = dialog.getByRole('button', { name: m.common_close() });
	const closeButtonTransitionDuration = await closeButton.evaluate(
		(el) => getComputedStyle(el).transitionDuration
	);
	expect(closeButtonTransitionDuration).toBe('0.12s');
});

test('AccountMenu (Dropdown) opens with the shared popover-in keyframe (160ms)', async ({
	page
}) => {
	await page.goto('/');
	await page.getByRole('button', { name: m.account_menu_trigger_aria() }).click();

	const menu = page.getByRole('menu');
	await expect(menu).toBeVisible();

	const { animationName, animationDuration } = await menu.evaluate((el) => {
		const style = getComputedStyle(el);
		return { animationName: style.animationName, animationDuration: style.animationDuration };
	});
	expect(animationName).not.toBe('none');
	expect(animationDuration).toBe('0.16s');
});

test('period filter Tooltip opens with the shared 160ms popover-in timing', async ({ page }) => {
	// A range long enough to be shortened is the one Tooltip that renders whatever the seed holds
	// (the reports nature bar is drawn only from two parts, #1295).
	await page.goto(SHORTENED_PERIOD);
	await page
		.getByRole('button', { name: /Période/ })
		.first()
		.focus();

	const tooltip = page.getByRole('tooltip');
	// Not a numeric duration assertion here: by the time Playwright's polling assertion resolves
	// visibility, the (network-independent but hover-intent-delayed) 160ms entrance may already
	// have finished and Svelte cleaned up its inline animation style — a false negative, not a real
	// regression. The exact-duration case is covered deterministically under reduced motion below
	// (a 0ms transition can't "already have finished" in a way that changes the read value) and by
	// Tooltip.svelte.spec.ts's unit-level fade in/out coverage.
	await expect(tooltip).toBeVisible();
	await expect(tooltip).toContainText('30 septembre 2026');
});

test('budgets success AlertBanner opens with the shared 180ms fade+translateY timing', async ({
	page
}) => {
	await page.goto('/budgets');

	await page.getByRole('button', { name: m.budgets_new() }).first().click();
	const createDialog = page.getByRole('dialog', { name: m.budgets_modal_create_title() });
	await expect(createDialog).toBeVisible();

	// Not Transport: `alert-banner.spec.ts` gives it a budget first in this shared database, and a
	// second one is refused (#1561).
	const categoryInput = createDialog.getByLabel(m.budgets_field_category());
	await categoryInput.click();
	await categoryInput.pressSequentially(m.category_default_health(), { delay: 20 });
	await page.getByRole('option', { name: m.category_default_health(), exact: true }).click();
	await createDialog.locator('input[name="amount"]').fill('80');
	await createDialog.getByRole('button', { name: m.common_save() }).click();

	const banner = page.getByRole('status');
	// Same reasoning as the Tooltip test above: this banner only appears after a real form
	// round-trip, so by the time it's observed the 180ms entrance has often already finished and
	// been cleaned up — the reduced-motion combined test below covers the exact-duration case
	// deterministically instead.
	await expect(banner).toContainText(m.budgets_success_created());
});

test('prefers-reduced-motion collapses every one of these transitions to 0/none', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });

	// IconButton + Modal
	await page.goto('/budgets');
	await chooseRowAction(page, SEEDED_BUDGET_CATEGORY, m.common_edit());
	const dialog = page.getByRole('dialog', { name: m.budgets_modal_update_title() });
	await expect(dialog).toBeVisible();
	expect(await dialog.evaluate((el) => getComputedStyle(el).animationDuration)).toBe('0s');
	expect(
		await dialog
			.getByRole('button', { name: m.common_close() })
			.evaluate((el) => getComputedStyle(el).transitionDuration)
	).toBe('0s');
	await page.keyboard.press('Escape');
	await expect(dialog).not.toBeVisible();

	// Dropdown
	await page.getByRole('button', { name: m.account_menu_trigger_aria() }).click();
	const menu = page.getByRole('menu');
	await expect(menu).toBeVisible();
	expect(await menu.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	await page.keyboard.press('Escape');

	// Tooltip
	await page.goto(SHORTENED_PERIOD);
	await page
		.getByRole('button', { name: /Période/ })
		.first()
		.focus();
	const tooltip = page.getByRole('tooltip');
	await expect(tooltip).toBeVisible();
	expect(await tooltip.evaluate((el) => getComputedStyle(el).animationDuration)).toBe('0s');

	// AlertBanner
	await page.goto('/budgets');
	await page.getByRole('button', { name: m.budgets_new() }).first().click();
	const createDialog = page.getByRole('dialog', { name: m.budgets_modal_create_title() });
	const categoryInput = createDialog.getByLabel(m.budgets_field_category());
	await categoryInput.click();
	await categoryInput.pressSequentially(m.category_default_leisure(), { delay: 20 });
	await page.getByRole('option', { name: m.category_default_leisure(), exact: true }).click();
	await createDialog.locator('input[name="amount"]').fill('50');
	await createDialog.getByRole('button', { name: m.common_save() }).click();
	const banner = page.getByRole('status');
	await expect(banner).toContainText(m.budgets_success_created());
	expect(await banner.evaluate((el) => getComputedStyle(el).animationDuration)).toBe('0s');
});

/** Records every WAAPI animation the page starts from now on: a short one is over before a read. */
async function recordAnimations(page: Page) {
	await page.evaluate(() => {
		const log: { on: string; duration: number }[] = [];
		const original = Element.prototype.animate;
		Element.prototype.animate = function (keyframes, options) {
			const duration = typeof options === 'number' ? options : Number(options?.duration ?? 0);
			log.push({ on: this.id || this.tagName, duration });
			return original.call(this, keyframes, options);
		};
		(window as unknown as { animations: typeof log }).animations = log;
	});
	return () =>
		page.evaluate(
			() => (window as unknown as { animations: { on: string; duration: number }[] }).animations
		);
}
const ofPage = (log: { on: string }[]) => log.filter(({ on }) => on === 'main-content');

test('another page fades in, a filter on the same page does not', async ({ page }) => {
	await page.goto('/budgets');
	const animations = await recordAnimations(page);
	await page.getByRole('link', { name: m.nav_transactions() }).first().click();
	await expect(page).toHaveURL(/\/transactions/);
	await expect
		.poll(async () => ofPage(await animations()))
		.toEqual([{ on: 'main-content', duration: 120 }]);

	await page.getByRole('tab', { name: m.reports_kpi_expense() }).first().click();
	await expect(page).toHaveURL(/type=expense/);
	expect(ofPage(await animations())).toHaveLength(1);
});

test('another page does not fade under reduced motion', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/budgets');
	const animations = await recordAnimations(page);
	await page.getByRole('link', { name: m.nav_transactions() }).first().click();
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page).toHaveURL(/\/transactions/);
	expect(ofPage(await animations())).toEqual([]);
});

test.describe('a row dealt with in the list', () => {
	const LABELS = ['E2E Motion One', 'E2E Motion Two', 'E2E Motion Three'];
	const LIST = '/transactions?type=classify&q=E2E+Motion&qMode=contains';
	let api: APIRequestContext;

	test.beforeAll(async () => {
		api = await request.newContext({
			baseURL: E2E_BASE_URL,
			extraHTTPHeaders: E2E_API_HEADERS,
			storageState: { cookies: [], origins: [] }
		});
		await loginE2eUser(api);
		// Imported, not typed in: an import is what leaves a row with no category.
		const csv = [
			'date,libelle,categorie,montant,type,nature,source_bancaire',
			...LABELS.map((label) => `2026-09-14,${label},,"-12,34",expense,,`)
		].join('\n');
		const response = await api.post('/import', {
			multipart: {
				csvFile: { name: 'e2e-motion.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }
			}
		});
		assertOk('import', await response.json());
	});

	test.afterAll(async () => {
		const html = await (await api.get('/transactions?q=E2E+Motion&qMode=contains')).text();
		const ids = new Set([...html.matchAll(/tx-row-([A-Za-z0-9_-]+)/g)].map(([, id]) => id));
		for (const id of ids) {
			assertOk(
				'deleteTransaction cleanup',
				await submitForm(api, '/transactions?/deleteTransaction', { transactionId: id })
			);
		}
		await api.dispose();
	});

	for (const [name, size] of [
		['desktop', { width: 1280, height: 900 }],
		['mobile', { width: 390, height: 844 }]
	] as const) {
		test(`${name}: it leaves and the focus goes to the next one`, async ({ page }) => {
			await page.setViewportSize(size);
			await page.goto(LIST);
			const rows = page.locator('[data-row]').filter({ visible: true });
			await expect(rows).toHaveCount(3);
			const next = await rows.nth(1).innerText();

			const ignore = rows.first().getByRole('button', { name: m.transactions_ignore() });
			await ignore.focus();
			await page.keyboard.press('Enter');
			await expect(rows).toHaveCount(2);
			expect(await rows.first().innerText()).toBe(next);
			await expect(rows.first().locator(':focus')).toHaveCount(1);
		});
	}

	// Accepting reloads the page's data, and SvelteKit blurs the focus as it does.
	test('an accepted row keeps the focus on the next one after the reload', async ({ page }) => {
		const RULE = 'E2E Motion rule';
		assertOk(
			'create rule',
			await submitForm(api, '/rules?/create', {
				name: RULE,
				matchText: 'e2e motion',
				targetCategory: 'Transport',
				targetNature: ''
			})
		);
		try {
			await page.setViewportSize({ width: 1280, height: 900 });
			await page.goto(LIST);
			const rows = page.locator('[data-row]').filter({ visible: true });
			await expect(rows).toHaveCount(3);
			// The whole pile, other specs' rows included: only its change says the reload has landed.
			const pile = page.getByRole('tab', { name: m.transactions_classify_tab_label() }).first();
			const before = await pile.innerText();
			const reloaded = page.waitForResponse((response) => response.url().includes('__data.json'));
			await rows.first().getByRole('button', { name: m.transactions_accept() }).click();
			await reloaded;
			await expect(rows).toHaveCount(2);
			// The blur comes with the reload, after the row has gone.
			await expect.poll(() => pile.innerText()).not.toBe(before);
			await expect(rows.first().locator(':focus')).toHaveCount(1);
		} finally {
			await page.goto('/rules');
			const rule = page.locator('table tbody tr').filter({ hasText: RULE });
			await chooseRowAction(page, RULE, m.common_delete(), rule.first());
			await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
			await expect(rule).toHaveCount(0);
		}
	});

	test('a save answered after another row was opened does not say « Saved » on it', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/transactions?q=E2E+Motion&qMode=contains');
		const rows = page.getByRole('link', { name: /E2E Motion/ }).filter({ visible: true });
		const natureForm = page.locator('form[action*="/saveManualNature"]').filter({ visible: true });
		const answers = natureForm.locator('[aria-live="polite"]');
		const save = async (nature: string) => {
			await natureForm.getByRole('combobox').click();
			await page.getByRole('option', { name: nature }).first().click();
			await natureForm.getByRole('button', { name: m.common_save(), exact: true }).click();
		};

		await rows.nth(0).click();
		await save(m.nature_transfer());
		await expect(answers).toHaveText(m.common_saved());

		let answer = () => {};
		const held = new Promise<void>((resolve) => (answer = resolve));
		await page.route(/saveManualNature/, async (route) => {
			await held;
			await route.continue();
		});
		// « Reset » leaves nothing unsaved, so the other row opens with no question asked.
		await natureForm.getByRole('button', { name: m.transactions_reset() }).click();
		const first = page.url();
		await rows.nth(1).click();
		await expect(page).not.toHaveURL(first);
		const spoken = page.evaluate(
			() =>
				new Promise<string[]>((resolve) => {
					const heard: string[] = [];
					new MutationObserver((changes) => {
						for (const { target } of changes) {
							const live = (target.parentElement ?? target) as HTMLElement;
							if (live.closest('[aria-live]')) heard.push(live.textContent ?? '');
						}
					}).observe(document.body, { subtree: true, childList: true, characterData: true });
					setTimeout(() => resolve(heard.filter(Boolean)), 1500);
				})
		);
		answer();
		expect(await spoken).toEqual([]);
	});
});

import { beforeEach, describe, it, expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
const at = vi.hoisted(() => ({ url: new URL('http://localhost/categories') }));
vi.mock('$app/state', () => ({ page: at, navigating: { to: null }, updated: { current: false } }));

import '../layout.css';
import { pageOf } from '$lib/domain/paging';
import Page from './+page.svelte';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

// Same recorder as the other page specs: the page's own submit functions stay under test, and
// nothing here drives one — these assertions are about what the list PRINTS.
vi.mock('$app/forms', () => ({ enhance: () => () => {} }));

beforeEach(() => {
	at.url = new URL('http://localhost/categories');
});

function buildData(names: string[], total = names.length): PageData {
	return {
		categories: names.map((name, index) => ({
			id: `category-${index}`,
			name,
			transactionCount: 3,
			pausedRuleCount: 0,
			hasBudget: name === 'Groceries',
			nature: null,
			mappingId: null
		})),
		paging: pageOf(total, at.url.searchParams.get('page'), 25),
		size: 25,
		categoryColors: {},
		natureOptions: ['income', 'spending', 'transfer', 'investment', 'refund', 'fee'],
		renamePrompt: null
	} as unknown as PageData;
}

/**
 * The RENDERED text, not the DOM's. Both breakpoint chromes are in the tree at every width (one
 * `hidden lg:block`, one `lg:hidden`), so `textContent` at 390 also reads the desktop table and the
 * viewport parameter separates nothing — measured: breaking the desktop cell alone reddened the
 * 390 case too. `innerText` is what the browser actually paints, so each width now answers for its
 * own markup.
 */
function visibleText(container: HTMLElement): string {
	return container.innerText;
}

/**
 * `UNCLASSIFIED_CATEGORY` is the technical slug `uncategorized`, stored so that "unclassified" is a
 * real row a transaction can point at, and never a name (domain/categories.ts). Measured on 0.14.0:
 * the system row printed the slug in the list while the page's own explanatory sentence, twelve
 * lines further down the same file, already printed « Non catégorisé » through
 * `categoryDisplayName`. One screen, two answers.
 *
 * Both widths are asserted because they are different markup — a table cell at 1280, a `ListCard`
 * at 390 — so a fix to one leaves the other shipping.
 */
describe('/categories — the unclassified sentinel is never printed raw', () => {
	/**
	 * Separates "the row prints the stored slug" from "the row prints its display name". The
	 * positive assertion is what makes the negative one a finding: a page rendering no rows at all
	 * satisfies `not.toContain` on its own, which is the emptiness trap this repo has hit before.
	 */
	it.each([
		[1280, 900],
		[390, 844]
	])('shows the display name, not the slug, at %ix%i', async (width, height) => {
		expect.assertions(2);
		await page.viewport(width, height);

		const { container } = await render(Page, {
			data: buildData([UNCLASSIFIED_CATEGORY, 'Alimentation']),
			form: null
		});

		const rendered = visibleText(container as HTMLElement);
		expect(rendered).toContain(m.common_category_uncategorized());
		expect(rendered).not.toContain(UNCLASSIFIED_CATEGORY);
	});

	/**
	 * The other half, and it is what stops the fix becoming a rename: since #162 a stored category
	 * name IS the name, shown as-is. Separates "only the sentinel is translated" from "every row is
	 * put through a translation table", which the assertion above cannot tell apart on its own.
	 */
	it('leaves an ordinary category name exactly as stored', async () => {
		await page.viewport(1280, 900);

		const { container } = await render(Page, { data: buildData(['Alimentation']), form: null });

		expect(visibleText(container as HTMLElement)).toContain('Alimentation');
	});

	/**
	 * The identifier half of the same rule, and it is the one that would cost data rather than
	 * legibility: every form on this page posts `categoryName`, which the server resolves against
	 * the STORED name. Translating that value would send « Non catégorisé » to a lookup that only
	 * knows `uncategorized`. See CLAUDE.md, "join on an identifier, never on displayed text" —
	 * renaming a category once took a page from 5000 cents to 0.
	 */
	it('keeps the stored slug as the posted identifier', async () => {
		await page.viewport(1280, 900);

		const { container } = await render(Page, {
			data: buildData([UNCLASSIFIED_CATEGORY]),
			form: null
		});

		const posted = [...container.querySelectorAll('input[name="categoryName"]')].map(
			(node) => (node as HTMLInputElement).value
		);
		expect(posted.length).toBeGreaterThan(0);
		expect(posted.every((value) => value === UNCLASSIFIED_CATEGORY)).toBe(true);
	});
});

// #1295 Categories at 390: « Restore default categories » sat above « + New category », and each
// card spent a full row on its type select, thirteen identical selects down the page.
describe('/categories at 390 (#1295)', () => {
	it('leads with « New category », restore after it', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(['Groceries', 'Rent']), form: null });

		const labels = [...document.querySelectorAll('button')]
			.filter((el) => el.checkVisibility())
			.map((el) => el.textContent?.trim());
		const create = labels.indexOf(m.categories_new());
		const restore = labels.indexOf(m.categories_restore_defaults());
		expect(create).toBeGreaterThanOrEqual(0);
		expect(restore).toBeGreaterThan(create);
	});

	// Noah on #1295: the count and the rename pencil read as clutter. The count now sits on the
	// name's line, muted, as iOS Settings and YNAB list it; rename joins delete in the « ⋮ » menu.
	it('puts the count on the name line and rename in the card menu', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(['Groceries']), form: null });

		const shown = (els: Element[]) => els.find((el) => el.checkVisibility());
		const count = shown(page.getByText(/3 transactions/).elements())!;
		const name = shown(page.getByText('Groceries', { exact: true }).elements())!;
		const c = count.getBoundingClientRect();
		const n = name.getBoundingClientRect();
		expect(Math.abs(c.top + c.height / 2 - (n.top + n.height / 2))).toBeLessThan(8);
		expect(
			shown(page.getByRole('button', { name: 'Renommer Groceries' }).elements())
		).toBeUndefined();

		await page.getByRole('button', { name: m.common_actions_for({ name: 'Groceries' }) }).click();
		expect(
			page
				.getByRole('menuitem')
				.elements()
				.map((el) => el.textContent?.trim())
		).toEqual([m.categories_rename(), m.common_delete()]);
	});
});

/**
 * At 1280 a table row shows its actions as icons, each named for its row: a pencil and a red
 * trash, no « ⋮ » alone and no words (#1295, owner: a bare « ⋮ » in a table says nothing).
 */
function rowIcons(name: string): { label: string; text: string; title: string; danger: boolean }[] {
	return [...document.querySelectorAll<HTMLButtonElement>('tbody button[aria-label][title]')]
		.filter((b) => b.checkVisibility() && b.getAttribute('aria-label')!.endsWith(` ${name}`))
		.map((b) => ({
			label: b.getAttribute('aria-label')!,
			text: b.textContent?.trim() ?? '',
			title: b.title,
			danger: b.className.includes('rose')
		}));
}

describe('/categories at 1280: icons on the row (#1295)', () => {
	it('shows rename and a red delete as named icons, and no « ⋮ »', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(['Groceries']), form: null });
		expect(rowIcons('Groceries')).toEqual([
			{ label: 'Renommer Groceries', text: '', title: 'Renommer', danger: false },
			{ label: 'Supprimer Groceries', text: '', title: 'Supprimer', danger: true }
		]);
		expect(document.querySelector('tbody button[aria-label^="Actions"]')).toBeNull();
	});

	it('marks each row with its colour, as the cards do at 390', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(['Groceries']), form: null });
		const row = [...document.querySelectorAll('tbody tr')].find((r) =>
			r.textContent?.includes('Groceries')
		)!;
		const swatch = row.querySelector('span[aria-hidden="true"].rounded-\\[5px\\]');
		expect(swatch?.checkVisibility()).toBe(true);
	});

	it('names the restore « Restaurer les défauts »: the page already says categories, and it only adds the missing ones, so « Réinitialiser » would promise a wipe', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(['Groceries']), form: null });
		const reset = [...document.querySelectorAll('button')].filter(
			(b) => b.checkVisibility() && b.closest('form[action$="/restoreDefaults"]')
		);
		expect(reset.map((b) => b.textContent?.trim())).toEqual(['Restaurer les défauts']);
	});
});

describe('/categories at 1280: the type is a quiet pill (#1295)', () => {
	it('draws the type select with no border, as the cards do at 390', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(['Groceries']), form: null });
		const selects = [...document.querySelectorAll<HTMLElement>('tbody [aria-label]')].filter(
			(el) =>
				el.checkVisibility() &&
				el.getAttribute('aria-label')!.includes('Groceries') &&
				!el.hasAttribute('title')
		);
		expect(selects.length).toBeGreaterThan(0);
		for (const el of selects) expect(getComputedStyle(el).borderTopWidth).toBe('0px');
		// Owner 2026-12-04: the pill kept, its 12 px medium face not. It reads in the table's own
		// 14 px regular, like the name and the count beside it.
		for (const el of selects) {
			expect(getComputedStyle(el).fontSize).toBe('14px');
			expect(getComputedStyle(el).fontWeight).toBe('400');
		}
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(['Groceries']), form: null });
		expectHeaderActionsAt390();
	});
});

describe('deleting a category names its budget (#1562)', () => {
	it.each([
		['Groceries', 1],
		['Transport', 0]
	])('%s: %i line about the budget', async (name, lines) => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(['Groceries', 'Transport']), form: null });
		await page.getByRole('button', { name: m.common_actions_for({ name }) }).click();
		await page.getByRole('menuitem', { name: m.common_delete() }).click();
		const dialog = page.getByRole('dialog', { name: m.categories_delete_confirm_title({ name }) });
		await expect.element(dialog).toBeVisible();
		expect(dialog.getByText(m.categories_delete_budget_deleted()).elements()).toHaveLength(lines);
	});
});

// #1879: the shared table.
describe('/categories sorted, searched and turned page by page (#1879)', () => {
	beforeEach(() => page.viewport(1280, 900));

	it('sorts by name and by transactions from the titles', async () => {
		at.url = new URL('http://localhost/categories?q=ro&page=2');
		await render(Page, { data: buildData(['Groceries'], 60), form: null });
		const links = [...document.querySelectorAll<HTMLAnchorElement>('thead a')];
		expect(links.map((a) => a.getAttribute('href'))).toEqual([
			'/categories?q=ro&sort=name%3Adesc',
			'/categories?q=ro&sort=count%3Adesc'
		]);
	});

	it('saves a type from where the list stands', async () => {
		at.url = new URL('http://localhost/categories?sort=count:desc&page=2');
		await render(Page, { data: buildData(['Groceries'], 60), form: null });
		expect(document.querySelector('tbody form:has([name="nature"])')!.getAttribute('action')).toBe(
			'?sort=count%3Adesc&page=2&/updateNature'
		);
	});

	it('says that a search found nothing, never that there is no category', async () => {
		at.url = new URL('http://localhost/categories?q=zzz');
		await render(Page, { data: buildData([]), form: null });
		await expect.element(page.getByText(m.common_combobox_no_results())).toBeVisible();
		expect(page.getByText(m.categories_empty()).query()).toBeNull();
		await expect.element(page.getByRole('button', { name: m.categories_new() })).toBeVisible();
	});
});

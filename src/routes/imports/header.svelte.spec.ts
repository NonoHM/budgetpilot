import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { pageOf } from '$lib/domain/paging';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { expectHeaderActionsAt390, labelLines } from '$lib/headerActions.testing';

const DATA = {
	cancelled: false,
	collisions: [],
	batches: [],
	paging: pageOf(0, null),
	size: 25
} as unknown as PageData;

// Owner 2026-12-05: the header wrapped by text length, so « New import » sat beside the two links
// in English and dropped under them in French. At 390 the primary action takes its own full-width
// row, as on every other screen, whatever the words. Separates the wrapping row (a button as wide
// as its label) from the stacked one.
describe('/imports header at 390 (#1295)', () => {
	it('gives « Nouvel import » its own full-width row', async () => {
		await page.viewport(390, 844);
		const { container } = await render(Page, { data: DATA, form: null });
		const action = [...(container as HTMLElement).querySelectorAll<HTMLElement>('a')].find(
			(el) => el.textContent?.trim() === 'Nouvel import' && el.checkVisibility()
		)!;
		expect(action).toBeDefined();
		expect(action.getBoundingClientRect().width).toBeGreaterThan(350);
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: DATA, form: null });
		expectHeaderActionsAt390();
	});
});

// Owner 2026-12-27 (#1693): « Connexions bancaires » took two lines and filled its button.
describe('header actions on a narrow phone', () => {
	afterEach(() => overwriteGetLocale(() => 'fr'));
	it.each([
		['fr', 320],
		['fr', 360],
		['en', 320],
		['en', 360]
	] as const)('keeps every label on one line, inside the row (%s, %i)', async (locale, width) => {
		overwriteGetLocale(() => locale);
		await page.viewport(width, 844);
		await render(Page, { data: DATA, form: null });
		const block = document.querySelector<HTMLElement>('[data-header-actions]')!;
		const controls = [...block.querySelectorAll<HTMLElement>('a')];
		expect(controls).toHaveLength(3);
		for (const c of controls) expect(labelLines(c), c.textContent?.trim()).toBe(1);
		const right = Math.max(...controls.map((c) => c.getBoundingClientRect().right));
		expect(right).toBeLessThanOrEqual(block.getBoundingClientRect().right + 0.5);
	});
});

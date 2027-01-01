import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/imports') }));
const going = vi.hoisted(() => ({ to: null as { url: URL } | null }));
vi.mock('$app/state', () => ({ page: at, navigating: going, updated: { current: false } }));

import '../layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import Page from './+page.svelte';

const LONG = `releve-${'tres-long-'.repeat(20)}juin.csv`;
const batch = (n: number, changes: object = {}) => ({
	id: `batch-${n}`,
	fileName: `releve-${n}.csv`,
	source: 'FILE',
	profile: 'generic',
	rowCount: 1234,
	importedRows: 1200,
	duplicateRows: 34,
	invalidRows: 0,
	periodStart: '2026-06-01',
	periodEnd: '2026-06-30',
	createdAt: '2026-07-01T08:59:05.000Z',
	transactionCount: 1200,
	lockedRows: 0,
	accountName: 'BP ···4417',
	columnMapping: null,
	...changes
});
const dataOf = (counted: number, changes: object, more: object) =>
	({
		cancelled: false,
		collisions: [],
		paging: pageOf(counted, at.url.searchParams.get('page'), 25),
		size: 25,
		batches: Array.from({ length: Math.min(counted, 2) }, (_, n) => batch(n, changes)),
		...more
	}) as unknown as PageData;
const show = async (query = '', counted = 60, changes: object = {}, more: object = {}) => {
	at.url = new URL(`http://localhost/imports${query}`);
	return render(Page, { data: dataOf(counted, changes, more), form: null });
};
const seen = (selector: string) =>
	[...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.checkVisibility());

describe('the imports history as a long table (#1879)', () => {
	beforeEach(async () => {
		going.to = null;
		await page.viewport(1280, 900);
	});

	// The placeholder rows took the field away while it was typed in.
	it('keeps the search field while a slow search, sort or page is on its way', async () => {
		going.to = { url: new URL('http://localhost/imports?q=rel') };
		await show();
		await new Promise((done) => setTimeout(done, 500));
		await expect
			.element(page.getByRole('searchbox', { name: m.imports_search() }))
			.toBeInTheDocument();
	});

	// #2025: Settings names the UTC day of the same correspondance.
	it.each(['00:00:00.000', '23:59:59.999'])(
		'dates the remembered columns as Settings does (%s)',
		async (time) => {
			await show('', 1, { columnMapping: { memorisedAt: `2026-08-15T${time}Z`, useCount: 2 } });
			expect(document.body.textContent).toContain(
				m.import_columns_memorised_many({ date: '15 août', count: 2 })
			);
		}
	);

	it('leads from the warning to the two imports it names, however far, and back', async () => {
		const one = { ...batch(1), batchId: 'batch-1', debitCents: 1, creditCents: 0 };
		const alike = {
			collisions: [
				{ first: { ...one, denomination: { currency: 'EUR', exponent: 2 } }, second: one }
			]
		};
		const { rerender } = await show('', 60, {}, alike);
		await expect
			.element(page.getByRole('link', { name: m.imports_collision_only() }))
			.toHaveAttribute('href', '/imports?repeated=1');
		at.url = new URL('http://localhost/imports?repeated=1');
		await rerender({ data: dataOf(2, {}, { ...alike, repeated: true }), form: null });
		await expect
			.element(page.getByRole('link', { name: m.imports_collision_all() }))
			.toHaveAttribute('href', '/imports?');
	});

	it('sorts by date and by file from the titles, and keeps the search', async () => {
		await show('?q=releve&page=2');
		const [date, file] = seen('thead a') as HTMLAnchorElement[];
		expect(seen('thead a')).toHaveLength(2);
		expect(date.getAttribute('href')).toBe('/imports?q=releve&sort=date%3Aasc');
		expect(file.getAttribute('href')).toBe('/imports?q=releve&sort=file%3Aasc');
		expect(date.closest('th')!.getAttribute('aria-sort')).toBe('descending');
	});

	it('says how many there are, offers the size of a page and the next one', async () => {
		await show();
		await expect.element(page.getByText(m.imports_count_many({ count: '60' }))).toBeVisible();
		await expect
			.element(page.getByRole('combobox', { name: m.table_rows_per_page_aria({ count: 25 }) }))
			.toBeVisible();
		expect(seen('a[href="/imports?page=2"]').length).toBeGreaterThan(0);
	});

	it('shows a search that found nothing, never the first-import invitation', async () => {
		await show('?q=nothing', 0);
		await expect.element(page.getByText(m.common_combobox_no_results())).toBeVisible();
		expect(page.getByText(m.imports_empty_title()).query()).toBeNull();
	});

	it('invites to a first import when there is none', async () => {
		await show('', 0);
		await expect.element(page.getByText(m.imports_empty_title())).toBeVisible();
	});

	// A reader who sorted, searched and turned the page comes back to the same rows.
	it('deletes from where the list stands', async () => {
		await show('?q=releve&sort=file:asc&page=2&cancelled=1');
		const bin = seen('tbody button')[0];
		bin.click();
		await expect.element(page.getByRole('dialog')).toBeVisible();
		expect(document.querySelector('form:has([name="batchId"])')!.getAttribute('action')).toBe(
			'?q=releve&sort=file%3Aasc&page=2&/cancel'
		);
	});

	it.each([1024, 1280])('fits its card at %i, a very long file name included', async (width) => {
		await page.viewport(width, 900);
		await show('', 60, { fileName: LONG });
		const table = seen('table')[0];
		expect(table.scrollWidth).toBeLessThanOrEqual(table.parentElement!.clientWidth);
		const file = seen('[data-testid="file-cell"] p')[0];
		expect(file.getAttribute('title')).toBe(LONG);
		expect(file.clientWidth).toBeGreaterThanOrEqual(140);
	});

	it('says the order in words on a phone, where no title can', async () => {
		await page.viewport(390, 844);
		await show('?sort=file:asc', 60, { fileName: LONG });
		await expect
			.element(
				page.getByRole('combobox', {
					name: m.transactions_sort_aria({ order: m.imports_sort_file() })
				})
			)
			.toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
	});

	it('leaves out a period the file did not give', async () => {
		await page.viewport(390, 844);
		await show('', 2, { periodStart: null, periodEnd: null });
		expect(document.body.textContent).not.toContain('n/a');
	});
});

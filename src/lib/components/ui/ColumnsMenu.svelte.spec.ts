import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import type { ColumnRules } from '$lib/domain/tableColumns';
import * as m from '$lib/paraglide/messages';
import ColumnsMenu from './ColumnsMenu.svelte';

type Key = 'day' | 'name' | 'note' | 'price';
const rules: ColumnRules<Key> = {
	cookie: 'bp-columns-test',
	all: ['day', 'name', 'note', 'price'],
	fixed: ['name', 'price'],
	extra: ['note']
};
const labels = { day: 'Day', name: 'Name', note: 'Note', price: 'Price' };

/** The screen's part: it keeps what the menu answers and gives it back. */
async function open(shown: Key[] = ['day', 'name', 'price']) {
	const onchange = vi.fn((next: Key[]) => void view.rerender({ shown: next }));
	const view = await render(ColumnsMenu<Key>, { rules, labels, shown, onchange });
	await page.getByRole('button', { name: m.table_columns() }).click();
	const list = page.getByRole('list');
	await expect.element(list).toBeVisible();
	return { onchange, list };
}
const order = () =>
	[...document.querySelectorAll<HTMLElement>('[data-column]')].map((row) => row.dataset.column);
const box = (name: string) => page.getByRole('checkbox', { name });
const up = (name: string) => page.getByRole('button', { name: m.layout_up({ name }) });
const down = (name: string) => page.getByRole('button', { name: m.layout_down({ name }) });
const said = () => document.querySelector('p[aria-live]')?.textContent;

describe('ColumnsMenu.svelte (#1879)', () => {
	it('lists the columns shown in their order, then the others', async () => {
		await open(['price', 'name']);
		expect(order()).toEqual(['price', 'name', 'day', 'note']);
		await expect.element(box('Price')).toBeChecked();
		await expect.element(box('Note')).not.toBeChecked();
		// Only a column that shows has a place to change.
		await expect.element(up('Note')).not.toBeInTheDocument();
	});

	it('shows and hides a column, and keeps the focus on it', async () => {
		const { onchange } = await open();
		await page.getByText('Note').click();
		expect(onchange).toHaveBeenLastCalledWith(['day', 'name', 'note', 'price']);
		await expect.element(box('Note')).toHaveFocus();
		await userEvent.keyboard(' ');
		expect(onchange).toHaveBeenLastCalledWith(['day', 'name', 'price']);
		await expect.element(box('Note')).toHaveFocus();
	});

	it('never lets a fixed column go', async () => {
		await open();
		await expect.element(box('Name')).toBeDisabled();
		await expect.element(box('Name')).toBeChecked();
		await expect.element(box('Day')).toBeEnabled();
	});

	it('moves a column from the keyboard, says its place and keeps the focus on the same arrow', async () => {
		const { onchange } = await open();
		(up('Price').element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect(onchange).toHaveBeenLastCalledWith(['day', 'price', 'name']);
		await expect.element(up('Price')).toHaveFocus();
		await expect
			.poll(said)
			.toBe(m.layout_status({ name: 'Price', state: m.layout_place({ position: 2, count: 3 }) }));
		await userEvent.keyboard('{Enter}');
		expect(onchange).toHaveBeenLastCalledWith(['price', 'day', 'name']);
		// First: the arrow answers nothing, and still holds the focus.
		await expect.element(up('Price')).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		expect(onchange).toHaveBeenCalledTimes(2);
		await expect.element(up('Price')).toHaveAttribute('aria-disabled', 'true');
		await expect.element(up('Day')).not.toHaveAttribute('aria-disabled', 'true');
	});

	it('stops at the last column shown, not at the last one listed', async () => {
		const { onchange } = await open();
		await expect.element(down('Price')).toHaveAttribute('aria-disabled', 'true');
		await down('Name').click();
		expect(onchange).toHaveBeenLastCalledWith(['day', 'price', 'name']);
	});

	it('brings order and visibility back, and offers it only once something changed', async () => {
		const { onchange } = await open();
		const restore = page.getByRole('button', { name: m.table_columns_restore() });
		await expect.element(restore).not.toBeInTheDocument();
		await page.getByText('Note').click();
		await down('Day').click();
		await restore.click();
		expect(onchange).toHaveBeenLastCalledWith(['day', 'name', 'price']);
		await expect.poll(said).toBe(m.table_columns_restored());
		// The button left with the focus on it: the list takes it.
		await expect.element(box('Day')).toHaveFocus();
		await expect.element(restore).not.toBeInTheDocument();
	});

	it('says so when a column chosen has no room on screen', async () => {
		const view = await render(ColumnsMenu<Key>, {
			rules,
			labels,
			shown: ['day', 'name', 'price'],
			fits: (key) => key !== 'day',
			onchange: () => {}
		});
		await page.getByRole('button', { name: m.table_columns() }).click();
		const row = (key: string) =>
			document.querySelector<HTMLElement>(`[data-column="${key}"]`)?.innerText;
		await expect.poll(() => row('day')).toContain(m.table_columns_aside());
		expect(row('name')).not.toContain(m.table_columns_aside());
		await view.rerender({ fits: () => true });
		await expect.poll(() => row('day')).not.toContain(m.table_columns_aside());
	});

	// The panel of /transactions closes on an Escape that reaches the window.
	it('closes on Escape without telling the page, and gives the focus back', async () => {
		await open();
		const heard = vi.fn();
		window.addEventListener('keydown', heard);
		await userEvent.keyboard('{Escape}');
		window.removeEventListener('keydown', heard);
		await expect.element(page.getByRole('list')).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: m.table_columns() })).toHaveFocus();
		expect(heard).not.toHaveBeenCalled();
	});

	it("gives every control a finger's size", async () => {
		await open(['name', 'day', 'price']);
		const targets = [...document.querySelectorAll<HTMLElement>('button, label')];
		expect(targets.length).toBeGreaterThan(8);
		for (const target of targets)
			expect(
				target.offsetHeight,
				target.getAttribute('aria-label') ?? target.textContent ?? ''
			).toBeGreaterThanOrEqual(44);
	});
});

import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import RowsPerPage from './RowsPerPage.svelte';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto
}));

const clear = () => {
	document.cookie = 'bp-rows=; Max-Age=0; Path=/';
	goto.mockClear();
};
beforeEach(clear);
afterEach(clear);

const pick = async (label: string) => {
	await userEvent.click(page.getByRole('combobox'));
	await userEvent.click(page.getByRole('option', { name: label }));
};

describe('RowsPerPage.svelte (#1879)', () => {
	it('offers 25, 50 and 100, and says the one in use', async () => {
		await render(RowsPerPage, { page: 1, size: 25, hrefOf: () => '/transactions' });
		await expect
			.element(page.getByRole('combobox', { name: 'Lignes par page : 25' }))
			.toBeVisible();
		await userEvent.click(page.getByRole('combobox'));
		await expect.element(page.getByRole('option')).toHaveLength(3);
	});

	it('keeps the choice, and opens the page that holds the first row in view', async () => {
		await render(RowsPerPage, { page: 5, size: 25, hrefOf: (n) => `/transactions?page=${n}` });
		await pick('50 par page');
		expect(document.cookie).toContain('bp-rows=50');
		// Row 101 opened page 5 of 25; it opens page 3 of 50. The server reads the size from the
		// cookie, so the page loads again even where the address stands still.
		expect(goto).toHaveBeenCalledExactlyOnceWith('/transactions?page=3', {
			reset: false,
			refreshAll: true
		});
	});
});

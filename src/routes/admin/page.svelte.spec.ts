import { describe, it, expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import { pageOf } from '$lib/domain/paging';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';
import * as m from '$lib/paraglide/messages';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/admin') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', async () => ({ ...(await import('$lib/testing/navigationStub')) }));

// Tests run in `fr` (the cookie is pinned, see vitest.client.setup.ts), so the literals are French.
function buildData(counted = 2): PageData {
	return {
		currentUserId: 'admin-1',
		reauthAsksCode: false,
		members: [
			{
				id: 'admin-1',
				email: 'admin@example.test',
				role: 'ADMIN',
				createdAt: new Date('2025-03-12T10:00:00.000Z'),
				transactionCount: 0,
				categoryCount: 0,
				budgetCount: 0
			},
			{
				id: 'member-1',
				email: 'member@example.test',
				role: 'USER',
				createdAt: new Date('2025-03-12T10:00:00.000Z'),
				transactionCount: 3,
				categoryCount: 0,
				budgetCount: 0
			}
		],
		paging: pageOf(counted, null)
	} as unknown as PageData;
}

describe('/admin (#1295)', () => {
	it('titles the page « Administration »', async () => {
		render(Page, { data: buildData(), form: null, params: {} });
		const headings = [...document.querySelectorAll('h1')].map((h) => h.textContent?.trim());
		expect(headings).toContain('Administration');
		expect(document.body.textContent).not.toContain('Panel admin');
	});

	it('names each role in the reader’s language, never the stored value', async () => {
		render(Page, { data: buildData(), form: null, params: {} });
		const text = document.body.textContent ?? '';
		expect(text).toContain('Membre');
		expect(text).not.toMatch(/\bUSER\b/);
		expect(text).not.toMatch(/\bADMIN\b/);
	});

	it('writes the creation date the way every other screen does, never as 12/03/2025', async () => {
		render(Page, { data: buildData(), form: null, params: {} });
		const text = document.body.textContent ?? '';
		expect(text).toContain('12 mars 2025');
		expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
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

describe('/admin at 1280: icons on the row (#1295)', () => {
	it('shows reset password and a red delete as named icons, and no « ⋮ »', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(), form: null, params: {} });
		expect(rowIcons('member@example.test')).toEqual([
			// Owner 2026-12-04: a key alone does not say « password »; the word is shown beside it.
			{
				label: 'Réinitialiser le mot de passe member@example.test',
				text: 'Mot de passe',
				title: 'Réinitialiser le mot de passe',
				danger: false
			},
			// Owner 2026-12-04: a worded key beside a bare trash read as two styles in one row; once
			// one action needs its word, both carry one.
			{
				label: 'Supprimer member@example.test',
				text: 'Supprimer',
				title: 'Supprimer',
				danger: true
			}
		]);
		expect(document.querySelector('tbody button[aria-label^="Actions"]')).toBeNull();
		// The key and its word sit on one line: the icon beside the word, not stacked above it.
		const reset = document.querySelector<HTMLElement>(
			'tbody button[aria-label="Réinitialiser le mot de passe member@example.test"]'
		)!;
		const icon = reset.querySelector('svg')!.getBoundingClientRect();
		const box = reset.getBoundingClientRect();
		expect(icon.right).toBeLessThan(box.right - 20);
		expect(Math.abs(icon.top + icon.height / 2 - (box.top + box.height / 2))).toBeLessThan(2);
	});

	// Owner 2026-12-04: the row carrying the icons was taller than « Vous-même »'s. The 44 px targets
	// overhang the cell instead of growing it, so every row of the table has one height.
	it('gives the row with icons the same height as the row without', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(), form: null, params: {} });
		const rows = [...document.querySelector('table')!.querySelectorAll('tbody tr')].map(
			(r) => r.getBoundingClientRect().height
		);
		expect(rows.length).toBeGreaterThan(1);
		expect(Math.max(...rows) - Math.min(...rows)).toBeLessThan(1);
	});

	// Owner 2026-12-04: an « Actions » header over two icons says nothing the icons do not. The
	// header stays for a screen reader's table navigation, hidden like /categories'.
	it('keeps the actions header for assistive tech only', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(), form: null, params: {} });
		const last = [...document.querySelectorAll('thead th')].at(-1)!;
		expect(last.textContent?.trim()).toBe('Actions');
		expect(last.querySelector('span')!.className.split(' ')).toContain('sr-only');
	});
});

describe('/admin at 390: one card anatomy (#1295)', () => {
	// Owner 2026-12-04, « watch the spacing »: the own card had its own padding (18 px against
	// ListCard's 16), its role badge wrapped under a truncated email, and « You » took the right
	// slot the other card gives its « ⋮ ». Both cards now share one anatomy: the email alone on the
	// first line, every badge on the line under it, at the same insets.
	it('lays both user cards out the same way', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(), form: null, params: {} });
		const geometry = ['admin@example.test', 'member@example.test'].map((email) => {
			const name = [...document.querySelectorAll<HTMLElement>('span')].find(
				(el) => el.checkVisibility() && el.textContent?.trim() === email
			)!;
			const card = name.closest<HTMLElement>('.rounded-3xl, [class*="rounded-"]')!;
			const badge = [...card.querySelectorAll<HTMLElement>('span')].find(
				(el) => el.textContent?.trim() === (email.startsWith('admin') ? 'Admin' : 'Membre')
			)!;
			const n = name.getBoundingClientRect();
			const c = card.getBoundingClientRect();
			return {
				left: n.left - c.left,
				top: n.top - c.top,
				badgeBelow: badge.getBoundingClientRect().top >= n.bottom
			};
		});
		expect(geometry[0]).toEqual(geometry[1]);
		expect(geometry[0].badgeBelow).toBe(true);
	});

	it('puts reset password beside delete in the card menu, with no full-width button', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(), form: null, params: {} });
		const wide = [...document.querySelectorAll('button')].filter(
			(b) => b.checkVisibility() && b.textContent?.trim() === 'Réinitialiser le mot de passe'
		);
		expect(wide).toHaveLength(0);
		await page.getByRole('button', { name: 'Actions pour member@example.test' }).click();
		expect(
			page
				.getByRole('menuitem')
				.elements()
				.map((el) => el.textContent?.trim())
		).toEqual(['Réinitialiser le mot de passe', 'Supprimer']);
	});
});

// Owner 2026-12-04: « Vous-même » sat in the actions column, right above another row's password
// and trash, and read as one of them. It names the person, so it goes beside the email, as the
// card does at 390; the own row's actions cell stays empty. Owner 2026-12-05: the badge is one
// short word, « Vous » (« You »).
describe('/admin at 1280: « Vous » beside the email (#1295)', () => {
	it('marks the own row in the email cell, not among the actions', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(), form: null, params: {} });
		const own = [...document.querySelector('table')!.querySelectorAll('tbody tr')].find((r) =>
			r.textContent?.includes('admin@example.test')
		)!;
		const cells = [...own.querySelectorAll('td')];
		const badge = [...cells[0].querySelectorAll('span')].find(
			(e) => e.children.length === 0 && e.textContent?.trim().startsWith('Vous')
		)!;
		expect(badge.textContent?.trim()).toBe('Vous');
		expect(cells.at(-1)!.textContent?.trim()).toBe('');
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(), form: null, params: {} });
		expectHeaderActionsAt390();
	});
});

describe('a long list of members (#1878)', () => {
	const open = async (query: string, counted: number) => {
		at.url = new URL(`http://localhost/admin${query}`);
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(counted), form: null, params: {} });
	};
	const search = () => page.getByRole('searchbox', { name: m.admin_members_search() });
	const role = () => page.getByRole('combobox', { name: m.admin_table_role() });

	it('shows neither search nor filter for a household', async () => {
		await open('', 10);
		await expect.element(page.getByText('10 membres')).toBeVisible();
		expect(search().query()).toBeNull();
		expect(role().query()).toBeNull();
	});

	it('shows both past ten members, and stops the count at ten thousand', async () => {
		await open('', 10_001);
		await expect.element(search()).toBeVisible();
		await expect.element(role()).toBeVisible();
		await expect.element(page.getByText(/^10\s000\+ membres$/)).toBeVisible();
	});

	it('keeps the search in sight when it found one member only', async () => {
		await open('?q=member', 1);
		await expect.element(search()).toHaveValue('member');
		await expect.element(page.getByText('1 membre', { exact: true })).toBeVisible();
	});

	it('comes back to the same search after a member is deleted', async () => {
		await open('?q=member&page=2&/resetPassword', 60);
		const forms = [...document.querySelectorAll('form[method="POST"]')].map((form) =>
			form.getAttribute('action')
		);
		expect(forms).toEqual(['?q=member&page=2&/deleteUser', '?q=member&page=2&/resetPassword']);
	});

	it('cuts a long address rather than push the actions out', async () => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(1024, 900);
		const data = buildData();
		data.members[1].email = `${'a'.repeat(120)}@example.test`;
		await render(Page, { data, form: null, params: {} });
		const table = document.querySelector('table')!;
		const frame = table.parentElement!;
		expect(table.getBoundingClientRect().width).toBeLessThanOrEqual(frame.clientWidth + 1);
	});
});

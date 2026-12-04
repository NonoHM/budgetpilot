import { describe, it, expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';

vi.mock('$app/forms', () => ({ enhance: () => ({}) }));

// Tests run in `fr` (the cookie is pinned, see vitest.client.setup.ts), so the literals are French.
function buildData(aiConfigured: boolean): PageData {
	return {
		currentUserId: 'admin-1',
		reauthAsksCode: false,
		users: [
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
		pagination: { page: 1, totalPages: 1, totalUsers: 2, hasPrevious: false, hasNext: false },
		invitations: [],
		inferenceHalt: null,
		aiConfigured
	} as unknown as PageData;
}

describe('/admin (#1295)', () => {
	it('titles the page « Administration »', async () => {
		render(Page, { data: buildData(false), form: null, params: {} });
		const headings = [...document.querySelectorAll('h1')].map((h) => h.textContent?.trim());
		expect(headings).toContain('Administration');
		expect(document.body.textContent).not.toContain('Panel admin');
	});

	it('names each role in the reader’s language, never the stored value', async () => {
		render(Page, { data: buildData(false), form: null, params: {} });
		const text = document.body.textContent ?? '';
		expect(text).toContain('Membre');
		expect(text).not.toMatch(/\bUSER\b/);
		expect(text).not.toMatch(/\bADMIN\b/);
	});

	it('writes the creation date the way every other screen does, never as 12/03/2025', async () => {
		render(Page, { data: buildData(false), form: null, params: {} });
		const text = document.body.textContent ?? '';
		expect(text).toContain('12 mars 2025');
		expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
	});

	it('offers the AI halt as a secondary action while AI is off, and in red once it runs', async () => {
		await page.viewport(1280, 800);
		const off = await render(Page, { data: buildData(false), form: null, params: {} });
		const halt = () =>
			[...document.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === "Arrêter l'IA" && b.checkVisibility()
			);
		expect(halt()?.className).not.toContain('bg-rose-600');
		off.unmount();

		render(Page, { data: buildData(true), form: null, params: {} });
		expect(halt()?.className).toContain('bg-rose-600');
	});
});

/** At 1280 a row's actions sit in one « ⋮ » menu, as on the cards at 390 (#1295, owner). */
async function openRowMenu(name: string): Promise<(string | undefined)[]> {
	const { page } = await import('vitest/browser');
	const triggers = [
		...document.querySelectorAll(`button[aria-label="Actions pour ${name}"]`)
	].filter((b) => b.checkVisibility()) as HTMLButtonElement[];
	expect(triggers).toHaveLength(1);
	await page.getByRole('button', { name: `Actions pour ${name}` }).click();
	return page
		.getByRole('menuitem')
		.elements()
		.map((el) => el.textContent?.trim());
}

describe('/admin at 1280: delete in the row menu (#1295)', () => {
	it('keeps reset password on the row and puts delete in the row menu', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(false), form: null, params: {} });
		const deleteWords = [...document.querySelectorAll('tbody button')].filter(
			(b) => b.checkVisibility() && b.textContent?.trim() === 'Supprimer'
		);
		expect(deleteWords).toHaveLength(0);
		expect(await openRowMenu('member@example.test')).toEqual(['Supprimer']);
	});
});

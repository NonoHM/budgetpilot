import { describe, it, expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { INSTANCE_SETTING_NAMES } from '$lib/domain/instanceSettings';
import { SETTINGS } from '$lib/server/env/settings';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

vi.mock('$app/forms', () => ({ enhance: () => () => {} }));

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
		aiConfigured,
		panel: null
	} as unknown as PageData;
}

/** The « Paramètres » tab, with every setting at its default. */
function buildSettingsData(aiConfigured: boolean): PageData {
	const rows = Object.fromEntries(
		INSTANCE_SETTING_NAMES.map((name) => {
			const fallback = String(SETTINGS[name].default);
			return [name, { value: fallback, fallback, fixed: false }];
		})
	);
	return {
		...buildData(aiConfigured),
		panel: {
			rows,
			losses: {
				SESSION_TTL_DAYS: {},
				BP_SESSION_IDLE_TIMEOUT_HOURS: {},
				BP_SECURITY_EVENTS_RETENTION_DAYS: {},
				alertMembers: {
					BP_ALERT_BROWSER: 0,
					BP_ALERT_MAIL: 0,
					BP_ALERT_NTFY: 0,
					BP_ALERT_GOTIFY: 0,
					BP_ALERT_APPRISE: 0
				}
			},
			access: { confirmed: false, methods: ['password'] },
			panelOff: false
		}
	} as unknown as PageData;
}

describe('the two tabs (#1737)', () => {
	it.each([
		['members', buildData, 'Membres'],
		['settings', buildSettingsData, 'Paramètres']
	])('marks %s as the page shown', async (_, build, label) => {
		render(Page, { data: build(false), form: null, params: {} });
		const current = [...document.querySelectorAll('main a[aria-current="page"]')];
		expect(current.map((a) => a.textContent?.trim())).toEqual([label]);
	});
});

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
		const off = await render(Page, { data: buildSettingsData(false), form: null, params: {} });
		const halt = () =>
			[...document.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === "Arrêter l'IA" && b.checkVisibility()
			);
		expect(halt()!.className).not.toContain('bg-rose-600');
		off.unmount();

		render(Page, { data: buildSettingsData(true), form: null, params: {} });
		expect(halt()!.className).toContain('bg-rose-600');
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
		await render(Page, { data: buildData(false), form: null, params: {} });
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
		await render(Page, { data: buildData(false), form: null, params: {} });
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
		await render(Page, { data: buildData(false), form: null, params: {} });
		const last = [...document.querySelectorAll('thead th')].at(-1)!;
		expect(last.textContent?.trim()).toBe('Actions');
		expect(last.className.split(' ')).toContain('sr-only');
	});
});

describe('/admin at 390: one card anatomy (#1295)', () => {
	// Owner 2026-12-04, « watch the spacing »: the own card had its own padding (18 px against
	// ListCard's 16), its role badge wrapped under a truncated email, and « You » took the right
	// slot the other card gives its « ⋮ ». Both cards now share one anatomy: the email alone on the
	// first line, every badge on the line under it, at the same insets.
	it('lays both user cards out the same way', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: buildData(false), form: null, params: {} });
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
		await render(Page, { data: buildData(false), form: null, params: {} });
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

// Owner 2026-12-04 « aère cette partie »: the invitation field cut its own placeholder at 220 px,
// and Invitations and AI sat bare on the page under a carded users table. Each section is a card,
// as on Settings, the reference screen, and the field is wide enough to read its hint.
describe('/admin at 1280: sections as cards (#1295)', () => {
	it('cards the invitations and AI sections and widens the invitation field', async () => {
		await page.viewport(1280, 900);
		const settings = await render(Page, { data: buildSettingsData(false), form: null, params: {} });
		expectCard('IA');
		settings.unmount();
		await render(Page, { data: buildData(false), form: null, params: {} });
		expectCard('Invitations');
		function expectCard(heading: string) {
			const h2 = [...document.querySelectorAll<HTMLElement>('h2')].find(
				(el) => el.checkVisibility() && el.textContent?.trim() === heading
			)!;
			const box = h2.closest<HTMLElement>('div[class*="border"]')!;
			expect(getComputedStyle(box).borderTopWidth, heading).toBe('1px');
			expect(box.className, heading).not.toContain('border-t ');
		}
		const field = [...document.querySelectorAll<HTMLInputElement>('input[name="email"]')].find(
			(el) => el.checkVisibility()
		)!;
		expect(field.getBoundingClientRect().width).toBeGreaterThanOrEqual(320);
	});
});

// Owner 2026-12-04: « Vous-même » sat in the actions column, right above another row's password
// and trash, and read as one of them. It names the person, so it goes beside the email, as the
// card does at 390; the own row's actions cell stays empty. Owner 2026-12-05: the badge is one
// short word, « Vous » (« You »).
describe('/admin at 1280: « Vous » beside the email (#1295)', () => {
	it('marks the own row in the email cell, not among the actions', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(false), form: null, params: {} });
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
		await render(Page, { data: buildData(false), form: null, params: {} });
		expectHeaderActionsAt390();
	});
});

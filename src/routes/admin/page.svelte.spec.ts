import { describe, it, expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import { pageOf } from '$lib/domain/paging';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';
import { toggleAmounts } from '$lib/money/amountsHidden.svelte';
import * as m from '$lib/paraglide/messages';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/admin') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', async () => ({ ...(await import('$lib/testing/navigationStub')) }));

const account = {
	lastSeenAt: null,
	sessionCount: 0,
	tokenCount: 0,
	twoFactor: false,
	mustChangePassword: false
};

// Tests run in `fr` (the cookie is pinned, see vitest.client.setup.ts), so the literals are French.
function buildData(counted = 2): PageData {
	return {
		currentUserId: 'admin-1',
		reauthAsksCode: false,
		temporaryPasswordHours: 24,
		members: [
			{
				id: 'admin-1',
				email: 'admin@example.test',
				role: 'ADMIN',
				createdAt: new Date('2025-03-12T10:00:00.000Z'),
				transactionCount: 0,
				categoryCount: 0,
				budgetCount: 0,
				...account
			},
			{
				id: 'member-1',
				email: 'member@example.test',
				role: 'USER',
				createdAt: new Date('2025-03-12T10:00:00.000Z'),
				transactionCount: 3,
				categoryCount: 0,
				budgetCount: 0,
				...account,
				lastSeenAt: new Date('2025-06-04T10:00:00.000Z'),
				sessionCount: 2,
				tokenCount: 1,
				twoFactor: true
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

// Owner 2026-12-30: three actions or more go in the shared menu. Two of them stood on the row before.
describe('/admin at 1280: one menu on the row (#1878)', () => {
	it('names each menu for its row, and gives none to the own row', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: buildData(), form: null, params: {} });
		const menus = [...document.querySelectorAll('tbody button[aria-label]')].map((button) =>
			button.getAttribute('aria-label')
		);
		expect(menus).toEqual(['Actions pour member@example.test']);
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
		).toEqual([
			'Voir la fiche',
			'Nommer administrateur',
			'Réinitialiser le mot de passe',
			'Déconnecter partout',
			'Suspendre',
			'Supprimer'
		]);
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
		expect(forms).toEqual(
			['setRole', 'suspendUser', 'deleteUser', 'resetPassword'].map(
				(name) => `?q=member&page=2&/${name}`
			)
		);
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

// Owner 2026-12-30: a click on a row opens all there is to know of the account, and its actions.
describe('the card of a member (#1878)', () => {
	const open = async (width = 1280, form: object | null = null, data = buildData()) => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(width, 900);
		await render(Page, { data, form: form as never, params: {} });
	};
	const card = (email = 'member@example.test') => page.getByRole('dialog', { name: email });
	const lines = () =>
		[...document.querySelectorAll('[role="dialog"] dl > div')].map((line) =>
			[...line.children].map((part) => part.textContent)
		);
	/** The lines that can be changed: what they are about, where it stands, and what pressing does. */
	const changes = () =>
		[...document.querySelectorAll('[role="dialog"] li > button')].map((line) =>
			[...line.querySelectorAll('span')].map((part) => part.textContent?.trim())
		);
	const foot = () =>
		[...document.querySelectorAll('[role="dialog"] [data-card-foot] button')].map((button) => [
			button.querySelector('svg')?.getAttribute('data-icon'),
			button.textContent?.trim()
		]);

	it('opens from anywhere on the row, with what the list already read', async () => {
		await open();
		document.querySelectorAll<HTMLElement>('tbody tr')[1].querySelectorAll('td')[2].click();
		await expect.element(card()).toBeVisible();
		expect(changes()).toEqual([
			['Rôle', 'Membre', 'Nommer administrateur'],
			['Mot de passe', 'Choisi par le membre', 'Réinitialiser le mot de passe'],
			['Sessions ouvertes', '2', 'Déconnecter partout']
		]);
		expect(lines()).toEqual([
			['Créé le', '12 mars 2025'],
			['Dernière activité', '4 juin 2025'],
			['Authentification à deux facteurs', 'Activée'],
			["Jetons d'accès", '1'],
			['Transactions', '3'],
			['Catégories', '0'],
			['Budgets', '0']
		]);
	});

	it('opens from the keyboard, and gives the focus back', async () => {
		await open();
		const email = page.getByRole('button', { name: 'member@example.test', exact: true });
		(email.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(card()).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(email).toHaveFocus();
	});

	it('does not open under the menu of the row', async () => {
		await open();
		const menu = page.getByRole('button', { name: 'Actions pour member@example.test' });
		// The bare click of a screen reader, with no pointer before it, goes up to the row.
		(menu.element() as HTMLElement).click();
		await expect.element(page.getByRole('menuitem', { name: 'Voir la fiche' })).toBeVisible();
		expect(card().query()).toBeNull();
	});

	it('does not open at the end of a selected text', async () => {
		await open();
		const cell = document.querySelectorAll<HTMLElement>('tbody tr')[1].querySelectorAll('td')[2];
		getSelection()!.selectAllChildren(cell);
		cell.click();
		await new Promise((done) => setTimeout(done, 100));
		expect(card().query()).toBeNull();
		getSelection()!.removeAllRanges();
	});

	it('opens from a card at 390', async () => {
		await open(390);
		await page
			.getByRole('listitem')
			.getByRole('button', { name: /^member@example\.test/ })
			.click();
		await expect.element(card()).toBeVisible();
	});

	it('gives way to the question it asks, about the same member', async () => {
		await open();
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await card().getByRole('button', { name: 'Supprimer' }).click();
		await expect
			.element(page.getByRole('dialog', { name: m.admin_delete_confirm_title() }))
			.toBeVisible();
		const named = [...document.querySelectorAll<HTMLInputElement>('[name="targetUserId"]')];
		expect(named.map(({ value }) => value)).toEqual(['', '', 'member-1', '']);
	});

	const menuItems = () =>
		page
			.getByRole('menuitem')
			.elements()
			.map((item) => item.textContent?.trim());
	const suspended = () => {
		const data = buildData();
		Object.assign(data.members[1], {
			suspendedAt: new Date('2025-06-10T10:00:00.000Z'),
			sessionCount: 0,
			tokenCount: 0
		});
		return data;
	};

	it('offers to end the sessions only where there is one, and to suspend (#2032, #252)', async () => {
		const data = buildData();
		const menu = page.getByRole('button', { name: 'Actions pour member@example.test' });
		await open(1280, null, data);
		await menu.click();
		await expect.element(page.getByRole('menuitem', { name: 'Suspendre' })).toBeVisible();
		expect(menuItems()).toEqual([
			'Voir la fiche',
			'Nommer administrateur',
			'Réinitialiser le mot de passe',
			'Déconnecter partout',
			'Suspendre',
			'Supprimer'
		]);
	});

	it('does not offer it to whoever has none', async () => {
		const data = buildData();
		Object.assign(data.members[1], { sessionCount: 0, tokenCount: 0 });
		await open(1280, null, data);
		await page.getByRole('button', { name: 'Actions pour member@example.test' }).click();
		await expect.element(page.getByRole('menuitem', { name: 'Suspendre' })).toBeVisible();
		expect(menuItems()).not.toContain('Déconnecter partout');
	});

	it.each([1280, 390])(
		'at %i, says who is suspended, on the list and on the card',
		async (width) => {
			await open(width, null, suspended());
			const list = page.getByRole(width === 390 ? 'listitem' : 'row');
			await expect.element(list.getByText('Suspendu', { exact: true })).toBeVisible();
			await list.getByRole('button', { name: /^member@example\.test/ }).click();
			await expect.element(card().getByText('Suspendu', { exact: true })).toBeVisible();
			expect(lines()).toContainEqual(['Suspendu depuis', '10 juin 2025']);
			// What a suspended account has no use for is not offered.
			expect(changes()).toEqual([]);
			expect(lines()).toContainEqual(['Rôle', 'Membre']);
			expect(lines()).toContainEqual(['Sessions ouvertes', '0']);
			expect(foot()).toEqual([
				['reactivate', 'Réactiver'],
				['delete', 'Supprimer']
			]);
		}
	);

	it.each([
		['Suspendre', 'suspendUser', 'Suspendre ce compte ?', false],
		['Déconnecter partout', 'endSessions', 'Déconnecter ce membre partout ?', false],
		['Réactiver', 'reactivateUser', 'Réactiver ce compte ?', true]
	])('%s asks first, and names the member', async (action, posted, title, out) => {
		await open(1280, null, out ? suspended() : buildData());
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await card().getByRole('button', { name: action }).click();
		const question = page.getByRole('dialog', { name: title });
		await expect.element(question).toBeVisible();
		const form =
			question.element().closest('form') ?? document.querySelector(`form[action$="/${posted}"]`)!;
		expect(form.getAttribute('action')).toBe(`?&/${posted}`);
		expect(form.querySelector<HTMLInputElement>('[name="targetUserId"]')!.value).toBe('member-1');
		await expect
			.element(question.getByLabelText('Confirmez avec votre mot de passe'))
			.toBeVisible();
	});

	it('says what a suspended administrator also loses', async () => {
		const data = buildData();
		data.members[1].role = 'ADMIN';
		await open(1280, null, data);
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await card().getByRole('button', { name: 'Suspendre' }).click();
		await expect.element(page.getByText(m.admin_access_invitations())).toBeVisible();
	});

	it.each([
		['until when it works', 60_000, /^Temporaire, avant le /],
		['that it no longer works', -60_000, /^Temporaire, plus valable$/],
		['the same of one from before the upgrade', null, /^Temporaire, plus valable$/]
	])('says of a temporary password %s (#1429)', async (_what, left, said) => {
		const data = buildData();
		data.members[1].mustChangePassword = true;
		data.members[1].temporaryPasswordExpiresAt = left === null ? null : new Date(Date.now() + left);
		await open(1280, null, data);
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await expect.element(card()).toBeVisible();
		expect(changes()).toContainEqual([
			'Mot de passe',
			expect.stringMatching(said),
			'Réinitialiser le mot de passe'
		]);
	});

	it('says when the password is a temporary one, and offers no action on the own account', async () => {
		const data = buildData();
		data.members[0].mustChangePassword = true;
		await open(1280, null, data);
		document.querySelectorAll<HTMLElement>('tbody tr')[0].click();
		await expect.element(card('admin@example.test')).toBeVisible();
		expect(lines()).toContainEqual(['Mot de passe', 'Temporaire, plus valable']);
		expect(lines()).toContainEqual(['Dernière activité', 'Inconnue']);
		expect(
			card('admin@example.test').getByRole('button', { name: 'Supprimer' }).query()
		).toBeNull();
	});

	// #438. What is posted is the role asked for, not « the other one »: sent twice, it changes once.
	it.each([
		['USER', 'Nommer administrateur', 'Nommer ce membre administrateur ?', 'ADMIN'],
		['ADMIN', "Retirer le rôle d'administrateur", "Retirer le rôle d'administrateur ?", 'USER']
	] as const)('changes the role of a %s from its card', async (role, action, title, asked) => {
		const data = buildData();
		data.members[1].role = role;
		await open(1280, null, data);
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await card().getByRole('button', { name: action }).click();
		const question = page.getByRole('dialog', { name: title });
		await expect.element(question).toMatchTextContent('member@example.test');
		expect(question.element().querySelector('input[type="password"]')).not.toBeNull();
		const form = question.element().closest('form')!;
		expect(form.getAttribute('action')).toContain('/setRole');
		expect(Object.fromEntries(new FormData(form))).toMatchObject({
			targetUserId: 'member-1',
			role: asked
		});
	});

	// Owner 2027-01-01: five actions in a list at the foot piled up. Each one that changes a line is that
	// line, and the foot keeps the two that are about the whole account, however many lines come.
	it.each([390, 320])('changes a line where it is read, at %i', async (width) => {
		const data = buildData();
		data.members[1].role = 'ADMIN';
		await open(width, null, data);
		await page
			.getByRole('listitem')
			.getByRole('button', { name: /^member@example\.test/ })
			.click();
		await expect.element(card()).toBeVisible();
		expect(changes()[0]).toEqual(['Rôle', 'Admin', "Retirer le rôle d'administrateur"]);
		expect(foot()).toEqual([
			['suspend', 'Suspendre'],
			['delete', 'Supprimer']
		]);
		const boxes = (within: string) =>
			[...document.querySelectorAll(`[role="dialog"] ${within}`)].map((b) =>
				b.getBoundingClientRect()
			);
		const [rows, buttons] = [boxes('li > button'), boxes('[data-card-foot] button')];
		for (const { height } of [...rows, ...buttons]) expect(height).toBeGreaterThanOrEqual(44);
		expect(new Set(buttons.map(({ top }) => top)).size).toBe(1);
		expect(buttons[0].width).toBeCloseTo(buttons[1].width, 0);
	});

	it('offers no change of role on the own account', async () => {
		await open();
		document.querySelectorAll<HTMLElement>('tbody tr')[0].click();
		const own = card('admin@example.test');
		await expect.element(own).toBeVisible();
		expect(own.getByRole('button', { name: /administrateur/ }).query()).toBeNull();
	});

	it('says that the role changed', async () => {
		await open(390, { roleSuccess: 'Rôle modifié.' });
		await expect.element(page.getByText('Rôle modifié.')).toBeVisible();
	});

	// #836: whoever holds the password shown next signs in as the member, unless a code is asked.
	it.each([
		['the code still asked', true, 'Toujours demandée', m.admin_reset_opens_account],
		['that it opens the account', false, m.admin_reset_opens_account(), m.admin_reset_code_asked]
	])('says before a reset %s', async (_what, twoFactor, said, unsaid) => {
		const data = buildData();
		data.members[1].twoFactor = twoFactor;
		await open(1280, null, data);
		document.querySelectorAll<HTMLElement>('tbody tr')[1].click();
		await card().getByRole('button', { name: m.admin_reset_password() }).click();
		const question = page.getByRole('dialog', { name: m.admin_reset_confirm_title() });
		await expect.element(question).toMatchTextContent('Une connexion, sous 1 jour');
		await expect.element(question).toMatchTextContent(said);
		await expect.element(question).not.toMatchTextContent(unsaid());
	});

	it('shows a temporary password until its own button closes it', async () => {
		await open(1280, {
			temporaryPassword: 'Lantern-42',
			temporaryPasswordExpiresAt: new Date('2027-01-02T10:00:00.000Z'),
			resetTargetEmail: 'member@example.test'
		});
		const shown = page.getByRole('dialog', { name: m.admin_temp_password_title() });
		await expect.element(shown).toMatchTextContent('Lantern-42');
		await expect.element(shown).toMatchTextContent('member@example.test');
		await expect.element(shown).toMatchTextContent(/Une seule connexion, avant le 2 janv/);
		await userEvent.keyboard('{Escape}');
		await expect.element(shown).toBeVisible();
		await shown.getByRole('button', { name: m.api_done() }).click();
		await expect.element(shown).not.toBeInTheDocument();
	});
});

describe('the name a member gave (#1905)', () => {
	const named = () => {
		const data = buildData();
		Object.assign(data.members[1], {
			firstName: 'Paul',
			lastName: 'Mercier',
			birthDate: new Date('1985-03-12T00:00:00.000Z')
		});
		return data;
	};

	it.each([390, 1280])('leads the row and the card, over the email, at %i', async (width) => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(width, 900);
		await render(Page, { data: named(), form: null, params: {} });
		await page.getByRole('button', { name: /^Paul Mercier.*member@example\.test/ }).click();
		const card = page.getByRole('dialog', { name: 'Paul Mercier' });
		await expect.element(card.getByText('member@example.test')).toBeVisible();
		await expect.element(card.getByText('12 mars 1985')).toBeVisible();
	});

	it('hides the date of birth in discreet mode, and leaves its line out when there is none', async () => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(1280, 900);
		toggleAmounts();
		try {
			await render(Page, { data: named(), form: null, params: {} });
			await page
				.getByRole('button', { name: /Paul Mercier/ })
				.first()
				.click();
			await expect.element(page.getByRole('dialog')).not.toMatchTextContent('1985');
		} finally {
			toggleAmounts();
			document.cookie = 'bp-amounts=; path=/; max-age=0';
		}
		await userEvent.keyboard('{Escape}');
		await page.getByRole('button', { name: 'admin@example.test' }).first().click();
		await expect.element(page.getByRole('dialog')).not.toMatchTextContent(m.profile_birth_short());
	});

	it.each([390, 1280])('hides who the administrator is in discreet mode, at %i', async (width) => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(width, 900);
		toggleAmounts();
		try {
			await render(Page, { data: named(), form: null, params: {} });
			const own = page.getByRole('button', { name: /●●●●/ });
			await expect.element(page.getByText('member@example.test').first()).toBeInTheDocument();
			expect(document.body.innerHTML).not.toContain('admin@example.test');
			await own.first().click();
			await expect.element(page.getByRole('dialog', { name: '●●●●' })).toBeVisible();
			expect(document.body.innerHTML).not.toContain('admin@example.test');
		} finally {
			toggleAmounts();
			document.cookie = 'bp-amounts=; path=/; max-age=0';
		}
	});

	it('is said again before the account is deleted or its password reset', async () => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(1280, 900);
		await render(Page, { data: named(), form: null, params: {} });
		for (const action of [m.common_delete(), m.admin_reset_password()]) {
			await page.getByRole('button', { name: /^Paul Mercier/ }).click();
			await page.getByRole('dialog').getByRole('button', { name: action }).click();
			const question = page.getByRole('dialog');
			await expect.element(question).toMatchTextContent(/Paul Mercier.*member@example\.test/);
			await userEvent.keyboard('{Escape}');
			await expect.element(question).not.toBeInTheDocument();
		}
	});

	it('gives a row with a name the height of the others', async () => {
		at.url = new URL('http://localhost/admin');
		await page.viewport(1280, 900);
		await render(Page, { data: named(), form: null, params: {} });
		const heights = [...document.querySelectorAll('tbody tr')].map(
			(row) => row.getBoundingClientRect().height
		);
		expect(Math.abs(heights[0] - heights[1])).toBeLessThanOrEqual(1);
	});
});

it('says after a deletion that the member’s bank consent was not withdrawn (#832)', async () => {
	const form = { deleteSuccess: m.admin_delete_success(), consentKept: true };
	await render(Page, { data: buildData(), form: form as never, params: {} });
	await expect.element(page.getByText(m.admin_delete_success(), { exact: true })).toBeVisible();
	await expect
		.element(page.getByRole('alert').getByText(m.admin_delete_consent_kept(), { exact: true }))
		.toBeVisible();
});

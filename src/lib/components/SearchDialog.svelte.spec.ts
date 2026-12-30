import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import SearchDialog from './SearchDialog.svelte';

const NAMES = {
	categories: [
		{ id: 'c1', name: 'Restauration' },
		{ id: 'c2', name: 'Loisirs & sorties' }
	],
	accounts: [{ id: 'a1', name: 'Livret A' }],
	tags: [{ id: 't1', name: 'Vacances' }],
	api: false
};
const ROW = {
	id: 'x1',
	date: '2026-07-04',
	label: 'RESTAURANT LE ZINC',
	category: 'Restauration',
	amountMinor: -4250,
	currency: 'EUR',
	exponent: 2
};

const asked: string[] = [];
let namesAnswer: () => Promise<Response>;
let rowsAnswer: (q: string) => Promise<Response>;

/** Kept on the page: a followed link would leave the test's own. */
const followed: string[] = [];
function follow(event: MouseEvent): void {
	const link = (event.target as Element).closest('a');
	if (!link) return;
	event.preventDefault();
	followed.push(link.getAttribute('href')!);
}

beforeEach(async () => {
	await page.viewport(1280, 800);
	asked.length = 0;
	followed.length = 0;
	document.cookie = 'bp-recent=; path=/; max-age=0';
	namesAnswer = async () => Response.json(NAMES);
	rowsAnswer = async (q) => Response.json({ rows: /^rest/i.test(q) ? [ROW] : [], more: false });
	vi.stubGlobal('fetch', (input: string) => {
		const url = new URL(input, location.origin);
		if (url.pathname === '/search') return namesAnswer();
		asked.push(url.searchParams.get('q')!);
		return rowsAnswer(url.searchParams.get('q')!);
	});
	document.addEventListener('click', follow);
});
afterEach(() => {
	vi.unstubAllGlobals();
	document.removeEventListener('click', follow);
});

const dialog = () => page.getByRole('dialog', { name: 'Rechercher' });
const field = () => page.getByRole('combobox', { name: 'Rechercher' });
/** Each group with its lines, as read. */
const shown = () =>
	[...document.querySelectorAll('[role=dialog] [data-command-group]')].map((group) => [
		group.querySelector('[data-command-group-heading]')!.textContent!.trim(),
		...[...group.querySelectorAll('[role=option]')].map((line) =>
			line.textContent!.trim().replace(/\s+/g, ' ')
		)
	]);
const selected = () =>
	document.querySelector('[role=option][aria-selected=true]')?.getAttribute('href');

describe('the general search', () => {
	it('opens on Ctrl+K with the focus in the field, and gives it back on Escape', async () => {
		const before = document.body.appendChild(document.createElement('button'));
		before.focus();
		await render(SearchDialog, { isAdmin: false });
		await expect.element(dialog()).not.toBeInTheDocument();
		await userEvent.keyboard('{Control>}k{/Control}');
		await expect.element(field()).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(dialog()).not.toBeInTheDocument();
		expect(document.activeElement).toBe(before);
		before.remove();
	});

	it('closes on a second Ctrl+K', async () => {
		await render(SearchDialog, { isAdmin: false });
		await userEvent.keyboard('{Control>}k{/Control}');
		await expect.element(field()).toHaveFocus();
		await userEvent.keyboard('{Control>}k{/Control}');
		await expect.element(dialog()).not.toBeInTheDocument();
	});

	it("leaves the browser's own shortcuts alone", async () => {
		await render(SearchDialog, { isAdmin: false, open: true });
		await expect.element(field()).toHaveFocus();
		const pressed = (init: KeyboardEventInit) => {
			const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
			document.activeElement!.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(pressed({ key: 'p', ctrlKey: true })).toBe(false);
		// The arrows are the list's.
		expect(pressed({ key: 'ArrowDown' })).toBe(true);
	});

	it('takes the focus again when it is reopened while it is still leaving', async () => {
		await render(SearchDialog, { isAdmin: false });
		await userEvent.keyboard('{Control>}k{/Control}');
		await expect.element(field()).toHaveFocus();
		const press = () =>
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
		press();
		await tick();
		(document.activeElement as HTMLElement).blur();
		press();
		await expect.element(field()).toHaveFocus();
	});

	it('does not open over another dialog', async () => {
		const other = document.body.appendChild(document.createElement('div'));
		other.setAttribute('aria-modal', 'true');
		await render(SearchDialog, { isAdmin: false });
		await userEvent.keyboard('{Control>}k{/Control}');
		await new Promise((done) => setTimeout(done, 100));
		await expect.element(dialog()).not.toBeInTheDocument();
		other.remove();
	});

	it('finds names, settings by an everyday word, and transactions last', async () => {
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('rest');
		await vi.waitFor(() =>
			expect(shown()).toEqual([
				['Catégories', 'Restauration'],
				['Paramètres', 'Sauvegarde et restauration Données'],
				[
					'Transactions',
					expect.stringMatching(/^RESTAURANT LE ZINC 4 juil\..* · Restauration −42,50\s€$/),
					'Tout voir'
				]
			])
		);
		await field().fill('mdp');
		await vi.waitFor(() =>
			expect(shown()).toEqual([['Paramètres', 'Mot de passe Compte et sécurité']])
		);
	});

	it('opens the selected line with Enter, and remembers it without its name', async () => {
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('loisirs');
		await vi.waitFor(() =>
			expect(selected()).toBe('/transactions?category=Loisirs%20%26%20sorties')
		);
		await userEvent.keyboard('{Enter}');
		await expect.element(dialog()).not.toBeInTheDocument();
		expect(followed).toEqual(['/transactions?category=Loisirs%20%26%20sorties']);
		expect(document.cookie).toContain('bp-recent=category_c2');
		expect(document.cookie).not.toMatch(/loisirs/i);
	});

	it('shows what was opened last, but not an id that is not among the names of this member', async () => {
		document.cookie = 'bp-recent=category_c1.category_theirs.page_budgets; path=/';
		await render(SearchDialog, { isAdmin: false, open: true });
		await vi.waitFor(() =>
			expect(shown()).toEqual([
				['Récents', 'Restauration Catégorie', 'Budgets'],
				['Pages', 'Tableau de bord', 'Transactions', 'Échéances', 'Importer un relevé Imports']
			])
		);
	});

	it('asks for transactions once the typing pauses, and drops an overtaken answer', async () => {
		let slow!: (response: Response) => void;
		rowsAnswer = (q) =>
			q === 'rest'
				? new Promise((done) => (slow = done))
				: Promise.resolve(Response.json({ rows: [], more: false }));
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('r');
		await field().fill('rest');
		await vi.waitFor(() => expect(asked).toEqual(['rest']));
		await field().fill('zzz');
		await vi.waitFor(() => expect(asked).toEqual(['rest', 'zzz']));
		slow(Response.json({ rows: [ROW], more: false }));
		await new Promise((done) => setTimeout(done, 200));
		await expect.element(dialog().getByText('Aucun résultat pour « zzz »').first()).toBeVisible();
		expect(shown()).toEqual([]);
	});

	it('selects a transaction that is the only answer', async () => {
		rowsAnswer = async () => Response.json({ rows: [ROW], more: false });
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('le zinc');
		await vi.waitFor(() => expect(selected()).toBe('/transactions?q=le%20zinc&selected=x1'));
	});

	it('still finds pages when the server does not answer, and leads to Transactions', async () => {
		namesAnswer = rowsAnswer = async () => new Response('', { status: 500 });
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('budget');
		await vi.waitFor(() =>
			expect(shown()).toEqual([
				['Pages', 'Budgets'],
				['Transactions', 'Chercher dans les transactions']
			])
		);
		await expect
			.element(dialog().getByText('Catégories, comptes et étiquettes indisponibles.'))
			.toBeVisible();
	});

	it('shows the admin screens to an admin, and the API page where the API is on', async () => {
		const view = await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('membres');
		await expect
			.element(dialog().getByText('Aucun résultat pour « membres »').first())
			.toBeVisible();
		await view.rerender({ isAdmin: true, open: true });
		await vi.waitFor(() => expect(shown()[0]?.[1]).toBe('Membres Administration'));
		await field().fill('jeton');
		// The page of the instance's API settings, and not the member's own, which is closed.
		await vi.waitFor(() =>
			expect(shown().map((hit) => hit[1])).toEqual(['Accès API Administration'])
		);
		await view.unmount();
		namesAnswer = async () => Response.json({ ...NAMES, api: true });
		await render(SearchDialog, { isAdmin: false, open: true });
		await field().fill('jeton');
		await vi.waitFor(() => expect(shown()[0]?.[1]).toBe('Accès API Compte et sécurité'));
	});

	it('keeps Tab between the field and the close button', async () => {
		await render(SearchDialog, { isAdmin: false, open: true });
		await expect.element(field()).toHaveFocus();
		await userEvent.keyboard('{Tab}');
		await expect.element(page.getByRole('button', { name: 'Fermer' })).toHaveFocus();
		await userEvent.keyboard('{Tab}');
		await expect.element(field()).toHaveFocus();
		await userEvent.keyboard('{Tab}{Enter}');
		await expect.element(dialog()).not.toBeInTheDocument();
		expect(followed).toEqual([]);
	});
});

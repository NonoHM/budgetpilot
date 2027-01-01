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
/** What the server answers to a phrase read as filters. */
let phraseAnswer: () => Promise<Response>;
const phrasesAsked: string[] = [];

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
	phrasesAsked.length = 0;
	phraseAnswer = async () => Response.json({ rows: [], more: false });
	document.cookie = 'bp-recent=; path=/; max-age=0';
	namesAnswer = async () => Response.json(NAMES);
	rowsAnswer = async (q) =>
		Response.json({ rows: ROW.label.toLowerCase().includes(q) ? [ROW] : [], more: false });
	vi.stubGlobal('fetch', (input: string) => {
		const url = new URL(input, location.origin);
		if (url.pathname === '/search') return namesAnswer();
		if ([...url.searchParams.keys()].some((name) => name !== 'q')) {
			phrasesAsked.push(url.search);
			return phraseAnswer();
		}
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

	describe('a phrase', () => {
		const filtered = () => shown().find(([title]) => title === 'Transactions filtrées');

		it('says what it understood first, lists those transactions, and opens them filtered', async () => {
			phraseAnswer = async () => Response.json({ rows: [ROW], more: false });
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restauration juillet 2026');
			const list = '/transactions?category=Restauration&from=2026-07-01&to=2026-07-31';
			await vi.waitFor(() =>
				expect(shown()).toEqual([
					['Transactions filtrées', 'Restauration · juillet 2026'],
					['Transactions', expect.stringMatching(/^RESTAURANT LE ZINC/), 'Tout voir']
				])
			);
			expect(phrasesAsked).toEqual([list.replace('/transactions', '')]);
			// Two filters and no word left: no scan of every label first.
			expect(asked).toEqual([]);
			expect(
				[...document.querySelectorAll('[role=option]')].map((line) => line.getAttribute('href'))
			).toEqual([list, `${list}&selected=x1`, list]);
			expect(selected()).toBe(list);
			await userEvent.keyboard('{Enter}');
			expect(followed).toEqual([list]);
			// What was typed is kept nowhere, so a phrase is not among the last lines opened.
			expect(document.cookie).not.toMatch(/bp-recent=./);
		});

		it('asks once for a phrase, however long the window stays open', async () => {
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restauration juillet 2026');
			await vi.waitFor(() => expect(phrasesAsked).toHaveLength(1));
			await new Promise((resolve) => setTimeout(resolve, 700));
			expect([asked, phrasesAsked]).toEqual([
				['restauration juillet 2026'],
				[expect.stringContaining('category=Restauration')]
			]);
		});

		it('shows the words left as a text, and says when nothing matches', async () => {
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('lidl restauration juillet 2026');
			await vi.waitFor(() =>
				expect(shown()).toEqual([
					['Transactions filtrées', 'Restauration · juillet 2026 · « lidl » Aucune transaction']
				])
			);
		});

		it('tells a category from a tag of the same name', async () => {
			namesAnswer = async () =>
				Response.json({ ...NAMES, tags: [{ id: 't2', name: 'Restauration' }] });
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restauration juillet 2026');
			await vi.waitFor(() =>
				expect(filtered()).toEqual([
					'Transactions filtrées',
					'Restauration · juillet 2026 Catégorie · Aucune transaction',
					'Restauration · juillet 2026 Étiquette · Aucune transaction'
				])
			);
		});

		it('leaves a lone name to its own line, found by an everyday word too', async () => {
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('loisirs');
			await vi.waitFor(() => expect(shown()).toEqual([['Catégories', 'Loisirs & sorties']]));
			await field().fill('resto');
			await vi.waitFor(() => expect(shown()).toEqual([['Catégories', 'Restauration']]));
		});

		it('puts a guess from a slip after what matches as typed', async () => {
			namesAnswer = async () => Response.json({ ...NAMES, tags: [{ id: 't2', name: 'Raports' }] });
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('rapports');
			await vi.waitFor(() => expect(filtered()).toBeDefined());
			expect(shown()[0]).toEqual(['Pages', 'Rapports']);
		});

		it('gives a guess and the word itself, and lists what the word finds', async () => {
			phraseAnswer = async () =>
				Response.json({
					rows: phrasesAsked.at(-1)!.includes('q=') ? [{ ...ROW, label: 'RESTAURANTS' }] : [],
					more: false
				});
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restauratoin juillet 2026');
			await vi.waitFor(() =>
				expect(shown()).toEqual([
					[
						'Transactions filtrées',
						'Restauration · juillet 2026 Aucune transaction',
						'Juillet 2026 · « restauratoin »'
					],
					['Transactions', expect.stringMatching(/^RESTAURANTS/), 'Tout voir']
				])
			);
		});

		it('still tries the phrase when the search by label fails', async () => {
			rowsAnswer = async () => new Response(null, { status: 500 });
			phraseAnswer = async () => Response.json({ rows: [ROW], more: false });
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restauration juillet 2026');
			await vi.waitFor(() =>
				expect(shown().at(-1)).toEqual([
					'Transactions',
					expect.stringMatching(/^RESTAURANT LE ZINC/),
					'Tout voir'
				])
			);
		});

		it('looks for a lone month in the labels first', async () => {
			rowsAnswer = async () =>
				Response.json({ rows: [{ ...ROW, label: 'LOYER MARS' }], more: false });
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('mars');
			await vi.waitFor(() =>
				expect(shown().at(-1)).toEqual([
					'Transactions',
					expect.stringMatching(/^LOYER MARS/),
					'Tout voir'
				])
			);
			expect(phrasesAsked).toEqual([]);
		});

		it('breaks a range after its dash only', async () => {
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('janvier à mars 2025');
			await vi.waitFor(() => expect(filtered()).toBeDefined());
			const said = document.querySelector('[role=option]')!.textContent!.trim();
			expect(said.split(' ')).toHaveLength(2);
			expect(said).toContain('– ');
		});

		it('does not ask for the phrase when a label holds the whole text', async () => {
			await render(SearchDialog, { isAdmin: false, open: true });
			await field().fill('restaurant le zinc');
			await vi.waitFor(() =>
				expect(shown()).toEqual([
					['Transactions', expect.stringMatching(/^RESTAURANT LE ZINC/), 'Tout voir']
				])
			);
			expect(phrasesAsked).toEqual([]);
		});
	});
});

describe('asking the assistant (#1575)', () => {
	const lines = () =>
		[...document.querySelectorAll('[role=dialog] [role=option]')].map((line) =>
			line.textContent!.trim().replace(/\s+/g, ' ')
		);
	async function opened(onask?: (question?: string) => void) {
		await render(SearchDialog, { isAdmin: false, open: true, onask });
		await expect.element(field()).toHaveFocus();
	}

	it('is offered last, so that Enter still opens the first page', async () => {
		await opened(vi.fn());
		await vi.waitFor(() => expect(lines().at(-1)).toBe("Poser une question à l'IA"));
		expect(lines().length).toBeGreaterThan(2);
		await vi.waitFor(() => expect(selected()).toBe('/'));
	});

	it('comes first for a question, which Enter hands over whole', async () => {
		const onask = vi.fn();
		await opened(onask);
		await field().fill('Combien de restaurants ?');
		await vi.waitFor(() => expect(lines()[0]).toContain('Combien de restaurants ?'));
		await userEvent.keyboard('{Enter}');
		expect(onask).toHaveBeenCalledExactlyOnceWith('Combien de restaurants ?');
		await expect.element(dialog()).not.toBeInTheDocument();
	});

	it('stays after the results for anything else', async () => {
		await opened(vi.fn());
		await field().fill('resta');
		await vi.waitFor(() => expect(lines().length).toBeGreaterThan(1));
		expect(lines().at(-1)).toContain('resta');
		expect(lines()[0]).not.toContain("l'IA");
	});

	it('is not there without an assistant, nor is its setting', async () => {
		await opened();
		await field().fill('assistant');
		await expect.element(page.getByText(/Aucun résultat/).first()).toBeInTheDocument();
		expect(lines()).toEqual([]);
	});

	it('finds the setting where the assistant is switched off', async () => {
		await render(SearchDialog, { isAdmin: false, open: true, hasAssistant: true });
		await field().fill('assistant');
		await vi.waitFor(() => expect(selected()).toBe('/settings#assistant'));
	});
});

import { stringify } from 'devalue';
import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';
import { restingColumns } from '$lib/domain/tableColumns';
import { TRANSACTION_COLUMNS } from '$lib/domain/transactionColumns';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto
}));

// Tests run in `fr` (pinned cookie), so literals are French.
const row = (id: string, date: string, amountCents: number) => ({
	id,
	date,
	label: id,
	payee: id,
	category: 'Transport',
	importedCategory: 'Transport',
	manualCategory: null,
	isManualCategory: false,
	nature: 'spending',
	natureSource: 'default',
	manualNature: null,
	amountCents,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	source: 'csv',
	tags: [],
	splitIndicator: null,
	linkedAccount: null,
	matchedCategoryAllocation: null,
	suggestion: null,
	receiptCount: 0,
	accountId: 'account-1',
	note: null
});
const PAUL = { ...row('transaction-paul', '2026-07-12', -900), payee: 'Paul' };
const LIDL = { ...row('transaction-lidl', '2026-07-10', -500), payee: 'Lidl' };
const UBER = { ...row('transaction-uber', '2026-07-12', -100), payee: 'Uber', currency: 'USD' };
const ROWS = [PAUL, LIDL, UBER];

const data = (
	filters: Record<string, string> = {},
	pagination: Record<string, unknown> = {},
	rest: Record<string, unknown> = {}
) =>
	({
		user: { email: 'test@example.com', role: 'USER' },
		transactions: ROWS,
		selectedTransaction: null,
		accounts: [],
		allTags: [],
		selectedSuggestion: null,
		categoryOptions: ['Transport'],
		splitCategoryOptions: [],
		categories: [
			{ id: 'cat-transport', name: 'Transport' },
			{ id: 'cat-leisure', name: 'Leisure' }
		],
		categoryColors: {},
		hasNoTransactions: false,
		columns: restingColumns(TRANSACTION_COLUMNS),
		natureOptions: TRANSACTION_NATURES,
		splitFilterAvailable: false,
		splitCounts: null,
		filters: {
			q: '',
			qMode: 'contains',
			type: 'all',
			category: '',
			from: '',
			to: '',
			importBatchId: '',
			ids: '',
			tag: '',
			split: 'all',
			account: '',
			sort: '',
			...filters
		},
		filteredTotals: { incomeCents: 0, expenseCents: 1500 },
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		queryError: false,
		dateRangeError: false,
		pagination: {
			page: 1,
			pageSize: 25,
			totalTransactions: 60,
			totalPages: 3,
			hasPrevious: false,
			hasNext: true,
			...pagination
		},
		uncategorizedCount: 0,
		classifyStackIds: [],
		transferProposals: { pairs: [], ambiguousCount: 0 },
		transferPartner: null,
		tagCounts: null,
		selectedReceipts: [],
		waitingReceipts: { total: 0, receipts: [] },
		receiptMaxBytes: 10_000_000,
		tagScopeTotal: 0,
		bulkFallback: null,
		manualEntryCurrency: 'EUR',
		todayIso: '2026-07-17',
		...rest
	}) as unknown as PageData;

const SELECTED = {
	...ROWS[0],
	notes: null,
	bankOperationType: null,
	bankFields: [],
	account: null,
	importBatch: null,
	reference: null,
	dedupeKey: null,
	subcategory: '',
	createdAt: '2026-06-22T10:00:00.000Z',
	updatedAt: '2026-06-22T10:00:00.000Z'
};

const WIDTHS = [
	['a table', 1280],
	['cards', 390]
] as const;
type Screen = Awaited<ReturnType<typeof render>>;

const shown = (name: string | RegExp, role: 'button' | 'checkbox' = 'button') =>
	page
		.getByRole(role, { name, exact: typeof name === 'string' })
		.elements()
		.find((el) => (el as HTMLElement).closest('label, button')?.checkVisibility()) as
		HTMLElement | undefined;
const press = async (name: string | RegExp, role?: 'checkbox') => {
	await expect.poll(() => shown(name, role)).toBeTruthy();
	const el = shown(name, role)!;
	await userEvent.click(role ? el.closest('label')! : el);
};
const bar = () =>
	[...document.querySelectorAll<HTMLElement>('[data-selection]')].find((el) =>
		el.checkVisibility()
	);
const text = () => bar()?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const boxes = () =>
	[...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].filter((el) =>
		el.closest('label')?.checkVisibility()
	);
const tick = (name: string) => press(new RegExp(`^Sélectionner ${name}`), 'checkbox');
/** What the hidden form would post, caught at its door. */
const posted = vi.fn();
const catchSubmit = (event: SubmitEvent) => {
	const form = event.target as HTMLFormElement;
	posted(form.getAttribute('action'), Object.fromEntries(new FormData(form)));
	event.preventDefault();
	event.stopImmediatePropagation();
};

let screen: Screen;
const open = async (width: number, given: PageData = data(), form: ActionData = null) => {
	await page.viewport(width, 900);
	screen = await render(Page, { data: given, form });
};
beforeEach(() => {
	goto.mockClear();
	posted.mockClear();
	document.addEventListener('submit', catchSubmit, true);
});
afterEach(() => {
	document.removeEventListener('submit', catchSubmit, true);
	vi.unstubAllGlobals();
});

describe.each(WIDTHS)('ticking rows, as %s', (_, width) => {
	it('has no box at rest, and a row opens its detail', async () => {
		await open(width);
		expect(boxes()).toHaveLength(0);
		expect(
			[...document.querySelectorAll<HTMLElement>('a[href*="selected=transaction-paul"]')].some(
				(link) => link.checkVisibility()
			)
		).toBe(true);
	});

	it('ticks a whole row and says how many and how much, one sum per currency', async () => {
		await open(width);
		await press('Sélectionner');
		expect(text()).toContain('Aucune sélectionnée');
		await tick('Paul');
		await tick('Lidl');
		await expect.poll(text).toContain('2 sélectionnées · -14,00');
		await tick('Uber');
		await expect.poll(text).toMatch(/3 sélectionnées · -14,00.€ · -1,00/);
		await tick('Lidl');
		await expect.poll(text).toMatch(/2 sélectionnées · -9,00.€ · -1,00/);
	});

	it('offers no action until a row is ticked', async () => {
		await open(width);
		await press('Sélectionner');
		await expect.poll(() => shown('Classer')).toBeDisabled();
		expect(shown('Étiqueter')).toBeDisabled();
		await tick('Paul');
		await expect.poll(() => shown('Classer')).toBeEnabled();
		expect(shown('Étiqueter')).toBeEnabled();
	});

	it('files the ticked rows by the id of the category picked', async () => {
		await open(width);
		await press('Sélectionner');
		await tick('Paul');
		await tick('Uber');
		await press('Classer');
		const field = page.getByPlaceholder('Rechercher une catégorie');
		await userEvent.fill(field, 'leis');
		await userEvent.keyboard('{Enter}');
		await expect.poll(() => posted.mock.calls.length).toBe(1);
		expect(posted).toHaveBeenCalledWith('?/fileSelected', {
			transactionIds: 'transaction-paul,transaction-uber',
			categoryId: 'cat-leisure'
		});
	});

	it('tags the ticked rows, not the results of the filter', async () => {
		await open(width, data({ q: 'a' }));
		await press('Sélectionner');
		await tick('Lidl');
		await press('Étiqueter');
		await userEvent.fill(page.getByLabelText("Nom de l'étiquette"), 'Trip');
		await press('Appliquer');
		await expect.poll(() => posted.mock.calls.length).toBe(1);
		expect(posted).toHaveBeenCalledWith('?/tagSelected', {
			transactionIds: 'transaction-lidl',
			tagName: 'Trip'
		});
	});

	it('leaves on Escape, with nothing ticked the next time', async () => {
		await open(width);
		await press('Sélectionner');
		await tick('Paul');
		await userEvent.keyboard('{Escape}');
		await expect.poll(bar).toBeUndefined();
		expect(document.activeElement).toBe(shown('Sélectionner'));
		await press('Sélectionner');
		expect(text()).toContain('Aucune sélectionnée');
	});

	it('stays in the selection when Escape closes the list of categories', async () => {
		await open(width);
		await press('Sélectionner');
		await tick('Paul');
		await press('Classer');
		await expect.element(page.getByPlaceholder('Rechercher une catégorie')).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect
			.poll(() => page.getByPlaceholder('Rechercher une catégorie').elements().length)
			.toBe(0);
		expect(text()).toContain('1 sélectionnée');
	});
});

describe.each(WIDTHS)('what a filing answers, as %s', (_, width) => {
	type Filing = Record<'filed' | 'already' | 'split' | 'missed', number>;
	const line = () =>
		[...document.querySelectorAll<HTMLElement>('[data-testid="filing-result"]')]
			.find((el) => el.checkVisibility())
			?.querySelector('[role="status"]')
			?.textContent?.replace(/\s+/g, ' ')
			.trim();
	/** The two actions, answered as the server does. */
	const answering = (filing: Partial<Filing>, undone = 0) =>
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: URL | string) => {
				const undo = String(url).includes('undoFiling');
				const full = { category: 'Leisure', filed: 0, already: 0, split: 0, missed: 0, ...filing };
				const data = undo
					? { filingUndone: { undone, kept: 0 } }
					: { filing: { ...full, undo: full.filed ? 'record' : '' } };
				return new Response(
					JSON.stringify({ type: 'success', status: 200, data: stringify(data) })
				);
			})
		);
	const file = async () => {
		document.removeEventListener('submit', catchSubmit, true);
		await press('Sélectionner');
		await tick('Paul');
		await press('Classer');
		await userEvent.fill(page.getByPlaceholder('Rechercher une catégorie'), 'leis');
		await userEvent.keyboard('{Enter}');
		await expect.poll(line).toBeTruthy();
	};

	it('counts what moved apart from what was there, split or changed', async () => {
		answering({ filed: 1, already: 2, split: 1, missed: 3 });
		await open(width);
		await file();
		expect(line()).toBe(
			'1 classée dans Leisure · 2 déjà dans Leisure · 1 répartie, laissée telle quelle · 3 modifiées entre-temps, laissées telles quelles'
		);
		expect(document.activeElement).toBe(shown('Annuler'));
	});

	it('says that none moved, and offers nothing to undo', async () => {
		answering({ already: 1 });
		await open(width);
		await file();
		expect(line()).toBe('Aucune classée · 1 déjà dans Leisure');
		expect(shown('Annuler')).toBeUndefined();
		expect(document.activeElement).toBe(shown('Sélectionner'));
	});

	it('says what an undo left, and gives the focus back', async () => {
		answering({ filed: 3 }, 2);
		await open(width);
		await file();
		await press('Annuler');
		await expect.poll(line).toBe('Classement annulé · 1 laissée telle quelle');
		await expect.poll(() => document.activeElement).toBe(shown('Sélectionner'));
		await press('Masquer');
		await expect.poll(line).toBeUndefined();
		expect(document.activeElement).toBe(shown('Sélectionner'));
	});

	it('stays in view down a long list, and goes with the filter', async () => {
		answering({ filed: 1 });
		const many = Array.from({ length: 25 }, (_, n) => ({ ...LIDL, id: `transaction-${n}` }));
		await open(width, data({}, {}, { transactions: [PAUL, ...many] }));
		await file();
		scrollTo(0, document.documentElement.scrollHeight);
		await expect
			.poll(() => {
				const box = shown('Annuler')!.getBoundingClientRect();
				return scrollY > 300 && box.top >= 0 && box.bottom <= innerHeight;
			})
			.toBe(true);
		await screen.rerender({ data: data({ q: 'uber' }) });
		await expect.poll(line).toBeUndefined();
	});
});

/** A finger, which `userEvent` does not have. */
const finger = (on: Element, type: string, place: { x?: number; y?: number } = {}) =>
	on.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			cancelable: true,
			composed: true,
			isPrimary: true,
			pointerId: 7,
			pointerType: 'touch',
			clientX: place.x ?? 50,
			clientY: place.y ?? 50
		})
	);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const rowOf = (id: string) =>
	[...document.querySelectorAll<HTMLElement>(`[data-pick-row="${id}"]`)].find((el) =>
		el.checkVisibility()
	)!;
const checks = () =>
	[...document.querySelectorAll<HTMLInputElement>('[data-pick-row] input[type="checkbox"]')]
		.filter((el) => el.closest('label')!.checkVisibility())
		.map((el) => el.checked);

describe('a finger on a card', () => {
	const words = (id: string) => rowOf(id).querySelector('p')!;

	it('starts from the round of a card, and leaves with the last tick', async () => {
		await open(390);
		await userEvent.click(rowOf(PAUL.id).querySelector('[data-pick-spot]')!);
		await expect.poll(text).toContain('1 sélectionnée');
		expect(checks()).toEqual([true, false, false]);
		await tick('Paul');
		await expect.poll(bar).toBeUndefined();
	});

	it('starts from a card held, whose release changes nothing more', async () => {
		await open(390);
		finger(words(LIDL.id), 'pointerdown');
		await expect.poll(text).toContain('1 sélectionnée');
		finger(rowOf(LIDL.id), 'pointerup');
		rowOf(LIDL.id)
			.querySelector('label')!
			.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
		await wait(50);
		expect(checks()).toEqual([false, true, false]);
	});

	it('takes the place of the menu of the phone, once', async () => {
		await open(390);
		finger(words(LIDL.id), 'pointerdown');
		expect(finger(words(LIDL.id), 'contextmenu')).toBe(false);
		await wait(600);
		expect(checks()).toEqual([false, true, false]);
	});

	it('is not undone by the menu that comes after', async () => {
		await open(390);
		finger(words(LIDL.id), 'pointerdown');
		await expect.poll(text).toContain('1 sélectionnée');
		expect(finger(rowOf(LIDL.id), 'contextmenu')).toBe(false);
		await wait(50);
		expect(checks()).toEqual([false, true, false]);
	});

	it.each([
		['scrolls', 'pointermove', { y: 70 }],
		['is taken over by the browser', 'pointercancel', {}],
		['comes up', 'pointerup', {}]
	])('ticks nothing when the finger %s first', async (_, type, place) => {
		await open(390);
		finger(words(LIDL.id), 'pointerdown');
		finger(words(LIDL.id), type, place);
		await wait(600);
		expect(bar()).toBeUndefined();
	});

	it('stays in the mode entered by the button when the last tick goes', async () => {
		await open(390);
		await press('Sélectionner');
		await tick('Paul');
		await tick('Paul');
		await expect.poll(text).toContain('Aucune sélectionnée');
	});

	it('leaves the side button of a pen its menu', async () => {
		await open(390);
		words(LIDL.id).dispatchEvent(
			new PointerEvent('pointerdown', {
				bubbles: true,
				isPrimary: true,
				pointerType: 'pen',
				button: 2
			})
		);
		await wait(600);
		expect(bar()).toBeUndefined();
	});

	it('does nothing in « To classify »', async () => {
		await open(390, data({ type: 'classify' }));
		expect(document.querySelector('[data-pick-spot]')).toBeNull();
	});
});

describe('the keys of a file list', () => {
	const click = (id: string, keys: MouseEventInit) =>
		rowOf(id)
			.querySelector('a, td:last-child')!
			.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...keys })
			);

	it.each([{ ctrlKey: true }, { metaKey: true }])('ticks a row with %o', async (keys) => {
		await open(1280);
		expect(click(LIDL.id, keys)).toBe(false);
		await expect.poll(text).toContain('1 sélectionnée');
		click(UBER.id, keys);
		await expect.poll(checks).toEqual([false, true, true]);
		click(UBER.id, keys);
		await expect.poll(checks).toEqual([false, true, false]);
	});

	it('ticks every row up to the one pressed with Shift, either way', async () => {
		await open(1280);
		click(UBER.id, { ctrlKey: true });
		await expect.poll(checks).toEqual([false, false, true]);
		click(PAUL.id, { shiftKey: true });
		await expect.poll(checks).toEqual([true, true, true]);
	});

	it('takes the boxes too, whose label sends its click on', async () => {
		await open(1280);
		await press('Sélectionner');
		await tick('Paul');
		rowOf(UBER.id)
			.querySelector('label')!
			.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true, detail: 1 })
			);
		await expect.poll(checks).toEqual([true, true, true]);
	});

	it('leaves a box pressed from the keyboard to itself', async () => {
		await open(1280);
		await press('Sélectionner');
		await tick('Paul');
		rowOf(UBER.id)
			.querySelector('input')!
			.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true, detail: 0 })
			);
		await expect.poll(checks).toEqual([true, false, true]);
	});

	it('leaves a link opened from the keyboard to the browser', async () => {
		await open(1280);
		window.addEventListener('click', (event) => event.preventDefault(), { once: true });
		click(LIDL.id, { ctrlKey: true, detail: 0 });
		await wait(50);
		expect(bar()).toBeUndefined();
	});

	it('starts from a row still ticked, and never unticks with Shift', async () => {
		await open(1280);
		click(PAUL.id, { ctrlKey: true });
		await expect.poll(checks).toEqual([true, false, false]);
		click(LIDL.id, { ctrlKey: true });
		click(LIDL.id, { ctrlKey: true });
		click(UBER.id, { shiftKey: true });
		await expect.poll(checks).toEqual([true, false, true]);
		await screen.rerender({ data: data({}, { page: 2 }, { transactions: [PAUL] }) });
		click(PAUL.id, { shiftKey: true });
		await wait(50);
		expect(checks()).toEqual([true]);
	});

	it('ends with « Select none » or another filter when a row began it', async () => {
		await open(1280, data({}, { totalTransactions: 1 }, { transactions: [PAUL] }));
		click(PAUL.id, { ctrlKey: true });
		await press('Tout désélectionner');
		await expect.poll(bar).toBeUndefined();
		click(PAUL.id, { ctrlKey: true });
		await expect.poll(bar).toBeTruthy();
		await screen.rerender({ data: data({ q: 'uber' }) });
		await expect.poll(bar).toBeUndefined();
	});

	it('leaves a plain click on a link alone', async () => {
		await open(1280);
		const link = rowOf(LIDL.id).querySelector('a')!;
		let stopped = true;
		window.addEventListener(
			'click',
			(event) => {
				stopped = event.defaultPrevented;
				event.preventDefault();
			},
			{ once: true, capture: true }
		);
		link.click();
		expect(stopped).toBe(false);
		expect(bar()).toBeUndefined();
	});

	it('takes every result with Ctrl+A in the mode, and the text of a field in a field', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ rows: [] }))
		);
		await open(1280);
		await userEvent.keyboard('{Control>}a{/Control}');
		expect(fetch).not.toHaveBeenCalled();
		await press('Sélectionner');
		const field = document.querySelector<HTMLInputElement>('input[name="q"]')!;
		field.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })
		);
		expect(fetch).not.toHaveBeenCalled();
		document.querySelector<HTMLInputElement>('thead input')!.focus();
		await userEvent.keyboard('{Control>}a{/Control}');
		await expect.poll(() => vi.mocked(fetch).mock.calls.length).toBe(1);
	});
});

describe('one Escape, one thing closed', () => {
	it.each(WIDTHS)('keeps the ticks when it closes the export, as %s', async (_, width) => {
		await open(width);
		await press('Sélectionner');
		await tick('Paul');
		await userEvent.click(page.getByRole('link', { name: 'Exporter' }));
		const dialogs = () =>
			[...document.querySelectorAll('[aria-modal="true"]:not([inert])')].filter((el) =>
				el.checkVisibility()
			).length;
		await expect.poll(dialogs).toBe(1);
		await userEvent.keyboard('{Escape}');
		await expect.poll(dialogs).toBe(0);
		expect(text()).toContain('1 sélectionnée');
	});

	it('keeps the focus in the page when the list has nothing left to select', async () => {
		await open(1280);
		await press('Sélectionner');
		await screen.rerender({
			data: data({ q: 'zzz' }, { totalTransactions: 0 }, { transactions: [] })
		});
		expect(shown(/Tout sélectionner/)).toBeUndefined();
		const main = document.createElement('div');
		main.id = 'main-content';
		main.tabIndex = -1;
		document.body.append(main);
		await userEvent.keyboard('{Escape}');
		await expect.poll(() => document.activeElement).toBe(main);
		main.remove();
	});
});

it('leaves when Back opens a detail again', async () => {
	await open(1280);
	await press('Sélectionner');
	await screen.rerender({ data: data({}, {}, { selectedTransaction: SELECTED }) });
	await expect.poll(bar).toBeUndefined();
});

it('shows in the full list a row ignored in « To classify », as « Select all » takes it', async () => {
	await open(1280, data({ type: 'classify' }));
	const rows = () => document.querySelectorAll('tbody tr').length;
	await expect.poll(rows).toBe(3);
	await userEvent.click(page.getByRole('button', { name: 'Ignorer' }).first());
	await expect.poll(rows).toBe(2);
	await screen.rerender({ data: data() });
	await expect.poll(rows).toBe(3);
});

describe('what the ticks outlive', () => {
	it('keeps them from one page and one order to the next, and drops them with the filter', async () => {
		await open(1280);
		await press('Sélectionner');
		await tick('Paul');
		await screen.rerender({
			data: data({ sort: 'amount:asc' }, { page: 2 }, { transactions: [LIDL] })
		});
		await tick('Lidl');
		await expect.poll(text).toContain('2 sélectionnées · -14,00');
		await screen.rerender({ data: data({ q: 'uber' }) });
		await expect.poll(text).toContain('Aucune sélectionnée');
	});

	it('leaves the selection on the pile to classify, which has its own table', async () => {
		await open(1280);
		await press('Sélectionner');
		await screen.rerender({ data: data({ type: 'classify' }) });
		await expect.poll(bar).toBeUndefined();
		expect(shown('Sélectionner')).toBeUndefined();
	});
});

describe('the check over the column', () => {
	const head = () => shown('Sélectionner la page', 'checkbox') as HTMLInputElement;

	it('ticks the page, says when only a part is, and unticks it', async () => {
		await open(1280);
		await press('Sélectionner');
		await tick('Paul');
		await expect.poll(() => head().indeterminate).toBe(true);
		await press('Sélectionner la page', 'checkbox');
		await expect.poll(text).toContain('3 sélectionnées');
		expect(head().indeterminate).toBe(false);
		expect(head().checked).toBe(true);
		await press('Sélectionner la page', 'checkbox');
		await expect.poll(text).toContain('Aucune sélectionnée');
	});

	it('ticks a row pressed anywhere, once', async () => {
		await open(1280);
		await press('Sélectionner');
		await userEvent.click(page.getByTestId('tx-row-transaction-paul').getByTestId('amount-cell'));
		await expect.poll(text).toContain('1 sélectionnée');
		await userEvent.click(page.getByTestId('tx-row-transaction-paul').getByText('Paul'));
		await expect.poll(text).toContain('Aucune sélectionnée');
	});
});

describe('Select all', () => {
	const all = (size: number, over: object = {}) =>
		Array.from({ length: size }, (_, n) => ({
			id: n === 0 ? 'transaction-paul' : `transaction-${n}`,
			amountCents: -100,
			currency: 'EUR',
			exponent: 2,
			...over
		}));
	const answering = (body: unknown, ok = true) => {
		const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 }));
		vi.stubGlobal('fetch', fetch);
		return fetch;
	};

	it('asks for every result of the filter, whatever the page and the order', async () => {
		const fetch = answering({ rows: all(60) });
		await open(1280, data({ q: 'shop', sort: 'amount:asc' }, { page: 2 }));
		await press('Sélectionner');
		await press('Tout sélectionner (60)');
		await expect.poll(text).toContain('60 sélectionnées · -60,00');
		expect((fetch.mock.calls as unknown[][])[0][0]).toBe('/transactions/selection?q=shop');
		await press('Tout désélectionner');
		await expect.poll(text).toContain('Aucune sélectionnée');
	});

	it('says the limit instead, before any press, past what one action changes', async () => {
		await open(1280, data({}, { totalTransactions: 251 }));
		await press('Sélectionner');
		expect(text()).toContain('250 maximum à la fois');
		expect(shown(/Tout sélectionner/)).toBeUndefined();
	});

	it('refuses a tick past the limit, and leaves its box empty', async () => {
		answering({ rows: all(250, {}).map((row, n) => ({ ...row, id: `transaction-${n}` })) });
		await open(1280, data({}, { totalTransactions: 250 }));
		await press('Sélectionner');
		await press('Tout sélectionner (250)');
		await expect.poll(text).toContain('250 sélectionnées');
		await tick('Paul');
		expect(text()).toContain('250 sélectionnées');
		expect((shown(/^Sélectionner Paul/, 'checkbox') as HTMLInputElement).checked).toBe(false);
	});

	it('says that it failed, and ticks nothing', async () => {
		answering({}, false);
		await open(1280);
		await press('Sélectionner');
		await press('Tout sélectionner (60)');
		await expect.poll(text).toContain('Sélection impossible. Réessayer.');
		expect(text()).toContain('Aucune sélectionnée');
	});

	it('drops an answer that comes back on another filter', async () => {
		let answer = (_: Response) => {};
		vi.stubGlobal('fetch', () => new Promise<Response>((done) => (answer = done)));
		await open(1280);
		await press('Sélectionner');
		await press('Tout sélectionner (60)');
		await screen.rerender({ data: data({ q: 'uber' }) });
		answer(new Response(JSON.stringify({ rows: all(60) })));
		await new Promise((done) => setTimeout(done, 100));
		expect(text()).toContain('Aucune sélectionnée');
	});
});

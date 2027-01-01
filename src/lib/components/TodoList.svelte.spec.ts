import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import type { Todo } from '$lib/domain/todo';
import * as m from '$lib/paraglide/messages';
import TodoList from './TodoList.svelte';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-14T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

const EUR = { currency: 'EUR', exponent: 2 };
const todayIso = '2026-02-14';
const budget = (category: string, extra: object = {}): Todo => ({
	kind: 'budget',
	category,
	status: 'over_budget',
	spentCents: 11550,
	limitCents: 8000,
	remainingDays: 18,
	...extra
});
const all: Todo[] = [
	{ kind: 'consent', key: 'c1', state: 'ended', bank: 'North Bank', expiresOn: null },
	{ kind: 'balance', key: 'b1', account: 'Main', balanceCents: 8420, ...EUR },
	budget('Dining'),
	{ kind: 'consent', key: 'c2', state: 'soon', bank: null, expiresOn: '2026-02-18' },
	budget('Fun', { status: 'near_limit', spentCents: 7000 }),
	{
		kind: 'changed-charge',
		label: 'Music',
		date: '2026-02-07',
		amountCents: 1199,
		usualMinCents: 999,
		usualMaxCents: 999,
		usualCount: 4,
		transactionIds: ['t1', 't2']
	},
	{
		kind: 'unusual-spending',
		category: 'Shopping & co',
		currentCents: 21000,
		baselineCents: 14500,
		baselineMonths: 3,
		increasePercentage: 45
	},
	{ kind: 'classify', count: 12 }
];

const links = (root: Element) => [...root.querySelectorAll('a')];
const text = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();

describe('TodoList.svelte', () => {
	afterEach(() => {
		document.cookie = 'bp-todo=; path=/; max-age=0';
	});

	it('says what each line is about, its state, and the action, with where it leads', async () => {
		const { container } = await render(TodoList, { todos: all, todayIso });
		await page.getByRole('button', { name: m.dashboard_todo_see_all() }).click();

		expect(links(container).map((a) => [text(a), a.getAttribute('href')])).toEqual([
			['North Bank Accès terminé Renouveler', '/imports/bank-connections'],
			['Main Solde bas : 84,20 € Voir le compte', '/net-worth'],
			[
				'Dining Dépassé de 35,50 € Voir les dépenses',
				'/transactions?category=Dining&type=expense&from=2026-02-01&to=2026-02-28'
			],
			["Banque Accès jusqu'au 18 févr. Renouveler", '/imports/bank-connections'],
			[
				'Fun Reste 10,00 €, 18 jours restants Voir les dépenses',
				'/transactions?category=Fun&type=expense&from=2026-02-01&to=2026-02-28'
			],
			["Music 11,99 € le 7 févr., 9,99 € d'habitude Vérifier", '/transactions?ids=t1%2Ct2'],
			[
				"Shopping & co 210,00 € ce mois-ci, 145,00 € d'habitude Voir les dépenses",
				'/transactions?category=Shopping%20%26%20co&type=expense&from=2026-02-01&to=2026-02-28'
			],
			['12 transactions à classer Classer', '/transactions?type=classify']
		]);
	});

	it('shows the three most urgent first, and folds back', async () => {
		const { container } = await render(TodoList, { todos: all, todayIso });
		await expect
			.element(page.getByRole('heading', { level: 2 }))
			.toHaveTextContent(`${m.dashboard_todo_heading()} 8`);
		expect(links(container)).toHaveLength(3);
		const more = page.getByRole('button', { name: /^(Tout voir|Voir moins)$/ });
		await expect.element(more).toHaveAttribute('aria-expanded', 'false');
		await more.click();
		expect(links(container)).toHaveLength(8);
		await expect.element(more).toHaveTextContent(m.dashboard_todo_show_less());
		await more.click();
		await expect.poll(() => links(container).length).toBe(3);
	});

	it('folds from its heading, keeps the count, and is remembered by the browser', async () => {
		const { container } = await render(TodoList, { todos: all, todayIso });
		const heading = page.getByRole('button', { name: `${m.dashboard_todo_heading()} 8` });
		await expect.element(heading).toHaveAttribute('aria-expanded', 'true');
		await heading.click();
		await expect.element(heading).toHaveAttribute('aria-expanded', 'false');
		expect(links(container)).toHaveLength(0);
		expect(document.cookie).toContain('bp-todo=folded');
		await heading.click();
		expect(links(container)).toHaveLength(3);
		expect(document.cookie).toContain('bp-todo=open');
	});

	it('arrives folded when the browser kept it so', async () => {
		const { container } = await render(TodoList, { todos: all, todayIso, folded: true });
		expect(links(container)).toHaveLength(0);
		await page.getByRole('button').click();
		expect(links(container)).toHaveLength(3);
	});

	it.each([
		['bg-negative-solid', all],
		['bg-amber-700', all.slice(3)],
		['bg-zinc-600', all.slice(5)]
	])('gives the count the tone of the worst line (%s)', async (tone, todos) => {
		const { container } = await render(TodoList, { todos, todayIso, folded: true });
		expect(container.querySelector('h2 .rounded-full')!.className).toContain(tone);
	});

	it.each([
		[1, '1 échéance en retard'],
		[3, '3 échéances en retard']
	])('says %i late payments, and leads to them', async (count, title) => {
		const { container } = await render(TodoList, {
			todos: [{ kind: 'late-bills', count }],
			todayIso
		});
		expect(links(container).map((a) => [text(a), a.getAttribute('href')])).toEqual([
			[`${title} Voir les échéances`, '/upcoming-bills']
		]);
	});

	it.each([
		[3, 1],
		[4, 2]
	])('of %i lines shows three, and a button only when some are left', async (count, buttons) => {
		const { container } = await render(TodoList, { todos: all.slice(0, count), todayIso });
		expect([links(container).length, container.querySelectorAll('button').length]).toEqual([
			3,
			buttons
		]);
	});

	it('says there is nothing to do, rather than leaving the place empty', async () => {
		const { container } = await render(TodoList, { todos: [], todayIso });
		await expect.element(page.getByText(m.dashboard_todo_none())).toBeVisible();
		expect(container.querySelector('h2, ul')).toBeNull();
	});

	it('names the usual range when the charge varied', async () => {
		const varied = { ...all[5], usualMaxCents: 1099 } as Todo;
		const { container } = await render(TodoList, { todos: [varied], todayIso });
		expect(text(links(container)[0])).toBe(
			"Music 11,99 € le 7 févr., 9,99 € à 10,99 € d'habitude Vérifier"
		);
	});

	// #1744: an amount is never cut and never leaves its card.
	it.each([320, 390])('holds a very large overrun inside the card at %i', async (width) => {
		const { container } = await render(TodoList, {
			todos: [budget('Household and garden', { spentCents: 102550000000, limitCents: 1 })],
			todayIso
		});
		(container as HTMLElement).style.width = `${width - 32}px`;
		await document.fonts.ready;
		const card = container.querySelector('ul')!;
		const outside = [...card.querySelectorAll('span')].filter((span) => {
			const range = document.createRange();
			range.selectNodeContents(span);
			return range.getBoundingClientRect().right > card.getBoundingClientRect().right - 16;
		});
		expect([outside.length, card.scrollWidth - card.clientWidth]).toEqual([0, 0]);
	});
});

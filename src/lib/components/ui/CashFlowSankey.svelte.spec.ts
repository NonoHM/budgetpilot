import '../../../routes/layout.css';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { formatCents } from '$lib/domain/budget';
import type { CategoryAllocation } from '$lib/domain/allocation';
import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import CashFlowSankey from './CashFlowSankey.svelte';

// #190. Tests run in `fr` (vitest.client.setup.ts pins the cookie).
function row(category: string, amountCents: number): CategoryAllocation {
	return {
		transactionId: `${category}-${amountCents}`,
		date: '2026-06-10',
		category,
		amountCents,
		nature: amountCents > 0 ? 'income' : 'spending',
		kind: amountCents > 0 ? 'income' : 'expense',
		transferPaired: false,
		transferMarked: false
	};
}

const surplus = buildCashFlowSankey([
	row('Salaire', 250_000),
	row('Loyer', -90_000),
	row('Courses', -45_000),
	row('Transport', -12_000),
	row('Loisirs', -8_000),
	row('Santé', -4_000),
	row('Cadeaux', -2_000)
]);
const collapse = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

afterEach(async () => {
	await page.viewport(1280, 800);
});

describe('CashFlowSankey', () => {
	// #1744: ten digits beside a category name pushed the list past the card's padding.
	it.each([
		[90_000, 1],
		[3_126_875_000_000, 2]
	])('holds its amounts at 320 (%i)', async (cents, lines) => {
		await page.viewport(320, 844);
		const { container } = await render(CashFlowSankey, {
			flow: buildCashFlowSankey([row('Salaire', cents * 3), row('Alimentation', -cents)])
		});
		(container as HTMLElement).style.width = '248px';
		await document.fonts.ready;
		const line = container.querySelector('[data-cash-flow="out"] li')!;
		const [name, amount] = [...line.children].map((child) => child.getBoundingClientRect());
		const right = (container as HTMLElement).getBoundingClientRect().right;
		expect(Math.abs(amount.right - right)).toBeLessThanOrEqual(0.5);
		expect(amount.top >= name.bottom - 1 ? 2 : 1).toBe(lines);
	});

	// Separates « the diagram where its labels fit, the list alone where they do not » (ruled in #1193).
	it('draws the diagram at 1280: one income node, five out, the left-over and the total', async () => {
		await page.viewport(1280, 800);
		render(CashFlowSankey, { flow: surplus });
		// Node rectangles only: the two label clip paths hold a rectangle each.
		await expect
			.poll(() => document.querySelectorAll('svg rect:not(clipPath rect)').length)
			.toBe(8);
	});

	// Critique before 1.6: small categories pushed each other's labels down until a name sat beside
	// another bar. Separates « each label is centred on its own bar » from « labels drift », and
	// « two lines never overlap » from « they do ».
	it('centres every label on its own bar, with room for two lines each', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(CashFlowSankey, {
			flow: buildCashFlowSankey([
				row('Salaire', 250_000),
				row('Remboursement', 300),
				row('Loyer', -90_000),
				row('Courses', -2_000),
				row('Transport', -1_200),
				row('Loisirs', -800),
				row('Santé', -400),
				row('Cadeaux', -200)
			])
		});
		await expect.poll(() => container.querySelectorAll('svg g[role]').length).toBe(8);
		const centres = [...container.querySelectorAll('svg g[role]')].map((group) => {
			const bar = group.querySelector('rect')!;
			const [name] = group.querySelectorAll('text');
			return {
				x: Number(bar.getAttribute('x')),
				bar: Number(bar.getAttribute('y')) + Number(bar.getAttribute('height')) / 2,
				label: Number(name.getAttribute('y')) + 2
			};
		});
		for (const { bar, label } of centres) expect(Math.abs(bar - label)).toBeLessThanOrEqual(1);
		for (const side of [...new Set(centres.map(({ x }) => x))]) {
			const column = centres.filter(({ x }) => x === side).map(({ label }) => label);
			for (let i = 1; i < column.length; i++) {
				expect(column[i] - column[i - 1]).toBeGreaterThanOrEqual(29.9);
			}
			expect(column.at(-1)! + 14).toBeLessThanOrEqual(320);
		}
	});

	// Contradiction pass, 2026-11-27: a long name beside a large amount ran past the drawing's edge,
	// and the clip cut the amount's last digit. Separates « the amount is whole and inside » from
	// « a figure can lose a character ».
	it('keeps a large amount whole and inside the drawing beside a long category name', async () => {
		await page.viewport(1280, 800);
		render(CashFlowSankey, {
			flow: buildCashFlowSankey([
				row('Salaire', 2_000_000),
				row('Abonnements et logiciels de bureau', -1_234_567)
			])
		});
		await expect.poll(() => document.querySelectorAll('svg text').length).toBeGreaterThan(0);
		const svg = document.querySelector('svg')!;
		const amount = [...svg.querySelectorAll('text')].find(
			(text) => text.textContent?.trim() === formatCents(1_234_567)
		);
		expect(amount, 'the amount is drawn whole').toBeDefined();
		// getBBox ignores clipping, so the clip is asserted absent separately.
		expect(amount!.getAttribute('clip-path')).toBeNull();
		const box = amount!.getBBox();
		expect(box.x + box.width).toBeLessThanOrEqual(svg.viewBox.baseVal.width);
	});

	// Separates « a spending category wears the page's colour » from every node in the neutral grey
	// (the page once passed no map, and every node rendered grey with all tests green).
	it('colours a spending node, its ribbon and its list dot from the page map', async () => {
		await page.viewport(1280, 800);
		render(CashFlowSankey, { flow: surplus, colors: { loyer: '#6366f1' } });
		await expect.poll(() => document.querySelectorAll('svg rect[fill="#6366f1"]').length).toBe(1);
		expect(document.querySelectorAll('svg path[fill="#6366f1"]')).toHaveLength(1);
		expect(document.querySelectorAll('[data-cash-flow="out"] .bg-\\[\\#6366f1\\]')).toHaveLength(1);
	});

	it('shows only the list at 390', async () => {
		await page.viewport(390, 844);
		render(CashFlowSankey, { flow: surplus });
		await expect.element(page.getByRole('heading', { name: 'Sorties' })).toBeInTheDocument();
		expect(document.querySelectorAll('svg')).toHaveLength(0);
	});

	it('lists what went out, the smallest folded into « 2 autres catégories » with their names, and what is left', async () => {
		render(CashFlowSankey, { flow: surplus });
		await expect.element(page.getByRole('heading', { name: 'Sorties' })).toBeInTheDocument();
		const out = [...document.querySelectorAll('[data-cash-flow="out"] li')].map((item) =>
			collapse(item.textContent)
		);
		expect(out).toEqual([
			collapse(`Loyer ${formatCents(90_000)}`),
			collapse(`Courses ${formatCents(45_000)}`),
			collapse(`Transport ${formatCents(12_000)}`),
			collapse(`Loisirs ${formatCents(8_000)}`),
			collapse(`2 autres catégories Santé, Cadeaux ${formatCents(6_000)}`)
		]);
		expect(collapse(document.querySelector('[data-cash-flow="balance"]')?.textContent)).toBe(
			collapse(`Reste ${formatCents(89_000)}`)
		);
	});

	it('names the gap when spending went beyond income', async () => {
		render(CashFlowSankey, {
			flow: buildCashFlowSankey([row('Salaire', 100_000), row('Loyer', -130_000)])
		});
		await expect.element(page.getByRole('heading', { name: 'Entrées' })).toBeInTheDocument();
		expect(collapse(document.querySelector('[data-cash-flow="balance"]')?.textContent)).toBe(
			collapse(`Dépensé au-delà des revenus ${formatCents(30_000)}`)
		);
	});

	it('says so when nothing came in or went out', async () => {
		render(CashFlowSankey, { flow: buildCashFlowSankey([]) });
		await expect
			.element(page.getByText('Aucune entrée ni sortie sur cette période.'))
			.toBeInTheDocument();
		expect(document.querySelectorAll('[data-cash-flow]')).toHaveLength(0);
	});
});

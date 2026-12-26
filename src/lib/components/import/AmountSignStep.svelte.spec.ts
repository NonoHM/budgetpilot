import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import AmountSignStep from './AmountSignStep.svelte';
import * as m from '$lib/paraglide/messages';

/** Distinct line boxes the text of `el` renders on, read from the layout rather than its height. */
function renderedLines(el: Element) {
	const range = document.createRange();
	range.selectNodeContents(el);
	return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
}

/**
 * #1306: the member decides the sign of exactly these figures, so « 9,3 » over « 0 » is a false
 * displayed amount. Separates « an amount stays on one line, whole and visible, beside a label that
 * wraps » from « the amount cell shrinks to one character and `break-all` cuts the number »,
 * measured on the #1294 walk at 390 in French. 320 is WCAG 2.2 SC 1.4.10's reflow width, and the
 * longest amount is a cell's raw text with grouping and a currency, as a file can carry it.
 */
describe('the sign step sample rows', () => {
	for (const width of [320, 390]) {
		it(`keep every amount on one line, unclipped, beside a long label at ${width}`, async () => {
			await page.viewport(width, 844);
			const label = 'PRLV SEPA ECHEANCE PRET IMMOBILIER BANQUE EXEMPLE REFERENCE MANDAT ABCDEF';
			const amounts = ['18,77', '61,00', '9,30', '1 234 567,89 EUR'];
			render(AmountSignStep, {
				prompt: {
					fact: 'No amount carries a minus sign.',
					rows: amounts.map((amount) => ({ label, date: '03/04/2026', amount })),
					outFirst: '-18,77',
					inFirst: '+18,77'
				},
				onChoose: () => {},
				onBack: () => {}
			});
			await expect.element(page.getByTestId('amount-sign-step')).toBeVisible();

			const cells = [
				...document.querySelectorAll('[data-testid="amount-sign-row"] > span:last-child')
			];
			expect(cells.map((cell) => cell.textContent)).toEqual(amounts);
			// The label must wrap, or the row never put the amount under pressure.
			expect(renderedLines(cells[0].previousElementSibling!)).toBeGreaterThan(1);
			expect(cells.map(renderedLines)).toEqual([1, 1, 1, 1]);
			// One line is not enough: a clipped or overlapped amount also renders on one line.
			for (const cell of cells) {
				const box = cell.getBoundingClientRect();
				const labelBox = cell.previousElementSibling!.getBoundingClientRect();
				const rowBox = cell.parentElement!.getBoundingClientRect();
				expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth);
				expect(box.left).toBeGreaterThanOrEqual(labelBox.right);
				expect(box.right).toBeLessThanOrEqual(rowBox.right);
			}
		});
	}
});

/** A CSS colour as sRGB bytes, painted because the computed value is an `oklch()` string. */
function rgb(color: string) {
	const context = document.createElement('canvas').getContext('2d')!;
	context.fillStyle = color;
	context.fillRect(0, 0, 1, 1);
	return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}

/** WCAG 2.2 contrast ratio. */
function contrast(a: number[], b: number[]) {
	const [light, dark] = [a, b]
		.map((color) => {
			const [r, g, bl] = color.map((byte) => {
				const c = byte / 255;
				return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
		})
		.sort((x, y) => y - x);
	return (light + 0.05) / (dark + 0.05);
}

/**
 * The two answers are buttons drawn as cards, and nothing under the pointer said so (owner,
 * 2026-12-26). Each test separates one signal from its absence: the cursor, the surface under the
 * pointer, the surface under the press.
 */
describe('the sign step answers respond like buttons', () => {
	for (const current of [null, 'out', 'in'] as const) {
		for (const [sign, name] of [
			['out', m.import_designate_amount_sign_out()],
			['in', m.import_designate_amount_sign_in()]
		] as const) {
			it(`« ${sign} » with ${current ?? 'no'} answer in force`, async () => {
				await page.viewport(1280, 800);
				render(AmountSignStep, {
					prompt: { fact: 'Fact.', rows: [], outFirst: '-18,77', inFirst: '+18,77' },
					current,
					onChoose: () => {},
					onBack: () => {}
				});
				const card = page.getByRole('button', { name });
				await expect.element(card).toBeVisible();
				const el = card.element() as HTMLElement;
				const background = () => getComputedStyle(el).backgroundColor;
				await userEvent.hover(page.getByRole('heading'));
				const atRest = background();

				await userEvent.hover(card);
				expect(getComputedStyle(el).cursor).toBe('pointer');
				await expect.poll(background).not.toBe(atRest);
				await Promise.all(el.getAnimations().map((animation) => animation.finished));

				const amount = el.children[1];
				expect(amount.textContent?.trim()).toBe(sign === 'out' ? '-18,77' : '+18,77');
				expect(
					contrast(rgb(getComputedStyle(amount).color), rgb(background()))
				).toBeGreaterThanOrEqual(4.5);

				expect(getComputedStyle(el).boxShadow).not.toContain('inset');
				el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
				expect(getComputedStyle(el).boxShadow).toContain('inset');
			});
		}
	}
});

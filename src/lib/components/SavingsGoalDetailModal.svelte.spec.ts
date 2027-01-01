import { tick } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import SavingsGoalDetailModal from './SavingsGoalDetailModal.svelte';

describe('SavingsGoalDetailModal', () => {
	// #1744: the target ran out of the dialog on a phone. It takes its own line when it has to.
	it.each([
		['ordinary amounts on one line', 390, 120000, 350000, 1],
		['ordinary amounts on one line', 320, 120000, 350000, 1],
		['very large amounts inside the dialog', 390, 725125000000, 950000000000, 2],
		['very large amounts inside the dialog', 320, 7251250000000, 9500000000000, 2]
	])('holds %s at %i', async (_, width, currentAmountCents, targetAmountCents, lines) => {
		await page.viewport(width, 844);
		const noop = () => {};
		await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents,
				targetAmountCents,
				currency: lines === 1 ? 'EUR' : 'HUF',
				exponent: 2,
				targetDate: null,
				progressPercent: 34,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: false,
				retypedAccountName: null,
				history: []
			},
			onClose: noop,
			onEdit: noop,
			onDelete: noop
		});
		await document.fonts.ready;
		const row = document.querySelector('[data-amounts]')!;
		const [current, target] = [...row.children].map((child) => child.getBoundingClientRect());
		const right = row.getBoundingClientRect().right;
		expect(current.right).toBeLessThanOrEqual(right);
		expect(target.right).toBeLessThanOrEqual(right);
		expect(target.top >= current.bottom - 4 ? 2 : 1).toBe(lines);
	});

	// #1836: the account is still there, so the notice names it instead of calling it removed.
	it.each([
		['Livret', 'Livret a changé de type ; montant figé à sa dernière valeur connue.'],
		[null, 'Le compte lié a été supprimé ; montant figé à sa dernière valeur connue.']
	])('says why the amount no longer moves (retyped: %s)', async (retypedAccountName, notice) => {
		const noop = () => {};
		const screen = await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents: 90_000,
				targetAmountCents: 500_000,
				currency: 'EUR',
				exponent: 2,
				targetDate: null,
				progressPercent: 18,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: true,
				retypedAccountName,
				history: []
			},
			onClose: noop,
			onEdit: noop,
			onDelete: noop
		});
		await expect.element(screen.getByText(notice, { exact: true })).toBeVisible();
	});

	it('closes from the cross on a phone, with no second button for it', async () => {
		await page.viewport(390, 844);
		const onClose = vi.fn();
		const screen = await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents: 90_000,
				targetAmountCents: 500_000,
				currency: 'EUR',
				exponent: 2,
				targetDate: null,
				progressPercent: 18,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: false,
				retypedAccountName: null,
				history: []
			},
			onClose,
			onEdit: () => {},
			onDelete: () => {}
		});
		await expect.element(screen.getByRole('button', { name: /^Fermer/ })).toBeVisible();
		await screen.getByRole('button', { name: /^Fermer/ }).click();
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Voyage').elements()).toHaveLength(1);
	});

	// #2021, #1946
	describe('its history', () => {
		async function open(history: [string, number][], width = 390) {
			await page.viewport(width, 844);
			const onClose = vi.fn();
			await render(SavingsGoalDetailModal, {
				goal: {
					name: 'Voyage',
					currentAmountCents: 90_000,
					targetAmountCents: 500_000,
					currency: 'EUR',
					exponent: 2,
					targetDate: null,
					progressPercent: 18,
					status: 'in_progress',
					linkedAccount: null,
					linkStale: false,
					retypedAccountName: null,
					history: history.map(([capturedAt, balanceCents]) => ({ capturedAt, balanceCents }))
				},
				onClose,
				onEdit: () => {},
				onDelete: () => {}
			});
			const chart = document.querySelector<HTMLElement>('[role=group]')!;
			const plain = (text?: string | null) => text?.replace(/\s+/g, ' ').trim();
			return {
				onClose,
				chart,
				names: () => [...chart.querySelectorAll('button')].map((mark) => plain(mark.ariaLabel)),
				card: () => plain(document.querySelector('[data-chart-card]')?.textContent),
				async point(at: number, pointerType = 'mouse') {
					const box = chart.getBoundingClientRect();
					chart.querySelector('svg')!.dispatchEvent(
						new PointerEvent('pointermove', {
							bubbles: true,
							pointerType,
							clientX: box.left + at * box.width,
							clientY: box.top + 5
						})
					);
					await tick();
				}
			};
		}
		const HISTORY: [string, number][] = [
			['2025-01-01T12:00:00.000Z', 50_000],
			['2025-01-11T12:00:00.000Z', 40_000],
			['2025-04-11T12:00:00.000Z', 90_000]
		];

		it('says the amount, the day and the change since the point before', async () => {
			const { point, card, names } = await open(HISTORY);
			expect(card()).toBeUndefined();
			await point(0);
			expect(card()).toBe('500,00 € 1 janv. 2025');
			// Ten days of a hundred: time sets the place of a point, not its rank.
			await point(0.15);
			expect(card()).toBe('400,00 € 11 janv. 2025 -100,00 € depuis le 1 janv. 2025');
			await point(1);
			expect(card()).toBe('900,00 € 11 avr. 2025 +500,00 € depuis le 11 janv. 2025');
			expect(names()).toEqual([
				'500,00 € · 1 janv. 2025',
				'400,00 € · 11 janv. 2025 · -100,00 € depuis le 1 janv. 2025',
				'900,00 € · 11 avr. 2025 · +500,00 € depuis le 11 janv. 2025'
			]);
		});

		it('keeps the last amount of a day', async () => {
			const { names } = await open([
				['2025-01-01T12:00:00.000Z', 50_000],
				['2025-01-11T08:00:00.000Z', 40_000],
				['2025-01-11T12:00:00.000Z', 60_000]
			]);
			expect(names()).toEqual([
				'500,00 € · 1 janv. 2025',
				'600,00 € · 11 janv. 2025 · +100,00 € depuis le 1 janv. 2025'
			]);
		});

		it('closes the card alone on a first Escape, the window on the next', async () => {
			const { point, card, onClose } = await open(HISTORY);
			await point(1);
			await userEvent.keyboard('{Escape}');
			expect(card()).toBeUndefined();
			expect(onClose).not.toHaveBeenCalled();
			await userEvent.keyboard('{Escape}');
			expect(onClose).toHaveBeenCalledTimes(1);
		});

		it.each([320, 390, 1280])('is as tall at every width, its card inside (%i)', async (width) => {
			const { chart, point } = await open(HISTORY, width);
			const box = chart.getBoundingClientRect();
			expect(box.height).toBe(160);
			for (const at of [0, 0.5, 1]) {
				await point(at);
				// The card is placed once it has been measured.
				await vi.waitFor(() => {
					const card = document.querySelector('[data-chart-card]')!.getBoundingClientRect();
					expect(card.left).toBeGreaterThanOrEqual(box.left);
					// Widths are measured in whole pixels.
					expect(card.right).toBeLessThan(box.right + 1);
				});
			}
		});

		it('shows a history of one day', async () => {
			const { names, point, card } = await open(HISTORY.slice(0, 1));
			expect(names()).toHaveLength(1);
			await point(0.5);
			expect(card()).toBe('500,00 € 1 janv. 2025');
		});
	});
});

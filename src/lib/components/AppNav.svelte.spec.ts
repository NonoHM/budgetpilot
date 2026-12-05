import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import AppNav from './AppNav.svelte';

const props = { userEmail: 'paul.mercier@example.test', isAdmin: false };

/** Paints a computed CSS colour onto a canvas and reads back sRGB, so oklch and hex compare alike. */
function srgb(color: string): [number, number, number] {
	const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
	return [r, g, b];
}

/** WCAG 2.2 relative luminance, written out here so the test owns its oracle. */
function luminance([r, g, b]: [number, number, number]): number {
	const lin = (v: number) =>
		v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

describe('AppNav.svelte', () => {
	it('opens the mobile "More" menu and lists the secondary pages as plain navigation links', async () => {
		await render(AppNav, { active: 'dashboard', ...props });

		const moreTrigger = page.getByRole('button', { name: "Plus d'options de navigation" });
		await expect.element(moreTrigger).toHaveAttribute('aria-expanded', 'false');

		await userEvent.click(moreTrigger);

		await expect.element(moreTrigger).toHaveAttribute('aria-expanded', 'true');

		const links = {
			'/rules': page.getByRole('menuitem', { name: 'Règles' }),
			'/imports': page.getByRole('menuitem', { name: 'Imports' }),
			'/net-worth': page.getByRole('menuitem', { name: 'Patrimoine' }),
			// #1272: Categories was reachable from no navigation.
			'/categories': page.getByRole('menuitem', { name: 'Catégories' })
		};
		for (const [href, link] of Object.entries(links)) {
			await expect.element(link).toHaveAttribute('href', href);
			// Plain navigation links, not forms/buttons: no submission side effect.
			expect(link.element().tagName).toBe('A');
		}
	});

	it('marks the active "More" item with aria-current=page and does not mark the others', async () => {
		await render(AppNav, { active: 'rules', ...props });

		await userEvent.click(page.getByRole('button', { name: "Plus d'options de navigation" }));

		await expect
			.element(page.getByRole('menuitem', { name: 'Règles' }))
			.toHaveAttribute('aria-current', 'page');
		await expect
			.element(page.getByRole('menuitem', { name: 'Imports' }))
			.not.toHaveAttribute('aria-current');
	});

	it('does not render the "More" menu items before the trigger is clicked', async () => {
		await render(AppNav, { active: 'dashboard', ...props });

		await expect.element(page.getByRole('menuitem', { name: 'Règles' })).not.toBeInTheDocument();
	});

	it('lists Categories in the main navigation and marks it current on its page', async () => {
		const { container } = await render(AppNav, { active: 'categories', ...props });

		const main = container.querySelector('nav[aria-label="Navigation principale"]') as HTMLElement;
		const link = [...main.querySelectorAll('a')].find(
			(a) => a.textContent?.trim() === 'Catégories'
		);
		expect(link?.getAttribute('href')).toBe('/categories');
		expect(link?.getAttribute('aria-current')).toBe('page');
		expect(main.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
	});

	it('highlights nothing when the page is in no section', async () => {
		const { container } = await render(AppNav, { active: null, ...props });

		expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
	});

	// Audit 2026-12-03, P1: the inactive bottom-bar label was zinc-400 on white, 2.6:1, under the
	// WCAG 2.2 AA 4.5:1 floor. Separates zinc-400 (red) from the muted role (green).
	it('paints the inactive bottom-bar labels at 4.5:1 or more against the bar', async () => {
		const { container } = await render(AppNav, { active: 'dashboard', ...props });

		const bar = container.querySelector('#app-nav-mobile-floating') as HTMLElement;
		const ground = luminance(srgb(getComputedStyle(bar).backgroundColor));
		const labels = [...bar.querySelectorAll('a:not([aria-current]) > span')];
		expect(labels).toHaveLength(3);
		for (const label of labels) {
			const ink = luminance(srgb(getComputedStyle(label).color));
			const ratio = (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05);
			expect(ratio).toBeGreaterThanOrEqual(4.5);
		}
	});

	// Owner 2026-12-05: the black pill behind the current tab widened it in some languages. As on
	// iOS and Material's bottom bar, the current tab is told by its ink alone, on the bar's own
	// ground. Separates the pill (a filled span) from ink on the bare bar, for a tab and for « Plus ».
	it.each([
		['dashboard', 'a[aria-current="page"] > span'],
		['categories', 'button > span']
	] as const)('marks the current tab (%s) by ink, with no pill', async (active, selector) => {
		await page.viewport(390, 844);
		const { container } = await render(AppNav, { active, ...props });
		const bar = container.querySelector('#app-nav-mobile-floating') as HTMLElement;
		const current = bar.querySelector(selector) as HTMLElement;
		const idle = bar.querySelector('a:not([aria-current]) > span') as HTMLElement;
		expect(getComputedStyle(current).backgroundColor).toBe('rgba(0, 0, 0, 0)');
		const ground = luminance(srgb(getComputedStyle(bar).backgroundColor));
		const contrast = (el: HTMLElement) => {
			const ink = luminance(srgb(getComputedStyle(el).color));
			return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05);
		};
		// Ink, not muted: the current tab reads clearly darker than its neighbours.
		expect(contrast(current)).toBeGreaterThan(contrast(idle) + 4);
	});
});

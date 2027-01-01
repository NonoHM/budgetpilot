import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import AppNav from './AppNav.svelte';

const props = {
	userEmail: 'paul.mercier@example.test',
	isAdmin: false,
	collapsed: false,
	ontoggle: () => {},
	folded: [],
	onfold: () => {},
	onsearch: () => {}
};

const PAGES = {
	'/': 'Tableau de bord',
	'/transactions': 'Transactions',
	'/budgets': 'Budgets',
	'/upcoming-bills': 'Échéances',
	'/reports': 'Rapports',
	'/net-worth': 'Patrimoine',
	'/categories': 'Catégories',
	'/rules': 'Règles',
	'/imports': 'Imports',
	'/receipts': 'Justificatifs'
};

function mainNav(container: Element): HTMLElement {
	return container.querySelector('nav[aria-label="Navigation principale"]') as HTMLElement;
}

/** This link's own bubble: the test pointer may still rest on the toggle and show another. */
function tipOf(link: Element): HTMLElement | null {
	return link.closest('li')!.querySelector<HTMLElement>('[role="tooltip"]');
}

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
			'/receipts': page.getByRole('menuitem', { name: 'Justificatifs' }),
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
	it.each([
		[390, 'fr'],
		[412, 'en']
	] as const)(
		'at %d px in %s, leaves the corner to the bubble and keeps every word apart',
		async (width, locale) => {
			await page.viewport(width, 800);
			overwriteGetLocale(() => locale);
			try {
				const { container } = await render(AppNav, { active: 'dashboard', ...props, bubble: true });
				const bar = container.querySelector('#app-nav-mobile-floating')!;
				// 48 px of bubble, 16 from the edge and 12 from the bar.
				expect(width - bar.getBoundingClientRect().right).toBeGreaterThanOrEqual(76);
				const words = [...bar.querySelectorAll('a > span, button > span')].map((span) => {
					const range = document.createRange();
					range.selectNodeContents(span);
					return range.getBoundingClientRect();
				});
				expect(words).toHaveLength(5);
				for (const [index, { left }] of words.entries())
					if (index > 0) expect(left - words[index - 1].right).toBeGreaterThanOrEqual(5);
				for (const tab of bar.querySelectorAll('a, button'))
					expect(tab.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
			} finally {
				overwriteGetLocale(() => 'fr');
			}
		}
	);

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

	it.each([false, true])('names every page beside its icon (collapsed: %s)', async (collapsed) => {
		await page.viewport(1280, 800);
		const { container } = await render(AppNav, { active: 'dashboard', ...props, collapsed });
		const links = [...mainNav(container).querySelectorAll('a')];
		expect(links.map((a) => [a.getAttribute('href'), a.textContent?.trim()])).toEqual(
			Object.entries(PAGES)
		);
		const icons = links.map((a) => a.querySelector('svg[aria-hidden="true"]')?.innerHTML);
		expect(icons.every(Boolean)).toBe(true);
		// One icon per page: two pages sharing one would be indistinguishable once collapsed.
		expect(new Set(icons).size).toBe(links.length);
	});

	it('collapses to a 64px column where only the icons show, none of them moving', async () => {
		await page.viewport(1280, 800);
		const view = await render(AppNav, { active: 'dashboard', ...props });
		const nav = mainNav(view.container);
		// The toggle included, by its button since its icon rests hidden: pressing twice in place
		// collapses and expands.
		const boxes = () =>
			[nav.parentElement!.querySelector('button')!, ...nav.querySelectorAll('a svg')].map((s) =>
				s.getBoundingClientRect()
			);
		const labelWidths = () =>
			[...nav.querySelectorAll('a > span')].map((s) => s.getBoundingClientRect().width);
		const at = () => boxes().map((b) => [Math.round(b.x + b.width / 2), Math.round(b.y)]);
		const before = at();
		expect(before).toHaveLength(Object.keys(PAGES).length + 1);
		expect(new Set(before.map(([x]) => x)).size).toBe(1);
		expect(nav.parentElement!.getBoundingClientRect().width).toBe(240);
		expect(Math.min(...labelWidths())).toBeGreaterThan(20);

		await view.rerender({ active: 'dashboard', ...props, collapsed: true });
		await vi.waitFor(() => expect(nav.parentElement!.getBoundingClientRect().width).toBe(64));
		expect(Math.max(...labelWidths())).toBe(1);
		expect(at()).toEqual(before);
	});

	// Owner 2026-12-26: the toggle wears the brand's symbol, and shows its own icon as soon as the
	// brand is pointed at, name included. The keyboard has no hover, so focus shows it too.
	it.each([false, true])(
		'shows the symbol at rest and the toggle icon on hover or keyboard focus (collapsed: %s)',
		async (collapsed) => {
			await page.viewport(1280, 800);
			const { container } = await render(AppNav, { active: 'dashboard', ...props, collapsed });
			const column = mainNav(container).parentElement!;
			const button = column.querySelector('button')!;
			const shown = () => ({
				symbols: [...column.querySelectorAll('img')].filter((i) => i.checkVisibility()).length,
				icon: button.querySelector('[data-icon^="sidebar"]')!.checkVisibility()
			});
			await userEvent.hover(column.querySelector('a[href="/imports"]')!);
			expect(shown()).toEqual({ symbols: 1, icon: false });
			const at = button.querySelector('img')!.parentElement!.getBoundingClientRect();
			const first = column.querySelector('nav a svg')!.getBoundingClientRect();
			expect(at.left + at.width / 2).toBeCloseTo(first.left + first.width / 2, 0);

			await userEvent.hover(button);
			expect(shown()).toEqual({ symbols: 0, icon: true });
			// Open, the bubble goes under the button: beside it, it would cut through the wordmark.
			const own = button.closest('[role="presentation"]')!;
			await vi.waitFor(() => {
				const tip = own.querySelector('[role="tooltip"]')!;
				expect(tip.textContent?.trim().replace(/\s+/g, ' ')).toBe(
					collapsed ? 'Déplier le menu Ctrl+B' : 'Réduire le menu Ctrl+B'
				);
				const [b, t] = [button.getBoundingClientRect(), tip.getBoundingClientRect()];
				expect(t.left).toBeGreaterThanOrEqual(collapsed ? b.right : 0);
				expect(t.top).toBeGreaterThanOrEqual(collapsed ? 0 : b.bottom);
			});
			await userEvent.hover(column.querySelector('a[href="/imports"]')!);
			expect(shown()).toEqual({ symbols: 1, icon: false });

			// The chevron points where the column's edge goes.
			expect(button.querySelector('svg')!.dataset.icon).toBe(
				collapsed ? 'sidebar-open' : 'sidebar-close'
			);
			if (!collapsed) {
				const name = column.querySelector('a')!;
				expect(name.textContent?.trim()).toBe('BudgetPilot');
				expect(name.getAttribute('href')).toBe('/');
				await userEvent.hover(name);
				expect(shown()).toEqual({ symbols: 0, icon: true });
				await userEvent.hover(column.querySelector('a[href="/imports"]')!);
			}

			await userEvent.tab();
			expect(document.activeElement).toBe(button);
			expect(shown()).toEqual({ symbols: 0, icon: true });
		}
	);

	it('names the toggle by what it does next, and calls back', async () => {
		await page.viewport(1280, 800);
		const ontoggle = vi.fn();
		const view = await render(AppNav, { active: 'dashboard', ...props, ontoggle });
		const collapse = page.getByRole('button', { name: 'Réduire le menu' });
		await userEvent.click(collapse);
		expect(ontoggle).toHaveBeenCalledTimes(1);

		const element = collapse.element();
		await view.rerender({ active: 'dashboard', ...props, ontoggle, collapsed: true });
		// The same element, so the keyboard focus survives the press.
		expect(page.getByRole('button', { name: 'Déplier le menu' }).element()).toBe(element);
	});

	it('folds a group to its heading, keeping the current page', async () => {
		await page.viewport(1280, 800);
		const onfold = vi.fn();
		const folded = { ...props, folded: ['organize'] as const, onfold };
		const { container, rerender } = await render(AppNav, { active: 'budgets', ...folded });
		const nav = mainNav(container);
		const shown = () => [...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'));
		const all = Object.keys(PAGES);

		expect(shown()).toEqual(all.slice(0, 6));
		await userEvent.click(page.getByRole('button', { name: 'Organiser' }));
		expect(onfold).toHaveBeenCalledExactlyOnceWith('organize');

		await rerender({ active: 'rules' });
		expect(shown()).toEqual([...all.slice(0, 6), '/rules']);
		expect(nav.querySelector('a[href="/rules"]')?.getAttribute('aria-current')).toBe('page');

		// Icons only: no heading left to press, so nothing may stay hidden behind one.
		await rerender({ collapsed: true });
		expect(shown()).toEqual(all);
		expect(nav.querySelectorAll('button')).toHaveLength(0);
	});

	it('toggles on Ctrl+B, announced on the button, but not while typing or behind a dialog', async () => {
		await page.viewport(1280, 800);
		const ontoggle = vi.fn();
		const { container } = await render(AppNav, { active: 'dashboard', ...props, ontoggle });
		const button = page.getByRole('button', { name: 'Réduire le menu' });
		await expect.element(button).toHaveAttribute('aria-keyshortcuts', 'Control+B');

		await userEvent.keyboard('{Control>}b{/Control}');
		expect(ontoggle).toHaveBeenCalledTimes(1);
		for (const other of [
			'b',
			'{Control>}{Shift>}b{/Shift}{/Control}',
			'{Control>}{Alt>}b{/Alt}{/Control}'
		])
			await userEvent.keyboard(other);
		expect(ontoggle).toHaveBeenCalledTimes(1);

		const field = document.createElement('input');
		container.append(field);
		field.focus();
		await userEvent.keyboard('{Control>}b{/Control}');
		expect(ontoggle).toHaveBeenCalledTimes(1);
		field.remove();

		const dialog = document.createElement('div');
		dialog.setAttribute('aria-modal', 'true');
		container.append(dialog);
		await userEvent.keyboard('{Control>}b{/Control}');
		expect(ontoggle).toHaveBeenCalledTimes(1);
		dialog.remove();

		// Below `lg` there is no column to toggle.
		await page.viewport(390, 844);
		await userEvent.keyboard('{Control>}b{/Control}');
		expect(ontoggle).toHaveBeenCalledTimes(1);
	});

	it('keeps the page name beside its icon while a short column scrolls', async () => {
		await page.viewport(1280, 400);
		const { container } = await render(AppNav, { active: 'dashboard', ...props, collapsed: true });
		const nav = mainNav(container);
		const link = nav.querySelector<HTMLElement>('a[href="/imports"]')!;
		link.focus({ preventScroll: true });
		await vi.waitFor(() => expect(tipOf(link)).not.toBeNull());
		const middle = (el: Element) => {
			const box = el.getBoundingClientRect();
			return box.top + box.height / 2;
		};
		const before = middle(link);
		nav.scrollTop = 60;
		await vi.waitFor(() => expect(middle(link)).toBe(before - 60));
		await vi.waitFor(() => {
			const tip = tipOf(link)!;
			expect(Math.abs(middle(tip) - middle(link))).toBeLessThanOrEqual(1);
		});
	});

	it('shows the page name beside the focused icon when collapsed, and not when expanded', async () => {
		await page.viewport(1280, 800);
		const view = await render(AppNav, { active: 'dashboard', ...props, collapsed: true });
		const link = mainNav(view.container).querySelector<HTMLElement>('a[href="/budgets"]')!;
		link.focus();
		await vi.waitFor(() => expect(tipOf(link)).not.toBeNull());
		const tip = tipOf(link)!;
		expect(tip.textContent?.trim()).toBe('Budgets');
		// `fixed`, or the scrolling nav would clip it.
		expect(getComputedStyle(tip).position).toBe('fixed');
		const [t, l] = [tip.getBoundingClientRect(), link.getBoundingClientRect()];
		// Past the column's edge, never across it.
		expect(t.left).toBeGreaterThan(64);
		expect(Math.abs(t.top + t.height / 2 - (l.top + l.height / 2))).toBeLessThanOrEqual(1);

		link.blur();
		await view.rerender({ active: 'dashboard', ...props, collapsed: false });
		await vi.waitFor(() => expect(tipOf(link)).toBeNull());
		link.focus();
		await new Promise((done) => setTimeout(done, 50));
		expect(tipOf(link)).toBeNull();
	});
});

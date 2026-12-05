import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

type Rule = PageData['rules'][number];

/** The page carries a mobile and a desktop tree; only one is displayed, so count what is seen. */
const seen = (text: string) =>
	page
		.getByText(text)
		.elements()
		.filter((el) => el.checkVisibility()).length;

function rule(id: string, name: string, defaultRuleKey: string | null): Rule {
	return {
		id,
		userId: 'u1',
		name,
		matchText: name.toLowerCase(),
		targetCategory: 'Groceries',
		targetNature: null,
		isRegex: false,
		enabled: true,
		defaultRuleKey,
		paused: false,
		createdAt: '2026-12-01T00:00:00.000Z',
		updatedAt: '2026-12-01T00:00:00.000Z'
	} as Rule;
}

function data(rules: Rule[]): PageData {
	return {
		user: { email: 'user@example.com', role: 'USER' },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		rules,
		categories: [{ id: 'c1', name: 'Groceries' }],
		natureOptions: [],
		preview: null
	} as unknown as PageData;
}

// #1295 Rules P1: about 160 predefined rules were listed by default, 30 screens at 390. The member's
// own rules lead; the predefined ones are one switch away, and a search reaches them all.
describe('/rules — predefined rules folded (#1295)', () => {
	it('has one page heading', async () => {
		await render(Page, { data: data([rule('a', 'Mine', null)]), form: null });

		await expect
			.element(page.getByRole('heading', { level: 1, name: m.rules_heading() }))
			.toBeVisible();
	});

	it('lists the member’s own rules and hides the predefined ones on arrival', async () => {
		await render(Page, {
			data: data([rule('a', 'Mine', null), rule('b', 'Carrefour', 'k-carrefour')]),
			form: null
		});

		await expect.poll(() => seen('Mine')).toBeGreaterThan(0);
		expect(seen('Carrefour')).toBe(0);
	});

	it('says the predefined rules exist when the member has none of their own, and shows them on demand', async () => {
		await render(Page, { data: data([rule('b', 'Carrefour', 'k-carrefour')]), form: null });

		await expect.poll(() => seen(m.rules_defaults_hidden())).toBeGreaterThan(0);
		expect(seen(m.rules_no_match())).toBe(0);
		await userEvent.click(
			page.getByRole('button', { name: m.rules_toggle_show_defaults(), exact: true }).first()
		);
		await expect.poll(() => seen('Carrefour')).toBeGreaterThan(0);
	});

	it('offers to restore the suggested rules only once the predefined ones are shown', async () => {
		await render(Page, { data: data([rule('a', 'Mine', null)]), form: null });

		await expect.poll(() => seen('Mine')).toBeGreaterThan(0);
		expect(seen(m.rules_restore_defaults())).toBe(0);
		await userEvent.click(
			page.getByRole('switch', { name: m.rules_toggle_show_defaults() }).first()
		);
		await expect.poll(() => seen(m.rules_restore_defaults())).toBeGreaterThan(0);
	});

	it('finds a predefined rule by search while they are folded', async () => {
		await render(Page, {
			data: data([rule('a', 'Mine', null), rule('b', 'Carrefour', 'k-carrefour')]),
			form: null
		});

		await userEvent.fill(page.getByRole('searchbox'), 'carre');
		await expect.poll(() => seen('Carrefour')).toBeGreaterThan(0);
	});
});

/**
 * At 1280 a table row shows its actions as icons, each named for its row: a pencil and a red
 * trash, no « ⋮ » alone and no words (#1295, owner: a bare « ⋮ » in a table says nothing).
 */
function rowIcons(name: string): { label: string; text: string; title: string; danger: boolean }[] {
	return [...document.querySelectorAll<HTMLButtonElement>('tbody button[aria-label][title]')]
		.filter((b) => b.checkVisibility() && b.getAttribute('aria-label')!.endsWith(` ${name}`))
		.map((b) => ({
			label: b.getAttribute('aria-label')!,
			text: b.textContent?.trim() ?? '',
			title: b.title,
			danger: b.className.includes('rose')
		}));
}

describe('/rules at 1280: icons on the row (#1295)', () => {
	it('shows edit and a red delete as named icons, and no « ⋮ »', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: data([rule('r1', 'Bakery', null)]), form: null });
		expect(rowIcons('Bakery')).toEqual([
			{ label: 'Modifier Bakery', text: '', title: 'Modifier', danger: false },
			{ label: 'Supprimer Bakery', text: '', title: 'Supprimer', danger: true }
		]);
		expect(document.querySelector('tbody button[aria-label^="Actions"]')).toBeNull();
	});
	// Owner 2026-12-04: an « Actions » header over two icons says nothing the icons do not. The
	// header stays for a screen reader's table navigation, hidden like /categories'.
	it('keeps the actions header for assistive tech only', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: data([rule('r1', 'Bakery', null)]), form: null });
		const last = [...document.querySelectorAll('thead th')].at(-1)!;
		expect(last.textContent?.trim()).toBe('Actions');
		expect(last.className.split(' ')).toContain('sr-only');
	});
});

// Owner 2026-12-04: « Active » beside an on switch under « Statut » repeats the switch. The word
// stays only where it says something the switch cannot: a paused rule (#161), whose switch is on
// while the rule does not fire.
describe('/rules at 1280: the status word only where the switch is not the truth', () => {
	function statusCell(name: string): HTMLElement {
		const row = [...document.querySelectorAll<HTMLElement>('tbody tr')].find(
			(r) => r.checkVisibility() && r.textContent?.includes(name)
		)!;
		return row.querySelector<HTMLElement>('[role="switch"]')!.closest('td')!;
	}

	it('shows no word beside a switch that tells the state', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: data([rule('r1', 'Bakery', null)]), form: null });
		expect(statusCell('Bakery').textContent?.trim()).toBe('');
	});

	it('keeps « En pause » for a paused rule', async () => {
		await page.viewport(1280, 900);
		const paused = { ...rule('r2', 'Cinema', null), paused: true } as Rule;
		await render(Page, { data: data([paused]), form: null });
		expect(statusCell('Cinema').textContent).toContain('En pause');
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, { data: data([rule('b', 'Carrefour', 'k-carrefour')]), form: null });
		expectHeaderActionsAt390();
	});
});

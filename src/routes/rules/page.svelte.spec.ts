import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import type { PageData } from './$types';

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

/** At 1280 a row's actions sit in one « ⋮ » menu, as on the cards at 390 (#1295, owner). */
async function openRowMenu(name: string): Promise<(string | undefined)[]> {
	const { page } = await import('vitest/browser');
	const triggers = [
		...document.querySelectorAll(`button[aria-label="Actions pour ${name}"]`)
	].filter((b) => b.checkVisibility()) as HTMLButtonElement[];
	expect(triggers).toHaveLength(1);
	await page.getByRole('button', { name: `Actions pour ${name}` }).click();
	return page
		.getByRole('menuitem')
		.elements()
		.map((el) => el.textContent?.trim());
}

describe('/rules at 1280: one row menu (#1295)', () => {
	it('puts edit and delete in the row menu, with no word buttons on the row', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: data([rule('r1', 'Bakery', null)]), form: null });
		const words = [...document.querySelectorAll('tbody button')].filter(
			(b) =>
				b.checkVisibility() &&
				['Éditer', 'Modifier', 'Supprimer'].includes(b.textContent?.trim() ?? '')
		);
		expect(words).toHaveLength(0);
		expect(await openRowMenu('Bakery')).toEqual(['Modifier', 'Supprimer']);
	});
});

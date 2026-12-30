import * as m from '$lib/paraglide/messages';
import { page } from 'vitest/browser';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

// Verifies the page-level/modal AlertBanner gating introduced for form.error and form.success
// on /budgets (src/routes/budgets/+page.svelte): budgets previously had ZERO post-action
// feedback, and now reuses a single generic `form.error` key for both a page-level banner and
// each modal's own contextual banner. Without gating (`!showCreateModal && !editingBudget &&
// !deletingBudget`), opening a modal with a form error would render the SAME message twice via
// two role="alert" elements — this suite proves exactly one is ever rendered.

function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		budgets: [],
		otherBudgets: [],
		categoryOptions: ['Alimentation'],
		categories: [{ name: 'Alimentation' }],
		currentMonth: '2026-07',
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		...overrides
	} as PageData;
}

describe('/budgets AlertBanner gating', () => {
	it('shows the page-level error banner when no modal is open', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { error: 'Boom' } as unknown as ActionData
		});

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
		await expect.element(screen.getByText('Boom')).toBeInTheDocument();
	});

	it('renders exactly one role="alert" (not two) while the create modal is open with a form error', async () => {
		const screen = await render(Page, {
			data: baseData({ budgets: [] }),
			form: { error: 'Category is required' } as unknown as ActionData
		});

		// Open the create modal via the empty-state CTA (data.budgets is empty).
		await screen.getByText('Créer mon premier budget').click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('renders exactly one role="alert" while the delete ConfirmDialog is open with a form error', async () => {
		await render(Page, {
			data: baseData({
				budgets: [
					{
						id: 'b1',
						categoryName: 'Alimentation',
						amountCents: 25000,
						amountEuros: '250,00',
						spentCents: 1000,
						carryFromMonth: null,
						carriedCents: 0,
						availableCents: 25000,
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: { error: 'Delete failed' } as unknown as ActionData
		});

		await page.getByRole('button', { name: 'Actions pour Alimentation' }).click();
		await page.getByRole('menuitem', { name: 'Supprimer' }).click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('shows the success banner with the server-provided text after a successful action', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { success: 'Budget créé' } as unknown as ActionData
		});

		const statuses = document.querySelectorAll('[role="status"]');
		expect(statuses.length).toBe(1);
		await expect.element(screen.getByText('Budget créé')).toBeInTheDocument();
	});

	it('renders no alert/status banner when form is null', async () => {
		await render(Page, { data: baseData(), form: null });

		expect(document.querySelectorAll('[role="alert"]').length).toBe(0);
		expect(document.querySelectorAll('[role="status"]').length).toBe(0);
	});
});

/**
 * The other half of the wrong-month defect: this is what the month KEY becomes on screen.
 *
 * `getCurrentMonth()` produces the key and is asserted directly, under a pinned clock and a pinned
 * timezone, in `src/lib/server/budget/dashboard.spec.ts`. This block pins the key to the French
 * word the user actually reads, so the two together say: at 2026-08-31 23:30 UTC the header used
 * to print « septembre 2026 » over August's figures, and now prints « août 2026 ».
 *
 * Deliberately not a second copy of `formatCurrentMonth` — it renders the real page and reads the
 * real subtitle, so a change to that helper is visible here rather than agreed with by a twin.
 */
describe('/budgets header month', () => {
	it('names août for the 2026-08 key that a UTC clock produces at the month boundary', async () => {
		const screen = await render(Page, { data: baseData({ currentMonth: '2026-08' }), form: null });

		await expect.element(screen.getByText(/août 2026/)).toBeInTheDocument();
		expect(document.body.textContent).not.toContain('septembre 2026');
	});

	it('names septembre for 2026-09, so the assertion above is about the key and not the word', async () => {
		const screen = await render(Page, { data: baseData({ currentMonth: '2026-09' }), form: null });

		await expect.element(screen.getByText(/septembre 2026/)).toBeInTheDocument();
	});
});

describe('/budgets carry (#1456)', () => {
	const carried = {
		id: 'b1',
		categoryName: 'Alimentation',
		amountCents: 10000,
		amountEuros: '100,00',
		spentCents: 6000,
		carryFromMonth: '2026-06',
		carriedCents: 4000,
		availableCents: 14000,
		createdAt: '2026-06-01T00:00:00.000Z',
		updatedAt: '2026-06-01T00:00:00.000Z'
	};

	it('says where the extra came from and counts it in the ceiling', async () => {
		const screen = await render(Page, { data: baseData({ budgets: [carried] }), form: null });
		const line = screen.getByText(/reporté/).first();
		await expect.element(line).toBeInTheDocument();
		// The whole sentence, so a doubled or missing part fails (AGENTS.md, substring assertions).
		expect(line.element().textContent?.replace(/\s/g, ' ')).toBe('Dont 40,00 € reporté');
		await expect.element(screen.getByText(/sur 140,00\s€/)).toBeInTheDocument();
	});

	it('opens the edit form with the box ticked for a budget that carries', async () => {
		const screen = await render(Page, { data: baseData({ budgets: [carried] }), form: null });
		await page.getByRole('button', { name: 'Actions pour Alimentation' }).click();
		await page.getByRole('menuitem', { name: 'Modifier' }).click();
		await expect
			.element(screen.getByRole('checkbox', { name: 'Reporter le reste au mois suivant' }))
			.toBeChecked();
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

describe('/budgets at 1280: one card menu (#1295)', () => {
	it('shows the same card and menu as at 390, with no pencil or trash on the card', async () => {
		await page.viewport(1280, 900);
		await render(Page, {
			data: baseData({
				budgets: [
					{
						id: 'b2',
						categoryName: 'Alimentation',
						amountCents: 10000,
						amountEuros: '100,00',
						spentCents: 6000,
						carryFromMonth: null,
						carriedCents: 0,
						availableCents: 10000,
						createdAt: '2026-06-01T00:00:00.000Z',
						updatedAt: '2026-06-01T00:00:00.000Z'
					}
				]
			} as Partial<PageData>),
			form: null
		});
		const icons = [...document.querySelectorAll('button[aria-label]')].filter(
			(b) =>
				b.checkVisibility() && /^(Modifier|Supprimer) /.test(b.getAttribute('aria-label') ?? '')
		);
		expect(icons).toHaveLength(0);
		expect(await openRowMenu('Alimentation')).toEqual(['Modifier', 'Supprimer']);
	});
});

describe('/budgets at 1280: the total leads (#1295)', () => {
	it('puts the total band above the first budget card', async () => {
		await page.viewport(1280, 900);
		const screen = await render(Page, {
			data: baseData({
				budgets: [
					{
						id: 'b3',
						categoryName: 'Alimentation',
						amountCents: 10000,
						amountEuros: '100,00',
						spentCents: 6000,
						carryFromMonth: null,
						carriedCents: 0,
						availableCents: 10000,
						createdAt: '2026-06-01T00:00:00.000Z',
						updatedAt: '2026-06-01T00:00:00.000Z'
					}
				]
			} as Partial<PageData>),
			form: null
		});
		const total = document.querySelector('[data-hero]')!;
		const card = screen.getByRole('button', { name: 'Actions pour Alimentation' }).element();
		expect(total.getBoundingClientRect().top).toBeLessThan(card.getBoundingClientRect().top);
	});
});

describe('/budgets: what is left leads (#1877)', () => {
	const budget = (categoryName: string, spentCents: number, availableCents: number) =>
		({
			id: categoryName,
			categoryName,
			amountCents: availableCents,
			amountEuros: '100,00',
			spentCents,
			carryFromMonth: null,
			carriedCents: 0,
			availableCents,
			createdAt: '2026-06-01T00:00:00.000Z',
			updatedAt: '2026-06-01T00:00:00.000Z'
		}) as PageData['budgets'][number];
	const show = async (budgets: PageData['budgets']) => {
		const { container } = await render(Page, { data: baseData({ budgets }), form: null });
		return {
			container,
			hero: [...container.querySelectorAll('[data-hero] dd')].map((e) =>
				e.textContent!.replace(/\s/g, ' ').trim()
			)
		};
	};

	it('adds up what is left, what is spent and the limits', async () => {
		const { container, hero } = await show([
			budget('Alimentation', 14_922, 30_000),
			budget('Transport', 5_010, 6_200)
		]);
		expect(hero).toEqual(['162,68 €', '199,32 €', '362,00 €']);
		expect(container.querySelector('[data-hero]')!.textContent).toContain('55% utilisé');
	});

	it('goes below zero once more is spent than every limit together', async () => {
		const { hero } = await show([budget('Alimentation', 11_550, 8_000)]);
		expect(hero[0]).toBe('-35,50 €');
	});

	it('puts the budgets that need a look first', async () => {
		const { container } = await show([
			budget('Abonnements', 1_199, 4_500),
			budget('Restauration', 11_550, 8_000),
			budget('Transport', 5_010, 6_200)
		]);
		expect(
			[...container.querySelectorAll('button[aria-label^="Actions pour"]')].map((e) =>
				e.getAttribute('aria-label')
			)
		).toEqual(['Actions pour Restauration', 'Actions pour Transport', 'Actions pour Abonnements']);
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, {
			data: baseData({
				budgets: [
					{
						id: 'b1',
						categoryName: 'Alimentation',
						amountCents: 25000,
						amountEuros: '250,00',
						spentCents: 1000,
						carryFromMonth: null,
						carriedCents: 0,
						availableCents: 25000,
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			} as Partial<PageData>),
			form: null
		});
		expectHeaderActionsAt390();
	});
});

// #1478, #1564: a budget kept in an old base was hidden behind « Aucun budget défini ». Each test
// separates the empty state from the list: rendering the empty state whenever `budgets` is empty
// fails the first; dropping the section fails both.
describe('/budgets: budgets in another currency', () => {
	const usd = {
		id: 'u1',
		categoryName: 'Alimentation',
		amountCents: 25_000,
		currency: 'USD',
		exponent: 2
	};

	it('lists them in their own currency instead of the empty state', async () => {
		const screen = await render(Page, {
			data: baseData({ otherBudgets: [usd] }),
			form: null as unknown as ActionData
		});
		await expect.element(screen.getByText('Dans une autre devise')).toBeInTheDocument();
		await expect.element(screen.getByText(/250,00\s\$US/)).toBeInTheDocument();
		expect(document.body.textContent).not.toContain('Aucun budget défini');
	});

	it('shows three, then the others on demand (#1912)', async () => {
		const others = (length: number) =>
			Array.from({ length }, (_, i) => ({ ...usd, id: `u${i}`, categoryName: `Poste ${i}` }));
		const shown = () => document.querySelectorAll('#other-budgets-list > *').length;
		const screen = await render(Page, {
			data: baseData({ otherBudgets: others(4) }),
			form: null as unknown as ActionData
		});
		expect(shown()).toBe(3);
		await screen.getByRole('button', { name: m.common_see_all({ count: 4 }) }).click();
		await expect.element(screen.getByText('Poste 3')).toBeInTheDocument();
		expect(shown()).toBe(4);
		await screen.getByRole('button', { name: m.common_see_less() }).click();
		await expect.poll(shown).toBe(3);

		await screen.rerender({ data: baseData({ otherBudgets: others(3) }) });
		await expect
			.poll(() => document.querySelector('[aria-controls="other-budgets-list"]'))
			.toBe(null);
		expect(shown()).toBe(3);
	});

	it('edits one with its amount left for the base, so saving moves it', async () => {
		const screen = await render(Page, {
			data: baseData({ otherBudgets: [usd] }),
			form: null as unknown as ActionData
		});
		await screen.getByRole('button', { name: /Alimentation/ }).click();
		await screen.getByRole('menuitem', { name: 'Modifier' }).click();
		await expect.element(screen.getByLabelText('Montant mensuel')).toHaveValue('');
	});
});

describe('/budgets: a new budget on a category that has one (#1561)', () => {
	const existing = {
		id: 'b1',
		categoryName: 'Alimentation',
		amountCents: 30000,
		amountEuros: '300,00',
		spentCents: 0,
		carryFromMonth: '2026-06',
		carriedCents: 0,
		availableCents: 30000,
		createdAt: '2026-06-01T00:00:00.000Z',
		updatedAt: '2026-06-01T00:00:00.000Z'
	};
	const refused = (id: string) =>
		({ error: 'Déjà un budget', existingBudgetId: id }) as unknown as ActionData;

	it('opens that budget with its own limit and carry, and the refusal goes away', async () => {
		await render(Page, { data: baseData({ budgets: [existing] }), form: refused('b1') });
		await page.getByRole('button', { name: 'Nouveau budget' }).click();
		await page.getByRole('button', { name: 'Le modifier' }).click();

		const dialog = page.getByRole('dialog', { name: 'Modifier le budget' });
		await expect.element(dialog.getByLabelText('Montant mensuel')).toHaveValue('300,00');
		await expect.element(dialog.getByRole('checkbox')).toBeChecked();
		expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0);
		expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
	});

	it('opens a budget kept in an old base with no amount', async () => {
		const other = {
			id: 'b2',
			categoryName: 'Loisirs',
			amountCents: 7700,
			currency: 'USD',
			exponent: 2
		};
		await render(Page, {
			data: baseData({ otherBudgets: [other] as PageData['otherBudgets'] }),
			form: refused('b2')
		});
		await page.getByRole('button', { name: 'Nouveau budget' }).click();
		await page.getByRole('button', { name: 'Le modifier' }).click();

		const dialog = page.getByRole('dialog', { name: 'Modifier le budget' });
		await expect.element(dialog.getByLabelText('Montant mensuel')).toHaveValue('');
	});
});

// #1670: saving a budget moves the digits of the totals it changed: what is left, then the limits.
describe('/budgets totals', () => {
	it('moves the changed digits when a budget changes', async () => {
		const budget = (amountCents: number) =>
			({
				id: 'b1',
				categoryName: 'Alimentation',
				amountCents,
				amountEuros: `${amountCents / 100},00`,
				spentCents: 1000,
				carryFromMonth: null,
				carriedCents: 0,
				availableCents: amountCents,
				createdAt: '2026-07-01T00:00:00.000Z',
				updatedAt: '2026-07-01T00:00:00.000Z'
			}) as PageData['budgets'][number];
		const { container, rerender } = await render(Page, {
			data: baseData({ budgets: [budget(25000)] }),
			form: null
		});
		await rerender({ data: baseData({ budgets: [budget(27000)] }) });
		expect([...container.querySelectorAll('[data-rolling]')].map((e) => e.textContent)).toEqual([
			'6',
			'7'
		]);
	});
});

describe('/budgets, what « Fill from history » read (#1787)', () => {
	const prefill = (overrides = {}) => ({
		window: 3 as const,
		requested: false,
		months: ['2026-11', '2026-10'],
		choices: [{ window: 3 as const, months: 2 }],
		uncategorizedCount: 0,
		proposals: [
			{
				categoryName: 'Maison',
				currentCents: null,
				carries: false,
				proposedCents: 9_000,
				source: 'average' as const
			}
		],
		...overrides
	});

	it('names the months averaged, oldest first', async () => {
		const screen = await render(Page, { data: baseData({ prefill: prefill() }), form: null });
		await expect
			.element(screen.getByText(/^D'après les dépenses réelles : octobre\s–\snovembre 2026\.$/))
			.toBeVisible();
	});

	it('says on the empty page that uncategorized expenses are why nothing is proposed', async () => {
		const screen = await render(Page, {
			data: baseData({ prefill: prefill({ proposals: [], uncategorizedCount: 7 }) }),
			form: null
		});
		await expect.element(screen.getByText('Créer mon premier budget')).toBeVisible();
		await expect
			.element(screen.getByTestId('prefill-uncategorized'))
			.toHaveTextContent('7 dépenses sans catégorie ignorées. Classer');
	});
});

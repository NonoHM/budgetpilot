import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
const at = vi.hoisted(() => ({ url: new URL('http://localhost/rules') }));
vi.mock('$app/state', () => ({ page: at, navigating: { to: null }, updated: { current: false } }));

import '../layout.css';
import { pageOf } from '$lib/domain/paging';
import { toggleAmounts } from '$lib/money/amountsHidden.svelte';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import type { PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

beforeEach(() => {
	at.url = new URL('http://localhost/rules');
});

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
		unknownDirection: false,
		accountId: null,
		direction: null,
		amountMinMinor: null,
		amountMaxMinor: null,
		amountCurrency: null,
		amountExponent: null,
		tagIds: [],
		createdAt: '2026-12-01T00:00:00.000Z',
		updatedAt: '2026-12-01T00:00:00.000Z'
	} as Rule;
}

/** What the server gives: the rows of this page, and how many rules there are with the hidden ones. */
function data(rules: Rule[], ruleCount = rules.length, defaults = false): PageData {
	return {
		user: { email: 'user@example.com', role: 'USER' },
		baseDenomination: { currency: 'EUR', exponent: 2 },
		rules,
		paging: pageOf(rules.length, null, 25),
		size: 25,
		defaults,
		ruleCount,
		categories: [{ id: 'c1', name: 'Groceries' }],
		natureOptions: [],
		preview: null,
		accounts: [],
		tags: [],
		suggestions: []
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

	it('says the predefined rules exist when the member has none of their own, and leads to them', async () => {
		await render(Page, { data: data([], 160), form: null });

		await expect.poll(() => seen(m.rules_defaults_hidden())).toBe(1);
		expect(seen(m.rules_empty())).toBe(0);
		await expect
			.element(page.getByRole('link', { name: m.rules_toggle_show_defaults(), exact: true }))
			.toHaveAttribute('href', '/rules?defaults=1');
	});

	it('offers to restore the suggested rules only once the predefined ones are shown', async () => {
		const { rerender } = await render(Page, { data: data([rule('a', 'Mine', null)]), form: null });
		await expect.poll(() => seen('Mine')).toBeGreaterThan(0);
		expect(seen(m.rules_restore_defaults())).toBe(0);

		await rerender({ data: data([rule('a', 'Mine', null)], 160, true), form: null });
		await expect.poll(() => seen(m.rules_restore_defaults())).toBe(1);
		await expect
			.element(page.getByRole('switch', { name: m.rules_toggle_show_defaults() }))
			.toBeChecked();
	});

	it('still offers to restore them when no rule is left at all', async () => {
		await render(Page, { data: data([], 0), form: null });
		await expect.poll(() => seen(m.rules_restore_defaults())).toBe(1);
	});

	// One rule of their own is not worth a search, but 160 hidden ones are.
	it('searches the predefined rules while they are folded', async () => {
		await render(Page, { data: data([rule('a', 'Mine', null)], 160), form: null });
		await expect
			.element(page.getByRole('searchbox', { name: m.rules_search_placeholder() }))
			.toBeVisible();
	});

	it('draws no search over a handful of rules', async () => {
		await render(Page, { data: data([rule('a', 'Mine', null)]), form: null });
		await expect.poll(() => seen('Mine')).toBeGreaterThan(0);
		expect(page.getByRole('searchbox').query()).toBeNull();
	});
});

// #1879: the shared table.
describe('/rules sorted, searched and turned page by page (#1879)', () => {
	beforeEach(() => page.viewport(1280, 900));

	it('sorts by name, category and status from the titles, and keeps the rest of the address', async () => {
		at.url = new URL('http://localhost/rules?defaults=1&q=ba&sort=name:asc&page=2&preview=1');
		await render(Page, { data: data([rule('a', 'Bakery', null)], 160, true), form: null });
		const links = [...document.querySelectorAll<HTMLAnchorElement>('thead a')];
		expect(links.map((a) => new URL(a.href).searchParams.get('sort'))).toEqual([
			'name:desc',
			'category:asc',
			'status:asc'
		]);
		expect(links[1].getAttribute('href')).toBe('/rules?defaults=1&q=ba&sort=category%3Aasc');
		expect(links[0].closest('th')!.getAttribute('aria-sort')).toBe('ascending');
	});

	it('saves from where the list stands', async () => {
		at.url = new URL('http://localhost/rules?defaults=1&page=2&preview=1');
		await render(Page, { data: data([rule('a', 'Bakery', null)], 160, true), form: null });
		expect(document.querySelector('tbody form:has([name="enabled"])')!.getAttribute('action')).toBe(
			'?defaults=1&page=2&/toggle'
		);
	});

	it('previews the page the reader is on', async () => {
		at.url = new URL('http://localhost/rules?defaults=1&page=2');
		await render(Page, { data: data([rule('a', 'Bakery', null)], 160, true), form: null });
		await expect
			.element(page.getByRole('link', { name: m.rules_preview() }))
			.toHaveAttribute('href', '/rules?defaults=1&preview=1&page=2');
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
		expect(last.querySelector('.sr-only')?.textContent).toBe('Actions');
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

// #1457: a rule's conditions and tags are read on its row, in one line, without opening it.
describe('/rules: conditions and tags on the row (#1457)', () => {
	function withConditions(): PageData {
		const conditioned = {
			...rule('c', 'Cinema', null),
			accountId: 'acc-1',
			direction: 'debit',
			amountMinMinor: 1000,
			amountMaxMinor: 5000,
			amountCurrency: 'EUR',
			amountExponent: 2,
			tagIds: ['t-1']
		} as Rule;
		return {
			...data([conditioned]),
			accounts: [{ id: 'acc-1', name: 'Compte courant', currency: 'EUR', exponent: 2 }],
			tags: [{ id: 't-1', name: 'Sorties', colorToken: 'clay' }]
		} as unknown as PageData;
	}

	for (const width of [390, 1280]) {
		it(`says the account, the direction and the range in one line at ${width}`, async () => {
			await page.viewport(width, 900);
			await render(Page, { data: withConditions(), form: null });
			const line = page
				.getByText(/Compte courant/)
				.elements()
				.find((el) => el.checkVisibility());
			// fr formats the euro sign after a narrow no-break space; \s folds it to a space.
			expect(line?.textContent?.replace(/\s/g, ' ')).toBe(
				'Compte courant · Argent sorti · 10,00 € à 50,00 €'
			);
			expect(seen('Sorties')).toBeGreaterThan(0);
		});
	}

	// #1826: two plain fields, not `MoneyInput`. The empty one shows no dots, or it reads as filled.
	it('masks the filled bound of the edit form once the amounts are hidden', async () => {
		const rules = withConditions();
		rules.rules[0].amountMaxMinor = null;
		toggleAmounts();
		try {
			const { container } = await render(Page, { data: rules, form: null });
			await userEvent.click(page.getByRole('button', { name: m.common_edit() }).first());
			await expect.element(page.getByRole('dialog')).toBeInTheDocument();
			const dots = (name: string) =>
				getComputedStyle(container.ownerDocument.querySelector(`input[name=${name}]`)!)
					.backgroundImage;
			expect(dots('amountMin')).toContain('radial-gradient');
			expect(dots('amountMax')).toBe('none');
		} finally {
			toggleAmounts();
			document.cookie = 'bp-amounts=; path=/; max-age=0';
		}
	});

	it('adds no line to a rule with no condition', async () => {
		await render(Page, { data: data([rule('a', 'Mine', null)]), form: null });
		expect(seen(m.import_designate_amount_sign_out())).toBe(0);
	});
});

describe('/rules: the conditions section stays as the member left it (#1457)', () => {
	it('stays open while the member picks a category', async () => {
		// SEPARATES « the open state belongs to the member » FROM « the template re-applies its
		// closed default », which folds the section away under the member's cursor mid-form.
		await render(Page, { data: data([]), form: null });
		await userEvent.click(page.getByRole('button', { name: m.rules_new() }).first());
		await userEvent.click(page.getByText(m.rules_more_conditions()));
		const details = page.getByRole('dialog').element().querySelector('details')!;
		await expect.poll(() => details.open).toBe(true);

		await userEvent.click(
			page.getByRole('button', { name: m.common_combobox_open_list_aria() }).first()
		);
		await userEvent.click(page.getByRole('option', { name: 'Groceries' }));

		await expect
			.poll(() => page.getByRole('combobox', { name: m.rules_field_account() }).query())
			.not.toBeNull();
		expect(details.open).toBe(true);
	});
});

describe('/rules: a refusal is said inside the open dialog (#1457)', () => {
	it('shows the error in the dialog, not only behind its backdrop', async () => {
		// SEPARATES « the refusal renders in the form » FROM « only the page banner under the
		// backdrop carries it », which the member cannot read while the dialog stays open.
		await render(Page, { data: data([]), form: { error: 'Refused for a reason' } as never });
		await userEvent.click(page.getByRole('button', { name: m.rules_new() }).first());
		await expect
			.element(page.getByRole('dialog').getByText('Refused for a reason'))
			.toBeInTheDocument();
	});
});

describe('/rules: the dialog footer hides what scrolls under it (#1457)', () => {
	for (const width of [390, 1280]) {
		it(`meets the dialog's bottom edge at ${width}`, async () => {
			// SEPARATES « the footer covers the dialog's bottom padding » FROM « it sticks at the
			// padding edge », where the fields scrolling past show through below the buttons.
			await page.viewport(width, 600);
			await render(Page, { data: data([]), form: null });
			await userEvent.click(page.getByRole('button', { name: m.rules_new() }).first());
			await userEvent.click(page.getByText(m.rules_more_conditions()));
			const dialog = page.getByRole('dialog').element();
			await expect.poll(() => dialog.scrollHeight > dialog.clientHeight).toBe(true);
			const footer = page.getByRole('button', { name: m.common_cancel() }).element().parentElement!;
			// clientTop: the 1px border at lg, which the footer sits inside.
			const gap =
				dialog.getBoundingClientRect().bottom -
				dialog.clientTop -
				footer.getBoundingClientRect().bottom;
			// `abs`: a gap a hair below zero rounds to -0, which `toBe(0)` refuses.
			expect(Math.round(Math.abs(gap))).toBe(0);
		});
	}
});

// #1619: after an edit, the rows the rule already filed are one tap away, and only when there are some.
describe('/rules — apply an edited rule to past rows (#1619)', () => {
	const edited = (pastCount: number) =>
		({
			success: m.rules_success_updated(),
			editedRule: { id: 'rule-1', pastCount, addedTagIds: ['tag-9'] }
		}) as never;

	it('offers to apply the rule to the counted rows, posting the rule and the tags the edit added', async () => {
		await render(Page, { data: data([rule('rule-1', 'Mine', null)]), form: edited(12) });

		const button = page.getByRole('button', { name: m.rules_apply_past_many({ count: 12 }) });
		await expect.element(button).toBeVisible();
		const form = (button.element() as HTMLButtonElement).form!;
		expect(form.getAttribute('action')).toBe('?&/applyRuleToPast');
		expect([...new FormData(form).entries()]).toEqual([
			['ruleId', 'rule-1'],
			['tagId', 'tag-9']
		]);
	});

	it('offers nothing when no past row would change', async () => {
		await render(Page, { data: data([rule('rule-1', 'Mine', null)]), form: edited(0) });

		await expect.element(page.getByText(m.rules_success_updated())).toBeVisible();
		expect(page.getByTestId('rule-apply-past').elements()).toHaveLength(0);
	});
});

// #1615: a stored direction outside the closed list matches nothing, so the row says so.
describe('/rules: a rule whose stored direction is unknown (#1615)', () => {
	const broken = () =>
		({ ...rule('r3', 'Cinema', null), direction: 'sideways', unknownDirection: true }) as Rule;

	it.each([390, 1280])('reads as paused, with the reason, at %i', async (width) => {
		await page.viewport(width, 900);
		await render(Page, { data: data([broken()]), form: null });

		await expect.poll(() => seen(m.rules_status_paused())).toBe(1);
		const why = `${m.rules_unknown_direction_reason()} ${m.rules_unknown_direction_hint()}`;
		await expect.element(page.getByRole('button', { name: why })).toBeVisible();
	});

	// Posting « any » here would save the rule wider than it was; the server refuses the stored
	// word, so the member has to choose.
	it('opens the edit form without widening the stored direction', async () => {
		await page.viewport(1280, 900);
		await render(Page, { data: data([broken()]), form: null });
		await userEvent.click(page.getByRole('button', { name: 'Modifier Cinema' }));
		await expect.element(page.getByRole('dialog')).toBeVisible();

		const field = document.querySelector<HTMLInputElement>('[name="direction"]')!;
		expect(new FormData(field.form!).get('direction')).toBe('sideways');
	});
});

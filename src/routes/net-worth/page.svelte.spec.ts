import { page } from 'vitest/browser';
import * as m from '$lib/paraglide/messages';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';
import { expectHeaderActionsAt390 } from '$lib/headerActions.testing';

// Verifies the AlertBanner gating on /net-worth (src/routes/net-worth/+page.svelte). This page
// ALREADY had a page-level form.error banner before this change — the highest-risk case, since
// a regression here means an existing, previously-correct banner starts double-rendering
// alongside the newly-converted modal banners. Same generic `form.error` key is reused by the
// page-level banner and by each modal's own contextual banner; gating
// (`!showCreateModal && !editingAccount && !deletingAccount`) must keep exactly one
// role="alert" visible at a time.

function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		accounts: [],
		totalsAccounts: [],
		series: [],
		totalsCurrency: 'EUR',
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		manualAccountNetWorthAccountId: null,
		savingsGoals: [],
		linkableAccounts: [],
		...overrides
	} as PageData;
}

describe('/net-worth AlertBanner gating', () => {
	it('shows the page-level error banner when no modal is open', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { error: 'Boom' } as unknown as ActionData
		});

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
		await expect.element(screen.getByText('Boom')).toBeInTheDocument();
	});

	it('renders exactly one role="alert" while the create modal is open with a form error', async () => {
		const screen = await render(Page, {
			data: baseData({ accounts: [] }),
			form: { error: 'Name is required' } as unknown as ActionData
		});

		// Open the create modal via the empty-state CTA (data.accounts is empty).
		await screen.getByText('Ajouter mon premier compte').click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('renders exactly one role="alert" while the edit modal is open with a form error', async () => {
		await render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings',
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: false,
						synced: false,
						hasPositions: false,
						gain: null,
						debt: null,
						plan: null,
						owedCents: null,
						lowCents: null,
						statementAccounts: [],
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: { error: 'Update failed' } as unknown as ActionData
		});

		const { page } = await import('vitest/browser');
		await page.getByRole('button', { name: 'Actions pour Livret A' }).click();
		await page.getByRole('menuitem', { name: 'Modifier' }).click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('renders exactly one role="alert" while the delete ConfirmDialog is open with a form error', async () => {
		await render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings',
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: false,
						synced: false,
						hasPositions: false,
						gain: null,
						debt: null,
						plan: null,
						owedCents: null,
						lowCents: null,
						statementAccounts: [],
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: { error: 'Delete failed' } as unknown as ActionData
		});

		const { page } = await import('vitest/browser');
		await page.getByRole('button', { name: 'Actions pour Livret A' }).click();
		await page.getByRole('menuitem', { name: 'Supprimer' }).click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('shows the success banner with the server-provided text after a successful action', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { success: 'Compte créé' } as unknown as ActionData
		});

		const statuses = document.querySelectorAll('[role="status"]');
		expect(statuses.length).toBe(1);
		await expect.element(screen.getByText('Compte créé')).toBeInTheDocument();
	});

	it('renders no alert/status banner when form is null', async () => {
		await render(Page, { data: baseData(), form: null });

		expect(document.querySelectorAll('[role="alert"]').length).toBe(0);
		expect(document.querySelectorAll('[role="status"]').length).toBe(0);
	});
});

describe('#1451: the create form picks the account currency', () => {
	it('offers a currency picker preset to the base, posted as currency', async () => {
		const screen = await render(Page, {
			data: baseData({ totalsCurrency: { currency: 'JPY', exponent: 0 } } as never),
			form: null as unknown as ActionData
		});
		await screen.getByText('Ajouter mon premier compte').click();

		await expect
			.element(screen.getByRole('combobox', { name: 'Devise' }))
			.toHaveValue(expect.stringMatching(/^JPY/));
		const posted = document.querySelector<HTMLInputElement>(
			'form[action="?/create"] input[name="currency"]'
		);
		expect(posted?.value).toBe('JPY');
	});
});

describe('/net-worth account card at 390 (#1295)', () => {
	const account = {
		id: 'a1',
		name: 'Livret A',
		type: 'savings' as const,
		balanceCents: 500000,
		...DEFAULT_DENOMINATION,
		balanceEuros: '5000,00',
		connected: false,
		synced: false,
		hasPositions: false,
		gain: null,
		debt: null,
		plan: null,
		owedCents: null,
		lowCents: null,
		statementAccounts: [],
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-01T00:00:00.000Z'
	};

	// One « ⋮ » at the card's top right holds edit and delete (owner, #1295), as on Revolut and
	// on this app's upcoming-bills rows: the card itself carries only the name, type and balance.
	it('holds edit and delete in one menu at the top right, beside the name', async () => {
		const { page } = await import('vitest/browser');
		await page.viewport(390, 844);
		await render(Page, { data: baseData({ accounts: [account] }), form: null });

		const visible = (label: string) =>
			[...document.querySelectorAll(`button[aria-label="${label}"]`)].filter((b) =>
				b.checkVisibility()
			);
		// Labels from the catalogue in `fr` (pinned).
		expect(visible('Modifier Livret A')).toHaveLength(0);
		expect(visible('Supprimer Livret A')).toHaveLength(0);
		const menu = visible('Actions pour Livret A');
		expect(menu).toHaveLength(1);
		const name = [...document.querySelectorAll('div')].find(
			(d) => d.textContent?.trim() === 'Livret A' && d.checkVisibility()
		)!;
		expect(
			Math.abs(menu[0].getBoundingClientRect().top - name.getBoundingClientRect().top)
		).toBeLessThan(24);

		await page.getByRole('button', { name: 'Actions pour Livret A' }).click();
		const items = page.getByRole('menuitem').elements();
		expect(items.map((item) => item.textContent?.trim())).toEqual(['Modifier', 'Supprimer']);
	});
});

describe('/net-worth card of an investment account (#1460)', () => {
	const show = (gain: PageData['accounts'][number]['gain']) =>
		render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'PEA',
						type: 'investment',
						balanceCents: 1_080_000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '10800,00',
						connected: false,
						synced: false,
						hasPositions: true,
						gain,
						debt: null,
						plan: null,
						owedCents: null,
						lowCents: null,
						statementAccounts: [],
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: null
		});
	const text = () => document.body.textContent!.replace(/\s+/g, ' ');

	it('says its gain, by name to a screen reader', async () => {
		await show({ cents: 105_850, paidCents: 955_760, counted: 3, of: 3 });
		expect(text()).toMatch(/Plus-value\s?: \+1 058,50 € \(\+11,1 %\)/);
		expect(text()).not.toContain('Sur 3');
	});

	it('says on how many positions, when it is not all of them', async () => {
		await show({ cents: -7_360, paidCents: 164_160, counted: 1, of: 3 });
		expect(text()).toMatch(/-73,60 € \(-4,5 %\).*Sur 1 des 3 positions/);
	});

	it('says nothing without a price paid', async () => {
		await show(null);
		expect(text()).not.toContain('Plus-value');
	});
});

// Noah on #1295: « + Nouveau compte » took two lines beside the title at 390. Since 2026-12-05 the
// header stacks below lg and the worded button takes its own row, as on every screen.
describe('/net-worth new-account action', () => {
	const account = {
		id: 'a1',
		name: 'Livret A',
		type: 'savings' as const,
		balanceCents: 500000,
		...DEFAULT_DENOMINATION,
		balanceEuros: '5000,00',
		connected: false,
		synced: false,
		hasPositions: false,
		gain: null,
		debt: null,
		plan: null,
		owedCents: null,
		lowCents: null,
		statementAccounts: [],
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-01T00:00:00.000Z'
	};
	const visibleCreate = () =>
		[...document.querySelectorAll('button')].filter(
			(b) =>
				b.checkVisibility() &&
				(b.getAttribute('aria-label') ?? b.textContent?.trim()) === 'Nouveau compte'
		);

	it.each([
		[390, 'Nouveau compte'],
		[1280, 'Nouveau compte']
	])('at %i px shows one create button whose visible text is « %s »', async (width, text) => {
		const { page } = await import('vitest/browser');
		await page.viewport(width, 844);
		await render(Page, { data: baseData({ accounts: [account] }), form: null });
		const buttons = visibleCreate();
		expect(buttons).toHaveLength(1);
		expect(buttons[0].textContent?.trim()).toBe(text);
	});
});

// Owner on #1295: the curve sits on the page, Trade Republic and Revolut style, with no card
// around it, so it takes the screen's width. The accounts and goals below stay cards.
describe('/net-worth hero', () => {
	const account = {
		id: 'a1',
		name: 'Livret A',
		type: 'savings' as const,
		balanceCents: 500000,
		...DEFAULT_DENOMINATION,
		balanceEuros: '5000,00',
		connected: false,
		synced: false,
		hasPositions: false,
		gain: null,
		debt: null,
		plan: null,
		owedCents: null,
		lowCents: null,
		statementAccounts: [],
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-01T00:00:00.000Z'
	};
	it.each([390, 1280])(
		'draws the total and the curve on the page at %i px, in no card',
		async (w) => {
			const { page } = await import('vitest/browser');
			await page.viewport(w, 844);
			await render(Page, {
				data: baseData({
					accounts: [account],
					series: [
						{ capturedAt: '2026-10-01T12:00:00.000Z', totalCents: 400000 },
						{ capturedAt: '2026-11-01T12:00:00.000Z', totalCents: 500000 }
					]
				}),
				form: null
			});
			const svg = document.querySelector('main svg[preserveAspectRatio="none"]')!;
			expect(svg).not.toBeNull();
			let el: Element | null = svg.parentElement;
			while (el && el.tagName !== 'MAIN') {
				expect(el.className.toString()).not.toMatch(/\bborder\b/);
				el = el.parentElement;
			}
		}
	);

	// Trade Republic: a finger on the curve changes the big figure, and lifting it restores the
	// total. Separates a headline fed by the chart from one that only shows the accounts' total.
	it('shows the touched point in the headline, then the total again', async () => {
		await render(Page, {
			data: baseData({
				accounts: [account],
				series: [
					{ capturedAt: '2026-10-01T12:00:00.000Z', totalCents: 400000 },
					{ capturedAt: '2026-11-01T12:00:00.000Z', totalCents: 500000 }
				]
			}),
			form: null
		});
		const headline = () =>
			document
				.querySelector('[data-net-worth-headline]')
				?.textContent?.replace(/[\s\u202f\u00a0]+/g, ' ')
				.trim();
		const total = headline();
		expect(total).not.toBe('4 000,00 €');
		const svg = document.querySelector<SVGSVGElement>('main svg[preserveAspectRatio="none"]')!;
		const box = svg.getBoundingClientRect();
		svg.dispatchEvent(
			new PointerEvent('pointermove', {
				bubbles: true,
				pointerType: 'touch',
				clientX: box.left + 1,
				clientY: box.top + box.height / 2
			})
		);
		await expect.poll(headline).toBe('4 000,00 €');
		document.body.click();
		await expect.poll(headline).toBe(total);
	});
});

/**
 * #1481: a member whose only accounts are outside the base read a zero total right after creating
 * one. The left-out line says so in place of that total, once.
 */
describe('/net-worth total — every account left out (#1481)', () => {
	const usdAccount = {
		id: 'a1',
		name: 'Checking',
		type: 'checking' as const,
		balanceCents: 120000,
		currency: 'USD',
		exponent: 2,
		balanceEuros: '1200,00',
		connected: false,
		synced: false,
		hasPositions: false,
		gain: null,
		debt: null,
		plan: null,
		owedCents: null,
		lowCents: null,
		statementAccounts: [],
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-01T00:00:00.000Z'
	};
	const headline = () => document.querySelector('[data-net-worth-headline]');
	const notices = () => document.querySelectorAll('[data-testid="left-out-notice"]');

	// Separates « no account counted » (notice leads, no total) from a counted total.
	it('says so in place of the total', async () => {
		await render(Page, {
			data: baseData({
				totalsCurrency: { currency: 'EUR', exponent: 2 },
				accounts: [usdAccount],
				totalsAccounts: [],
				leftOut: { count: 1, currencies: ['USD'] }
			} as never),
			form: null
		});

		expect(headline()).toBeNull();
		expect(notices()).toHaveLength(1);
		expect(notices()[0].textContent?.trim()).toBe('1 élément en USD, hors de vos totaux en EUR.');
	});

	// Separates « one account counted » (total and footnote stay) from the lead.
	it('keeps the total and the footnote when an account is counted', async () => {
		const eurAccount = { ...usdAccount, id: 'a2', name: 'Livret', ...DEFAULT_DENOMINATION };
		await render(Page, {
			data: baseData({
				totalsCurrency: { currency: 'EUR', exponent: 2 },
				accounts: [usdAccount, eurAccount],
				totalsAccounts: [eurAccount],
				leftOut: { count: 1, currencies: ['USD'] }
			} as never),
			form: null
		});

		expect(headline()).not.toBeNull();
		expect(notices()).toHaveLength(1);
		expect(notices()[0].textContent?.trim()).toBe(
			"1 élément en USD n'est pas compté dans ces totaux."
		);
	});
});

// Owner 2026-12-05 (#1295): one rule for every header's actions at 390, read by the shared helper.
describe('header actions at 390 (#1295)', () => {
	it('draws every action as a 44 px button, full row or half, the primary first', async () => {
		await page.viewport(390, 844);
		await render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings' as const,
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: false,
						synced: false,
						hasPositions: false,
						gain: null,
						debt: null,
						plan: null,
						owedCents: null,
						lowCents: null,
						statementAccounts: [],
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

describe('/net-worth statement check (#1672)', () => {
	const card = (statementAccounts: { id: string; displayName: string }[]) =>
		render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings',
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: true,
						synced: false,
						hasPositions: false,
						gain: null,
						debt: null,
						plan: null,
						owedCents: null,
						lowCents: null,
						statementAccounts,
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: null
		});
	const links = () =>
		[...document.querySelectorAll<HTMLAnchorElement>('a[href^="/settings/accounts/"]')].map(
			(link) => [link.getAttribute('href'), link.ariaLabel, link.textContent?.trim()]
		);

	const headings = () =>
		[...document.querySelectorAll('p')].filter(
			(p) => p.textContent?.trim() === 'Vérifier un relevé'
		).length;

	it('shows no link with no imported account behind it', async () => {
		await card([]);
		expect(links()).toEqual([]);
	});

	it('opens the check of the one imported account behind it', async () => {
		await card([{ id: 'acc-1', displayName: 'Bank A' }]);
		expect(links()).toEqual([
			['/settings/accounts/acc-1', 'Vérifier un relevé pour Bank A', 'Vérifier un relevé']
		]);
		expect(headings()).toBe(0);
	});

	// Two links with the same words would be a guess: the action is said once, each link its account.
	it('names each imported account when there are several', async () => {
		await card([
			{ id: 'acc-1', displayName: 'Bank A' },
			{ id: 'acc-2', displayName: 'Bank B' }
		]);
		expect(links()).toEqual([
			['/settings/accounts/acc-1', 'Vérifier un relevé pour Bank A', 'Bank A'],
			['/settings/accounts/acc-2', 'Vérifier un relevé pour Bank B', 'Bank B']
		]);
		expect(headings()).toBe(1);
		// Short names fit side by side, where the negative margin would pull them together.
		const [first, second] = [...document.querySelectorAll('a[href^="/settings/accounts/"]')].map(
			(link) => link.getBoundingClientRect()
		);
		expect(second.top).toBeGreaterThanOrEqual(first.bottom);
		expect(second.left).toBe(first.left);
		// The touch floor of DESIGN.md.
		expect(first.height).toBeGreaterThanOrEqual(44);
	});
});

describe('/net-worth card of a card or an overdraft (#191)', () => {
	const plan = { paymentCents: 11_800, ratePpm: 180_000 };
	const start = { owedCents: 120_000, day: '2026-01-10' };
	const account = {
		id: 'c1',
		name: 'Carte Visa',
		type: 'debt' as const,
		balanceCents: 110_000,
		...DEFAULT_DENOMINATION,
		balanceEuros: '1100,00',
		connected: false,
		synced: false,
		hasPositions: false,
		gain: null,
		debt: { balanceCents: 110_000, since: '2026-02-28', terms: null },
		plan: { plan, start, latest: { owedCents: 110_000, day: '2026-02-28' } },
		owedCents: 110_000,
		lowCents: null,
		statementAccounts: [],
		createdAt: '2026-01-10T00:00:00.000Z',
		updatedAt: '2026-01-10T00:00:00.000Z'
	};
	const show = (over: Record<string, unknown> = {}) =>
		render(Page, {
			data: baseData({ accounts: [{ ...account, ...over }], today: '2026-03-01' } as never),
			form: null
		});
	const link = () => page.getByRole('link', { name: m.plan_open() });

	it('says when it ends and opens the plan, with nothing more while it is kept', async () => {
		await show();
		await expect.element(link()).toHaveAttribute('href', '/net-worth/c1');
		await expect.element(page.getByText('Fin en janvier 2027')).toBeInTheDocument();
		expect(document.body.textContent).not.toContain(m.plan_on_track());
	});

	it('says a plan is late', async () => {
		await show({ plan: { plan, start, latest: { owedCents: 132_000, day: '2026-02-28' } } });
		await expect.element(page.getByText(/mois de retard/)).toBeInTheDocument();
	});

	it('gives no end on a balance too old, and asks for a new one', async () => {
		await show({ plan: { plan, start, latest: start } });
		await expect.element(page.getByText(m.plan_stale())).toBeInTheDocument();
		expect(document.body.textContent).not.toContain('Fin en');
	});

	it.each([
		[-5_000, 1],
		[5_000, 0]
	])('offers to follow a checking account at %i cents: %i', async (balanceCents, count) => {
		await show({ type: 'checking', balanceCents, debt: null, plan: null });
		expect(page.getByRole('button', { name: m.loan_track() }).elements()).toHaveLength(count);
	});
});

describe('/net-worth, the payment a new loan is offered', () => {
	afterEach(() => vi.unstubAllGlobals());

	/** Opens a new debt with its repayment section, the answer of the server given. */
	async function openDebt(answer: () => Promise<Response>) {
		const asked = vi.fn((_url: string) => answer());
		vi.stubGlobal('fetch', asked);
		await render(Page, { data: baseData({ today: '2026-04-10' }), form: null });
		await page.getByText('Ajouter mon premier compte').click();
		expect(asked).not.toHaveBeenCalled();
		await page.getByRole('combobox', { name: 'Type' }).click();
		await page.getByRole('option', { name: 'Dette' }).click();
		await page.getByRole('button', { name: new RegExp(m.loan_section()) }).click();
		await expect.poll(() => asked.mock.calls).toEqual([['/net-worth/loan-payment']]);
	}
	const use = () => page.getByRole('button', { name: m.loan_detected_use() });

	it('is asked for once the account is a debt', async () => {
		await openDebt(async () => Response.json({ label: 'PRET IMMO', amountCents: 72_000 }));
		await expect.element(use()).toBeVisible();
	});

	it.each([
		['refuses', async () => new Response('{"message":"no"}', { status: 500 })],
		['is out of reach', () => Promise.reject(new TypeError('offline'))]
	])('is left out when the server %s', async (_case, answer) => {
		await openDebt(answer);
		await expect.element(page.getByLabelText(m.loan_payment_label())).toBeVisible();
		expect(use().elements()).toHaveLength(0);
	});
});

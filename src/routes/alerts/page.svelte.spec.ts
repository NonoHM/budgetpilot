import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Alert } from '$lib/domain/alerts';
import Page from './+page.svelte';

const EUR = { currency: 'EUR', exponent: 2 };
const thisYear = new Date().getUTCFullYear();

const ALERTS: Alert[] = [
	{ kind: 'consent', key: 'c1', state: 'soon', bank: 'Ma Banque', expiresOn: `${thisYear}-03-09` },
	{ kind: 'consent', key: 'c2', state: 'ended', bank: null, expiresOn: null },
	{ kind: 'balance', key: 'b', account: 'Courant', balanceCents: -1250, ...EUR },
	{
		kind: 'budget',
		key: 'near',
		status: 'near_limit',
		category: 'Courses',
		spentCents: 8000,
		limitCents: 10000,
		...EUR
	},
	{
		kind: 'budget',
		key: 'over',
		status: 'over_budget',
		category: 'Sorties',
		spentCents: 12000,
		limitCents: 10000,
		...EUR
	},
	{
		kind: 'charge',
		key: 'l',
		transactionId: 'tx 1',
		label: 'GARAGE',
		date: `${thisYear}-03-04`,
		amountCents: 90000,
		currency: 'USD',
		exponent: 2
	},
	{ kind: 'digest', key: 'd', from: `${thisYear}-03-02`, to: `${thisYear}-03-08` }
];

function show(alerts: Alert[], unread: string[] = [], allOff = false) {
	const data = {
		alerts: alerts.map((alert) => ({ alert, unread: unread.includes(alert.key) })),
		digest: {
			expenseCents: 4000,
			incomeCents: 0,
			leftOut: { count: 2, currencies: ['GBP'] },
			...EUR
		},
		allOff
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any;
	return render(Page, { data, form: null, params: {} });
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('/alerts', () => {
	let submitted: string[][];
	beforeEach(() => {
		submitted = [];
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (
			this: HTMLFormElement
		) {
			submitted.push(new FormData(this).getAll('key') as string[]);
		});
	});

	it('says each alert in one title and one line, and leads to where it is dealt with', async () => {
		const { container } = await show(ALERTS);
		const rows = [...container.querySelectorAll('li > a')].map((a) => [
			text(a),
			a.getAttribute('href')
		]);
		expect(rows).toEqual([
			["Ma Banque : accès jusqu'au 9 mars À renouveler", '/imports/bank-connections'],
			['Banque : accès terminé À renouveler', '/imports/bank-connections'],
			['Solde bas : Courant -12,50 €', '/net-worth'],
			['Budget bientôt épuisé : Courses 80,00 € / 100,00 €', '/budgets'],
			['Budget dépassé : Sorties 120,00 € / 100,00 €', '/budgets'],
			['Grosse dépense : GARAGE 900,00 $US · 4 mars', '/transactions?ids=tx%201'],
			[
				'Semaine du 2–8 mars Dépenses 40,00 € · Revenus 0,00 €',
				`/transactions?from=${thisYear}-03-02&to=${thisYear}-03-08`
			]
		]);
		// The rows the week left out are said once, under the week.
		await expect.element(page.getByTestId('left-out-notice')).toBeVisible();
	});

	it('marks as seen exactly what was new, and keeps its mark for the visit', async () => {
		const { container, rerender } = await show(ALERTS, ['c2', 'near']);
		const marked = () =>
			[...container.querySelectorAll('li')].flatMap((li, i) =>
				li.textContent!.includes('Nouveau') ? [ALERTS[i].key] : []
			);
		expect([submitted, marked()]).toEqual([[['c2', 'near']], ['c2', 'near']]);
		await rerender({
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			data: { alerts: ALERTS.map((alert) => ({ alert, unread: false })), digest: null } as any
		});
		expect([submitted.length, marked()]).toEqual([1, ['c2', 'near']]);
	});

	it('marks an alert that arrives while the page is open', async () => {
		const { container, rerender } = await show(ALERTS.slice(0, 1));
		await rerender({
			data: {
				alerts: ALERTS.slice(0, 2).map((alert, i) => ({ alert, unread: i === 1 })),
				digest: null
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
			} as any
		});
		await vi.waitFor(() => expect(submitted).toEqual([['c2']]));
		expect(container.querySelectorAll('li')[1].textContent).toContain('Nouveau');
	});

	it('says that every alert is off rather than promising some', async () => {
		await show([], [], true);
		await expect.element(page.getByRole('heading', { name: 'Alertes désactivées' })).toBeVisible();
		await expect.element(page.getByText("s'affichent ici")).not.toBeInTheDocument();
	});

	it('posts nothing when nothing is new', async () => {
		await show(ALERTS);
		expect(submitted).toEqual([]);
	});

	it('says so when there is nothing, with the way to the settings', async () => {
		await show([]);
		await expect.element(page.getByRole('heading', { name: 'Rien à signaler' })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Choisir les alertes' }))
			.toHaveAttribute('href', '/settings/alerts');
	});
});

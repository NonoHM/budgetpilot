import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import ColumnDesignationScreen from './ColumnDesignationScreen.svelte';
import type { RoleAssignment } from '$lib/domain/columnDesignation';

/**
 * #600, SECOND CONTRADICTION PASS F3: the designation screen after the `/import/columns` currency
 * refusal.
 *
 * The refusal keeps the designation and reads « Choisissez un compte en EUR ». The screen mounted
 * the account panel WITHOUT the declared currency, so a user whose accounts are all in USD saw that
 * sentence over options with no currency on any line: the lead is drawn when the destinations hold
 * more than one currency OR a declared currency is passed (`AccountPicker`'s rule, same as
 * `/import`), and here neither was true. Separates « the screen passes the currency the refusal
 * named » from « it reopens the panel as if nothing had been refused ».
 */

const HEADERS = ['Date operation', 'Libelle', 'Montant', 'Devise'];

const FILE = {
	name: 'releve.csv',
	headers: HEADERS,
	samples: HEADERS.map((_, index) => [`v${index}a`, `v${index}b`]),
	rowCount: 2,
	detectedHeaderRow: true
};

const COMPLETE: RoleAssignment = { date: 0, label: 1, amount: 2, category: null, currency: null };

const ALL_USD = [
	{
		id: 'usd-1',
		name: 'Checking USD',
		discriminant: '4417',
		transactionCount: 18,
		currency: 'USD'
	},
	{ id: 'usd-2', name: 'Savings USD', discriminant: '9032', transactionCount: 3, currency: 'USD' }
];

beforeEach(async () => {
	await page.viewport(1280, 800);
});

describe('the designation screen after the currency refusal', () => {
	it('says each account’s currency when the refusal named one', async () => {
		expect.assertions(1);
		await render(ColumnDesignationScreen, {
			file: FILE,
			initialAssignment: COMPLETE,
			accounts: ALL_USD,
			initialAccountId: 'usd-1',
			announceDelayMs: 0,
			declaredCurrency: 'EUR'
		});
		await page.getByRole('button', { name: new RegExp(m.import_account_row_label()) }).click();
		await expect
			.element(
				page.getByRole('option', {
					name: `Savings USD, USD, ${m.import_account_option_detail_many({ fragment: '9032', count: 3 })}`
				})
			)
			.toBeInTheDocument();
	});
});

describe('#1380: the refused account, on a screen already mounted', () => {
	it('withdraws the chosen account when the refusal arrives for its currency', async () => {
		// SEPARATES « the refusal clears the account it refused » FROM « the screen keeps the account
		// it read once at mount, and every press posts it again ». Mounted WITHOUT the refusal, then
		// handed it, as `applyAction` does on the route (the screen is never remounted).
		const rendered = await render(ColumnDesignationScreen, {
			file: FILE,
			initialAssignment: COMPLETE,
			accounts: ALL_USD,
			initialAccountId: 'usd-1',
			announceDelayMs: 0,
			declaredCurrency: null
		});
		const row = () => page.getByRole('button', { name: new RegExp(m.import_account_row_label()) });
		// Calibration: the prefill is on the row before the refusal.
		await expect.element(row()).toHaveAccessibleName(new RegExp('Checking USD'));

		await rendered.rerender({ declaredCurrency: 'EUR' });

		await expect.element(row()).not.toHaveAccessibleName(new RegExp('Checking USD'));
	});

	it('keeps an account in the declared currency', async () => {
		// SEPARATES « only the refused currency is withdrawn » FROM « any refusal clears the row ».
		const rendered = await render(ColumnDesignationScreen, {
			file: FILE,
			initialAssignment: COMPLETE,
			accounts: [
				...ALL_USD,
				{
					id: 'eur-1',
					name: 'Courant EUR',
					discriminant: null,
					transactionCount: 4,
					currency: 'EUR'
				}
			],
			initialAccountId: 'eur-1',
			announceDelayMs: 0,
			declaredCurrency: null
		});
		await rendered.rerender({ declaredCurrency: 'EUR' });
		await expect
			.element(page.getByRole('button', { name: new RegExp(m.import_account_row_label()) }))
			.toHaveAccessibleName(new RegExp('Courant EUR'));
	});
});

/**
 * Critique 2026-12-04 (#1508, #1511): a headerless file whose currency column holds one code
 * already says which account it needs. Before, the account step listed the EUR account as a peer,
 * the press was refused, and « New account » was the lightest control. The step now leads with
 * creating an account in that currency, named after it, and mutes the others before any press.
 */
describe('a headerless file whose currency column holds one code', () => {
	const HEADERLESS = {
		name: 'usd.csv',
		headers: ['Column 1', 'Column 2', 'Column 3', 'Column 4'],
		samples: [['07/11/2026'], ['DINER'], ['-30,11'], ['USD', 'usd ']],
		rowCount: 3,
		detectedHeaderRow: false
	};
	const EUR_ONLY = [
		{ id: 'eur-1', name: 'Courant', discriminant: null, transactionCount: 4, currency: 'EUR' }
	];
	const openStep = async (accounts: typeof EUR_ONLY, file = HEADERLESS) => {
		await render(ColumnDesignationScreen, {
			file,
			initialAssignment: { date: 0, label: 1, amount: 2, category: null, currency: 3 },
			accounts,
			initialAccountId: null,
			announceDelayMs: 0,
			declaredCurrency: null,
			onCreateAccount: async () => ({ ok: false, error: 'x' })
		});
		await page.getByRole('button', { name: new RegExp(m.import_account_row_label()) }).click();
	};

	it('offers to create an account in that currency as the primary action', async () => {
		expect.assertions(1);
		await openStep(EUR_ONLY);
		await expect
			.element(page.getByRole('button', { name: m.import_account_create_in({ currency: 'USD' }) }))
			.toBeVisible();
	});

	/** #1573: the same lead for a file with a header row, whose currency column is now designated. */
	it('leads with that currency on a file with a header row too', async () => {
		expect.assertions(1);
		await openStep(EUR_ONLY, {
			...HEADERLESS,
			headers: ['Jour', 'Libelle', 'Somme', 'Ccy'],
			detectedHeaderRow: true
		});
		await expect
			.element(page.getByRole('button', { name: m.import_account_create_in({ currency: 'USD' }) }))
			.toBeVisible();
	});

	/** #1573: a column the import reads by name declares without the role, and leads the same way. */
	it('leads with that currency for a column headed « currency »', async () => {
		expect.assertions(1);
		await render(ColumnDesignationScreen, {
			file: {
				...HEADERLESS,
				headers: ['Jour', 'Libelle', 'Somme', 'Currency'],
				detectedHeaderRow: true
			},
			initialAssignment: { date: 0, label: 1, amount: 2, category: null, currency: null },
			accounts: EUR_ONLY,
			initialAccountId: null,
			announceDelayMs: 0,
			declaredCurrency: null,
			onCreateAccount: async () => ({ ok: false, error: 'x' })
		});
		await page.getByRole('button', { name: new RegExp(m.import_account_row_label()) }).click();
		await expect
			.element(page.getByRole('button', { name: m.import_account_create_in({ currency: 'USD' }) }))
			.toBeVisible();
	});

	it('prefills the new account name with the currency', async () => {
		expect.assertions(1);
		await openStep(EUR_ONLY);
		await page
			.getByRole('button', { name: m.import_account_create_in({ currency: 'USD' }) })
			.click();
		await expect
			.element(page.getByRole('textbox', { name: m.import_account_create_field() }))
			.toHaveValue(m.import_account_default_name({ currency: 'USD' }));
	});

	it('keeps the plain « New account » when an account in that currency exists', async () => {
		expect.assertions(2);
		await openStep([
			...EUR_ONLY,
			{ id: 'usd-1', name: 'US', discriminant: null, transactionCount: 0, currency: 'USD' }
		]);
		await expect.element(page.getByRole('button', { name: m.import_account_new() })).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: m.import_account_create_in({ currency: 'USD' }) }))
			.not.toBeInTheDocument();
	});

	// Contradiction pass F4: the hint reads a cell the way the server does, or not at all. A mixed
	// column (`€` is EUR) and a column of three-letter words that are no currency both lead nowhere.
	it.each([
		['a mixed column', ['€', 'USD']],
		['three-letter words', ['VIR', 'VIR']]
	])('leads with no currency for %s', async (_, cells) => {
		expect.assertions(2);
		await openStep(EUR_ONLY, {
			...HEADERLESS,
			samples: [...HEADERLESS.samples.slice(0, 3), cells]
		});
		await expect.element(page.getByRole('button', { name: m.import_account_new() })).toBeVisible();
		expect(document.body.textContent).not.toMatch(/(USD|VIR)/);
	});
});

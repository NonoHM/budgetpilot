import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../../layout.css';
import * as m from '$lib/paraglide/messages';
import { refusalLabel } from '$lib/i18n/refusalLabel';
import { setPendingDesignation } from '$lib/import/pendingDesignation.svelte';
import { clearPendingCollision } from '$lib/import/pendingCollision.svelte';
import type { DesignationFile, RoleAssignment } from '$lib/domain/columnDesignation';

const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

import Page from './+page.svelte';

/**
 * #600, SECOND CONTRADICTION PASS F3, on the route's side: after the `/import/columns` currency
 * refusal, the page hands the screen the currency the refusal named, so the account panel of a
 * user whose accounts are all in USD says so on every line under « Choisissez un compte en EUR ».
 * Separates « the page passes the refusal's declared currency to the screen » from « it drops it
 * between the action's reply and the screen ». `ColumnDesignationScreen.currency.svelte.spec.ts`
 * covers the screen's own half.
 */
const VIEW: DesignationFile = {
	name: 'releve.csv',
	headers: ['Jour', 'Intitule', 'Somme', 'Devise'],
	samples: [['2026-06-24'], ['MERCERIE'], ['-24,90'], ['EUR']],
	previewRows: [['2026-06-24', 'MERCERIE', '-24,90', 'EUR']],
	coverage: [1, 1, 1, 1],
	firstRow: ['2026-06-24', 'MERCERIE', '-24,90', 'EUR'],
	rowCount: 1,
	detectedHeaderRow: true
} as DesignationFile;

const COMPLETE = { date: 0, label: 1, amount: 2, category: null } as unknown as RoleAssignment;

beforeEach(() => {
	clearPendingCollision();
	vi.clearAllMocks();
});

describe('the columns page after the currency refusal', () => {
	it('passes the declared currency to the account panel', async () => {
		expect.assertions(1);
		await page.viewport(1280, 800);
		setPendingDesignation({
			file: new File(['Jour,Intitule,Somme,Devise\n'], 'releve.csv'),
			view: VIEW,
			initialAssignment: COMPLETE,
			dateOrder: null,
			currencyDeclined: false,
			account: {
				options: [
					{
						id: 'usd-1',
						name: 'Checking USD',
						discriminant: '4417',
						transactionCount: 18,
						currency: 'USD'
					},
					{
						id: 'usd-2',
						name: 'Savings USD',
						discriminant: '9032',
						transactionCount: 3,
						currency: 'USD'
					}
				],
				resolution: { rank: 3 as const, kind: 'orphan' as const },
				memory: null,
				prefillName: '',
				chosenId: 'usd-1'
			},
			correction: null
		} as never);
		await render(Page, {
			form: {
				error: refusalLabel({
					code: 'declared-currency-mismatch',
					declared: 'EUR',
					destination: 'USD'
				}),
				keepDesignation: true,
				declaredCurrency: 'EUR'
			} as never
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

describe('the remembered account after the currency refusal (second contradiction pass)', () => {
	it('drops « Mémorisé » once the refusal names the currency, keeping the refusal visible', async () => {
		// SEPARATES « the refusal is the only sentence about the refused account » FROM « a
		// « Mémorisé » provenance stays beside the refusal of that same account ». The memory
		// pre-filled a USD account for an EUR file (`/import` cannot know the currency of a file no
		// profile recognises), and the first press was refused.
		expect.assertions(2);
		await page.viewport(1280, 800);
		const refusal = refusalLabel({
			code: 'declared-currency-mismatch',
			declared: 'EUR',
			destination: 'USD'
		});
		setPendingDesignation({
			file: new File(['Jour,Intitule,Somme,Devise\n'], 'releve.csv'),
			view: VIEW,
			initialAssignment: COMPLETE,
			dateOrder: null,
			currencyDeclined: false,
			account: {
				options: [
					{
						id: 'usd-1',
						name: 'Checking USD',
						discriminant: null,
						transactionCount: 18,
						currency: 'USD'
					}
				],
				resolution: { rank: 3 as const, kind: 'remembered' as const, accountId: 'usd-1' },
				memory: { useCount: 2, rememberedAt: '2026-08-15T12:00:00.000Z' },
				prefillName: '',
				chosenId: null
			},
			correction: null
		} as never);
		await render(Page, {
			form: { error: refusal, keepDesignation: true, declaredCurrency: 'EUR' } as never
		});
		await expect.element(page.getByText(refusal).first()).toBeVisible();
		expect(document.body.textContent).not.toContain(
			m.import_account_hint_from_memory({ count: 2, date: '15 août' })
		);
	});
});

describe('the only-account prefill after the currency refusal (#1370)', () => {
	it('drops « Your only account » once the refusal names the currency', async () => {
		// SEPARATES « the refusal is the only sentence about the refused account » FROM « « Your only
		// account » stays beside its refusal ». Rendered with the refusal at mount, as the remembered
		// case above is: the chosen account itself stays (the screen reads it once), filed as #1380.
		await page.viewport(1280, 800);
		const refusal = refusalLabel({
			code: 'declared-currency-mismatch',
			declared: 'EUR',
			destination: 'USD'
		});
		setPendingDesignation({
			file: new File(['date,label,amount (eur)\n'], 'releve.csv'),
			view: VIEW,
			initialAssignment: COMPLETE,
			dateOrder: null,
			currencyDeclined: false,
			account: {
				options: [
					{
						id: 'usd-1',
						name: 'Checking USD',
						discriminant: null,
						transactionCount: 18,
						currency: 'USD'
					}
				],
				resolution: { rank: 3 as const, kind: 'only' as const, accountId: 'usd-1' },
				memory: null,
				prefillName: '',
				chosenId: null
			},
			correction: null
		} as never);
		await render(Page, {
			form: { error: refusal, keepDesignation: true, declaredCurrency: 'EUR' } as never
		});
		await expect.element(page.getByText(refusal).first()).toBeVisible();
		expect(document.body.textContent).not.toContain(m.import_account_hint_only());
	});
});

describe('the refusal once an account in its currency is created (#1508)', () => {
	it('clears the refusal when the member creates an account in the refused currency', async () => {
		// SEPARATES « the refusal stays until the member acts on it » FROM « it stays above the
		// account that answers it ». The creation request is the one network seam, faked.
		await page.viewport(1280, 800);
		const refusal = refusalLabel({
			code: 'declared-currency-mismatch',
			declared: 'EUR',
			destination: 'USD'
		});
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				Response.json({
					account: {
						id: 'eur-1',
						name: 'EUR account',
						discriminant: null,
						transactionCount: 0,
						currency: 'EUR'
					}
				})
			)
		);
		setPendingDesignation({
			file: new File(['Jour,Intitule,Somme,Devise\n'], 'releve.csv'),
			view: VIEW,
			initialAssignment: COMPLETE,
			dateOrder: null,
			currencyDeclined: false,
			account: {
				options: [
					{
						id: 'usd-1',
						name: 'Checking USD',
						discriminant: null,
						transactionCount: 18,
						currency: 'USD'
					}
				],
				resolution: { rank: 3 as const, kind: 'orphan' as const },
				memory: null,
				prefillName: '',
				chosenId: 'usd-1'
			},
			correction: null
		} as never);
		try {
			await render(Page, {
				form: { error: refusal, keepDesignation: true, declaredCurrency: 'EUR' } as never
			});
			await expect.element(page.getByText(refusal).first()).toBeVisible();
			await page.getByRole('button', { name: new RegExp(m.import_account_row_label()) }).click();
			await page
				.getByRole('button', { name: m.import_account_create_in({ currency: 'EUR' }) })
				.click();
			await page.getByRole('button', { name: m.import_account_create_submit() }).click();
			await expect.element(page.getByText(refusal)).not.toBeInTheDocument();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';

/**
 * #1509: a line kept for an account in another currency is valid. The summary says what to do with
 * it, in the neutral tone of its other sentences, and never among the refused rows.
 */
const DATA = {
	rememberedMappings: [],
	batches: []
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;
const form = (otherCurrencyRows: { currency: string; rows: number }[]) =>
	({
		importResult: {
			fileName: 'mixed.csv',
			profile: 'generic',
			totalRows: 4,
			importedRows: 2,
			invalidRows: 0,
			fileLevelRefusals: 0,
			duplicateRows: 0,
			totalDebitCents: 2000,
			totalCreditCents: 0,
			period: null,
			batchId: 'batch-1',
			invalidRowDetails: [],
			hiddenInvalidRowsCount: 0,
			otherCurrencyRows
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	}) as any;

describe('the lines kept for another currency', () => {
	it('says per currency what to do with them, in the summary sentence register', async () => {
		expect.assertions(2);
		await page.viewport(1280, 800);
		await render(Page, {
			data: DATA,
			form: form([
				{ currency: 'GBP', rows: 1 },
				{ currency: 'USD', rows: 3 }
			])
		});
		await expect
			.element(page.getByText(m.import_other_currency_one({ currency: 'GBP' })).first())
			.toBeVisible();
		await expect
			.element(page.getByText(m.import_other_currency_many({ count: 3, currency: 'USD' })).first())
			.toBeVisible();
	});
});

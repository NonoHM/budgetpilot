import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { formatShortDate } from '$lib/domain/dateFormat';

/**
 * Critique 2026-12-04 (P0): the rate form was dated today, and a typed rate never reaches a row
 * dated before it, so the past rows the left-out notice sent the member here for stayed out. The
 * date starts at the oldest row waiting for the chosen currency, and says so.
 */
function data(waitingSince: string | null) {
	return {
		fetching: false,
		today: '2026-12-04',
		currencies: [{ currency: 'GBP', found: null, missing: null, waitingSince }],
		typed: []
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any;
}
const dateValue = () =>
	(document.querySelector('input[type="hidden"][name="date"]') as HTMLInputElement | null)?.value;

describe('the rate form date', () => {
	it('starts at the oldest row still waiting for a rate, and names it', async () => {
		expect.assertions(2);
		await render(Page, { data: data('2026-11-03'), form: null, params: {} });
		expect(dateValue()).toBe('2026-11-03');
		await expect
			.element(
				page.getByText(m.rates_date_hint({ date: formatShortDate('2026-11-03', getLocale()) }))
			)
			.toBeVisible();
	});

	it('starts today when no row is waiting', async () => {
		expect.assertions(2);
		await render(Page, { data: data(null), form: null, params: {} });
		expect(dateValue()).toBe('2026-12-04');
		const lead = m.rates_date_hint({ date: '@' }).split('@')[0];
		expect(document.body.textContent).not.toContain(lead);
	});

	it('says a typed rate applies from its date when no rate is fetched', async () => {
		expect.assertions(1);
		await render(Page, { data: data(null), form: null, params: {} });
		await expect.element(page.getByText(m.rates_form_hint_off())).toBeVisible();
	});
});

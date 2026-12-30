import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

/** #1740: the page a member is held on until two-factor is on. */
const offer = (secretBase32: string) => ({ secretBase32, qrDataUrl: 'data:,' });
const data = (endsTokens = false) =>
	({ offer: offer('OFFEREDKEY'), endsTokens }) as unknown as PageData;
const open = (form: unknown, endsTokens = false) =>
	render(Page, { params: {}, data: data(endsTokens), form: form as never });
const postedKey = () =>
	document.querySelector<HTMLInputElement>('input[name="secretBase32"]')?.value;

describe('/two-factor-setup', () => {
	it('offers the key, and the way out', async () => {
		await open(null);
		await expect.element(page.getByText('OFFEREDKEY')).toBeInTheDocument();
		expect(postedKey()).toBe('OFFEREDKEY');
		await expect
			.element(page.getByRole('button', { name: m.force_password_logout() }))
			.toBeInTheDocument();
	});

	// The load offers a new key on every answer: posting that one with the code of the key already
	// scanned would never pass.
	it('keeps the key already scanned after a refusal', async () => {
		await open({ error: 'refused', offer: offer('SCANNEDKEY') });
		await expect.element(page.getByText('refused')).toBeInTheDocument();
		expect(postedKey()).toBe('SCANNEDKEY');
	});

	it('shows the recovery codes in place of the form once it is on', async () => {
		await open({ recoveryCodes: ['A1B2C-3D4E5', 'F6071-82930'] });
		await expect.element(page.getByText('A1B2C-3D4E5')).toBeInTheDocument();
		expect(postedKey()).toBeUndefined();
		await expect
			.element(page.getByRole('link', { name: m.settings_mfa_recovery_codes_confirm() }))
			.toHaveAttribute('href', '/');
	});

	it('says that access tokens end only to a member who has some', async () => {
		await open(null, true);
		await expect
			.element(page.getByText(m.settings_other_sessions_and_tokens_notice()))
			.toBeInTheDocument();
		document.body.innerHTML = '';
		await open(null);
		await expect.element(page.getByText('OFFEREDKEY')).toBeInTheDocument();
		expect(page.getByText(m.settings_other_sessions_and_tokens_notice()).elements()).toHaveLength(
			0
		);
	});

	// #1886: before, and after with the path, since the page that follows is not the settings.
	it('says that alerts to another address stop, only to a member who has one', async () => {
		const sentence = page.getByText(m.settings_alert_address_notice());
		const after = page.getByText(m.alert_address_erased_where_again());
		const { rerender } = await render(Page, {
			params: {},
			data: { ...data(), endsAlerts: true },
			form: null
		});
		await expect.element(sentence).toBeInTheDocument();
		const done = { recoveryCodes: ['A1B2C-3D4E5'] };
		await rerender({ form: { ...done, alertAddressErased: true } as never });
		await expect.element(after).toBeInTheDocument();
		await rerender({ form: { ...done, alertAddressErased: false } as never });
		await expect.element(after).not.toBeInTheDocument();
		await rerender({ data: { ...data(), endsAlerts: false }, form: null });
		await expect.element(page.getByText('OFFEREDKEY')).toBeInTheDocument();
		await expect.element(sentence).not.toBeInTheDocument();
	});
});

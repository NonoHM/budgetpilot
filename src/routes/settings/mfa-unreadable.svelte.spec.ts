import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

/**
 * #904: an account whose stored two-factor secret no longer decrypts. The factor is still there, so
 * the switch stays on; no code can pass it, so the row says the one way back; and turning it off
 * asks for a recovery code, which is what the server then accepts in that field.
 *
 * The state is produced by Settings `load` (`mfa.status`, from `storedFactorState`), asserted in
 * `page.server.spec.ts`; this file is what the page makes of it. Each test carries its readable
 * counterpart, so a page that ignored `status` cannot pass both.
 */
function baseData(status: 'disabled' | 'enabled' | 'unreadable', required = false): PageData {
	return {
		// The section lives on the « account » tab (#1295).
		view: 'account',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status, required },
		access: { confirmed: false, methods: ['password'] },
		security: {
			authMode: 'locale',
			runtime: 'local',
			version: '1.2.3',
			latestSessionCreatedAt: null
		},
		sessions: [],
		securityActivity: [],
		securityActivityRetentionDays: 180,
		tags: [],
		columnMappings: [],
		accounts: [],
		accountsInvitation: false,
		accountNameMaxLength: 120,
		linkableNetWorthAccounts: [],
		missingReceipts: { sizes: [], transactionIds: [] },
		columnMappingCap: 50,
		rememberedAccounts: []
	} as unknown as PageData;
}

/** A refused disable re-opens its dialog, which is how the dialog is reached without a click. */
const disableRefused = { totpDisableError: 'refused' };

describe('Settings, two-factor whose secret no longer decrypts (#904)', () => {
	it('says the way back, where an enabled factor says it is enabled', async () => {
		expect.assertions(2);

		await render(Page, { params: {}, data: baseData('unreadable'), form: null });

		await expect.element(page.getByText(m.settings_mfa_status_unreadable())).toBeInTheDocument();
		expect(page.getByText(m.settings_mfa_description_enabled()).elements()).toHaveLength(0);
	});

	// Still a factor: the switch reads on, and pressing it opens the disable dialog, not enrolment.
	it('keeps the switch on', async () => {
		expect.assertions(1);

		await render(Page, { params: {}, data: baseData('unreadable'), form: null });

		await expect
			.element(page.getByRole('switch', { name: m.settings_mfa_switch_aria() }))
			.toHaveAttribute('aria-checked', 'true');
	});

	it('the disable dialog asks for a recovery code on a text keyboard', async () => {
		expect.assertions(3);

		await render(Page, { params: {}, data: baseData('unreadable'), form: disableRefused as never });

		const field = page.getByRole('textbox', { name: m.settings_mfa_recovery_code_label() });
		await expect.element(field).toHaveAttribute('inputmode', 'text');
		await expect.element(field).toHaveAttribute('autocomplete', 'off');
		await expect
			.element(page.getByText(m.settings_mfa_disable_modal_description_unreadable()).first())
			.toBeInTheDocument();
	});

	// The other actions that ask for a code still ask for one (the contradiction pass on the code):
	// a form that dropped the field would post the password alone and read « Incorrect password or
	// code. ». A refused delete re-opens its panel; the account with no factor is the calibration.
	it('deleting the account still asks for a code, where an account with no factor is not asked', async () => {
		expect.assertions(3);

		await render(Page, {
			params: {},
			data: baseData('unreadable'),
			form: { deleteError: 'refused' } as never
		});
		// Waited for, so the count below reads a rendered panel rather than the framework's batching.
		await expect
			.element(page.getByText(m.settings_delete_confirm_password_label()).first())
			.toBeInTheDocument();
		const unreadable = page.getByText(m.settings_delete_confirm_code_label()).elements().length;
		document.body.innerHTML = '';

		await render(Page, {
			params: {},
			data: baseData('disabled'),
			form: { deleteError: 'refused' } as never
		});
		await expect
			.element(page.getByText(m.settings_delete_confirm_password_label()).first())
			.toBeInTheDocument();
		expect({
			unreadable,
			disabled: page.getByText(m.settings_delete_confirm_code_label()).elements().length
		}).toEqual({ unreadable: 1, disabled: 0 });
	});

	// #886, owner ruling 2026-10-29: over a READABLE secret the field also takes a recovery code, so
	// it is labelled and keyed as the sign-in field is (« Code », a text keyboard, since a recovery
	// code holds A to F), still offers the one-time code, and the description names both. Separates
	// that from #904's numeric six-digit field, on which a phone cannot type a recovery code.
	it('a readable factor: the disable field takes either code, on a text keyboard', async () => {
		expect.assertions(4);

		await render(Page, { params: {}, data: baseData('enabled'), form: disableRefused as never });

		const field = page.getByRole('textbox', { name: m.mfa_verify_code_label(), exact: true });
		await expect.element(field).toHaveAttribute('inputmode', 'text');
		await expect.element(field).toHaveAttribute('autocomplete', 'one-time-code');
		await expect
			.element(page.getByText(m.settings_mfa_disable_modal_description()).first())
			.toBeInTheDocument();
		// The sentence itself, both catalogues: a description that still named the app alone would
		// leave the owner who lost it nothing to try.
		expect({
			en: m.settings_mfa_disable_modal_description({}, { locale: 'en' }),
			fr: m.settings_mfa_disable_modal_description({}, { locale: 'fr' })
		}).toEqual({
			en: 'Confirm with your password and a code from your authenticator app, or one of your recovery codes.',
			fr: "Confirmez avec votre mot de passe et un code de votre application d'authentification, ou l'un de vos codes de récupération."
		});
	});
});

// #1740: a factor the instance requires is not switched off, it is set up again.
describe('Settings, two-factor the instance requires (#1740)', () => {
	it('replaces the switch with the badge and « Set up again »', async () => {
		await render(Page, { params: {}, data: baseData('enabled', true), form: null });

		await expect
			.element(page.getByRole('button', { name: m.settings_mfa_replace() }))
			.toBeInTheDocument();
		await expect.element(page.getByText(m.settings_mfa_required())).toBeInTheDocument();
		await expect.element(page.getByText(m.settings_mfa_description_required())).toBeInTheDocument();
		expect(
			page.getByRole('switch', { name: m.settings_mfa_switch_aria() }).elements()
		).toHaveLength(0);
	});

	const offered = {
		totpSetupPending: { secretBase32: 'NEWKEY', qrDataUrl: 'data:,' }
	} as never;
	const names = () =>
		[...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].map(
			({ name }) => name
		);

	it('« Set up again » asks for both codes, and posts to the action that replaces', async () => {
		await render(Page, { params: {}, data: baseData('enabled', true), form: offered });

		const dialog = page.getByRole('dialog');
		await expect
			.element(dialog.getByRole('heading', { name: m.settings_mfa_replace_title() }))
			.toBeInTheDocument();
		await expect
			.element(dialog.getByRole('button', { name: m.settings_mfa_replace_submit() }))
			.toBeInTheDocument();
		await expect
			.element(dialog.getByText(m.settings_mfa_replace_current_code_label()))
			.toBeInTheDocument();
		expect(names()).toEqual(['secretBase32', 'newCode', 'currentPassword', 'code']);
		expect(document.querySelector('[role="dialog"] form')?.getAttribute('action')).toContain(
			'/replaceTotp'
		);
	});

	it('over an unreadable secret, it names the recovery code as the only proof', async () => {
		await render(Page, { params: {}, data: baseData('unreadable', true), form: offered });

		await expect
			.element(page.getByRole('dialog').getByText(m.settings_mfa_recovery_code_label()))
			.toBeInTheDocument();
	});

	it('a first set-up asks for one code, and posts to the action that enrols', async () => {
		await render(Page, { params: {}, data: baseData('disabled', true), form: offered });

		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		expect(names()).toEqual(['secretBase32', 'currentPassword', 'code']);
		expect(document.querySelector('[role="dialog"] form')?.getAttribute('action')).toContain(
			'/confirmTotpSetup'
		);
	});

	// There is no switch to turn off, so the way back named is the button beside it.
	it('an unreadable secret names the way back that is there', async () => {
		await render(Page, { params: {}, data: baseData('unreadable', true), form: null });

		await expect
			.element(page.getByText(m.settings_mfa_status_unreadable_required()))
			.toBeInTheDocument();
		expect(page.getByText(m.settings_mfa_status_unreadable()).elements()).toHaveLength(0);
	});
});

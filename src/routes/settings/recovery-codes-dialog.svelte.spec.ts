import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

/** #1411: the ten codes are shown once, so nothing but the member's own answer closes the dialog. */
function baseData(): PageData {
	return {
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'enabled' },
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

const CODES = ['A1B2C-3D4E5', 'F6071-82930'];

describe('Settings, the recovery codes dialog (#1411)', () => {
	beforeEach(async () => {
		await render(Page, {
			params: {},
			data: baseData(),
			form: { totpEnableSuccess: true, recoveryCodes: CODES } as never
		});
	});

	it('opens on Copy, never on a control that closes it', async () => {
		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		expect(document.activeElement?.textContent?.trim()).toContain(m.common_copy());
	});

	it('stays through Escape and closes on the acknowledgement', async () => {
		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		await userEvent.keyboard('{Escape}');
		expect(page.getByRole('dialog').element().textContent).toContain(CODES[0]);

		await userEvent.click(
			page.getByRole('button', { name: m.settings_mfa_recovery_codes_confirm() })
		);
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
	});

	it('downloads every code, one per line, as a text file', async () => {
		const link = page
			.getByRole('link', { name: m.receipts_download() })
			.element() as HTMLAnchorElement;
		expect(link.download).toBe('budgetpilot-recovery-codes.txt');
		expect(await (await fetch(link.href)).text()).toBe('A1B2C-3D4E5\nF6071-82930\n');
	});
});

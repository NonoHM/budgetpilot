import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

// Settings' tags section (src/routes/settings/+page.svelte, between the load-bearing
// `<!-- ÉTIQUETTES -->` and `<!-- ZONE DANGER -->` comments — see
// tags-no-create-affordance.spec.ts) is the arrival state for a deep link from the
// ManageTagsFooter row ("Gérer dans Paramètres") mounted on the transaction-side tag panels
// (feat/tags-discoverability Task 2). This suite proves the three things that link depends on:
// an anchor to land on, a heading that can take programmatic focus, and the sentence explaining
// the one silent, undocumented lifecycle event (a tag emptied of transactions disappears with no
// banner, confirmation or log — a locked product decision, not a gap).

function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		// The section lives on the « data » tab (#1295).
		view: 'data',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: {
			authMode: 'locale',
			runtime: 'local',
			latestSessionCreatedAt: null
		},
		sessions: [],
		securityActivity: [],
		securityActivityRetentionDays: 180,
		tags: [{ id: 't1', name: 'Voyage', colorToken: 'ochre', transactionCount: 3 }],
		// #326's section renders from these two. Present and empty rather than absent: the page
		// reads `data.columnMappings.length`, so an omitted key is a render crash rather than an
		// empty section, and this file is about the tags section arriving intact beside it.
		columnMappings: [],
		// The Comptes section reads these four. Present and empty rather than absent: the page reads
		// `data.accounts.length`, so an omitted key is a render crash rather than an empty section,
		// and this file is about a different section arriving intact beside it.
		accounts: [],
		accountsInvitation: false,
		accountNameMaxLength: 120,
		linkableNetWorthAccounts: [],
		missingReceipts: { sizes: [], transactionIds: [] },
		columnMappingCap: 50,
		rememberedAccounts: [],
		...overrides
	} as PageData;
}

describe('Settings — arrival at the tags section', () => {
	it('the section carries the anchor the panel footer links at', async () => {
		expect.assertions(1);
		const { container } = await render(Page, { params: {}, data: baseData(), form: null });
		expect(container.querySelector('#tags')).not.toBeNull();
	});

	it('the heading is programmatically focusable, so the deep link can land on it', async () => {
		expect.assertions(1);
		await render(Page, { params: {}, data: baseData(), form: null });
		const heading = page
			.getByRole('heading', { name: m.tags_settings_heading(), level: 2 })
			.element();
		expect(heading.getAttribute('tabindex')).toBe('-1');
	});

	// The section states the note once whatever the tags. The no-tags case separates "said once"
	// from "said twice": the empty state used to repeat it (#1295, AGENTS.md « Writing a sentence
	// for the interface », question 4). The with-tags case fails if the section line goes.
	it('states the silent auto-deletion rule exactly once, with tags', async () => {
		expect.assertions(1);
		await render(Page, { params: {}, data: baseData(), form: null });
		expect(page.getByText(m.tags_settings_auto_delete_note()).elements()).toHaveLength(1);
	});

	it('states the silent auto-deletion rule exactly once, with no tags', async () => {
		expect.assertions(1);
		await render(Page, { params: {}, data: baseData({ tags: [] }), form: null });
		expect(page.getByText(m.tags_settings_auto_delete_note()).elements()).toHaveLength(1);
	});
});

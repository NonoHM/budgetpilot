import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECENT_SEARCH_LIMIT, withRecentSearch } from '$lib/domain/recentSearch';
import * as m from '$lib/paraglide/messages';
import { SEARCH_PAGES, SEARCH_SETTINGS } from './searchIndex';

const ENTRIES = [...SEARCH_PAGES, ...SEARCH_SETTINGS];

/** The screens the search leaves out, each for a reason. */
const LEFT_OUT = {
	'/login': 'signed out',
	'/login/verify-totp': 'signed out',
	'/register': 'signed out',
	'/register/confirm': 'signed out',
	'/forgot-password': 'signed out',
	'/reset-password': 'opened from a mail',
	'/setup/origin-mismatch': 'signed out',
	'/force-password-change': 'a step the member is held at',
	'/two-factor-setup': 'a step the member is held at',
	'/import/columns': 'a step of an import',
	'/imports/[batchId]/columns': 'one past import',
	'/settings/exchange-rates/typed': 'opened from the exchange rates, which the search holds',
	'/net-worth/[accountId]': 'one account, found by its name',
	'/settings/accounts/[accountId]': 'one account, found by its name'
};

describe('what the general search can open', () => {
	it('holds every screen, or says why not', () => {
		const screens = Object.keys(import.meta.glob('../../routes/**/+page.svelte')).map(
			// An optional part also answers without it: that shorter address is the screen's.
			(file) =>
				file.slice('../../routes'.length, -'/+page.svelte'.length).replace(/\/\[\[.+?\]\]/g, '') ||
				'/'
		);
		expect(screens.length).toBeGreaterThan(20);
		const found = new Set(ENTRIES.map(({ href }) => href.split(/[?#]/)[0]));
		expect(screens.filter((screen) => !found.has(screen)).sort()).toEqual(
			Object.keys(LEFT_OUT).sort()
		);
	});

	it('leads to blocks that exist', () => {
		const source = readFileSync('src/routes/settings/+page.svelte', 'utf8');
		const hashes = ENTRIES.flatMap(({ href }) => href.split('#')[1] ?? []);
		expect(hashes.length).toBeGreaterThan(5);
		expect(hashes.filter((id) => !source.includes(`id="${id}"`))).toEqual([]);
	});

	it('gives each entry a key of its own that the recent list keeps', () => {
		const keys = ENTRIES.map(({ key }) => key);
		expect(new Set(keys).size).toBe(keys.length);
		for (const key of keys) expect(withRecentSearch('', `page_${key}`)).toHaveLength(1);
		expect(RECENT_SEARCH_LIMIT).toBe(3);
	});

	it('shows an admin screen to admins alone', () => {
		for (const { href, needs } of ENTRIES)
			expect(needs === 'admin', href).toBe(href.startsWith('/admin'));
	});

	// Separates « each page of the admin settings » from « their list alone ».
	it('finds the page that holds an admin setting by the name of that setting', () => {
		const holding = SEARCH_SETTINGS.filter(({ words }) =>
			words().includes(m.admin_settings_session())
		);
		expect(holding.map(({ href }) => href)).toEqual(['/admin/settings/sign-in']);
	});
});

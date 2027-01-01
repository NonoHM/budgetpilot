import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import type { PageData } from './$types';

const open = (reset: PageData['reset']) =>
	render(Page, {
		data: {
			email: 'member@example.test',
			passwordMinLength: 12,
			alertAddressErased: false,
			reset
		} as PageData,
		form: null,
		params: {}
	});
const occurredAt = new Date('2027-01-02T10:00:00.000Z');

// #836: a reset the member did not ask for is theirs to see. Tests run in `fr`.
describe('/force-password-change says who reset the password', () => {
	it.each([
		['password_reset_by_admin', /^Réinitialisé par un administrateur : 2 janv/],
		['password_reset_on_server', /^Réinitialisé sur le serveur : 2 janv/]
	] as const)('%s', async (kind, line) => {
		await open({ kind, occurredAt });
		await expect.element(page.getByText(line)).toBeVisible();
	});

	it('or only asks for a new one, once the activity no longer holds it', async () => {
		await open(null);
		await expect.element(page.getByText(m.force_password_description())).toBeVisible();
		await expect.element(page.getByText(/Réinitialisé/)).not.toBeInTheDocument();
	});
});

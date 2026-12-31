import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/admin/invitations') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', async () => ({ ...(await import('$lib/testing/navigationStub')) }));

import '../../layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import Page from './+page.svelte';

// Tests run in `fr` (the cookie is pinned, see vitest.client.setup.ts), so the literals are French.
const waiting = {
	id: 'invite-1',
	email: 'lea@example.test',
	expiresAt: new Date('2026-07-11T08:00:00.000Z'),
	expired: false
};
const generic = { ...waiting, id: 'invite-2', email: null, expired: true };

async function open(
	{ query = '', counted = 2, width = 1280 }: { query?: string; counted?: number; width?: number },
	form: object | null = null
) {
	at.url = new URL(`http://localhost/admin/invitations${query}`);
	await page.viewport(width, 900);
	const invitations = counted === 0 ? [] : [waiting, generic];
	const data = { invitations, paging: pageOf(counted, null) } as unknown as PageData;
	await render(Page, { data, form: form as never, params: {} });
}
const visibleText = (selector: string) =>
	[...document.querySelectorAll<HTMLElement>(selector)]
		.filter((element) => element.checkVisibility())
		.map((element) => element.textContent);

describe('/admin/invitations (#1878)', () => {
	it.each([1280, 390])('says which one no longer works, at %i', async (width) => {
		await open({ width });
		const rows = visibleText(width === 390 ? 'main li:has(button)' : 'tbody tr');
		expect(rows).toHaveLength(2);
		expect(rows[0]).toContain('lea@example.test');
		expect(rows[0]).not.toContain('Expirée');
		expect(rows[1]).toContain('Lien générique');
		expect(rows[1]).toContain('Expirée');
	});

	it('names each « Révoquer » for its invitation, and asks before it acts', async () => {
		await open({});
		await page.getByRole('button', { name: 'Révoquer lea@example.test' }).click();
		await expect
			.element(page.getByRole('dialog', { name: m.admin_invitation_revoke_confirm_title() }))
			.toBeVisible();
		expect(document.querySelector<HTMLInputElement>('[name="invitationId"]')!.value).toBe(
			'invite-1'
		);
	});

	it('says that none waits, and shows no list tools', async () => {
		await open({ counted: 0 });
		await expect.element(page.getByText(m.admin_invitations_empty())).toBeVisible();
		expect(page.getByRole('searchbox').query()).toBeNull();
	});

	it('offers the way out of a search that finds nothing', async () => {
		await open({ query: '?q=nobody', counted: 0 });
		expect(page.getByText(m.admin_invitations_empty()).query()).toBeNull();
		await expect
			.element(page.getByRole('link', { name: m.common_search_clear_aria() }))
			.toHaveAttribute('href', '/admin/invitations');
	});

	it('comes back to the same rows after one is revoked', async () => {
		await open({ query: '?state=expired&page=2', counted: 60 });
		expect(document.querySelector('form[action*="revokeInvitation"]')!.getAttribute('action')).toBe(
			'?state=expired&page=2&/revokeInvitation'
		);
	});

	it('shows the new link once, whole when it is copied', async () => {
		const inviteUrl = `https://budget.example.test/register?invite=${'x'.repeat(43)}`;
		await open({ width: 390 }, { inviteUrl, inviteExpiresAt: '2026-07-11T08:00:00.000Z' });
		await expect
			.element(page.getByRole('textbox', { name: m.admin_invitation_link_aria() }))
			.toHaveValue(inviteUrl);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
	});
});

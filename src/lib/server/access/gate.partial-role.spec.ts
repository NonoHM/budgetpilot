import { expect, it, vi } from 'vitest';
import type { Permission } from '$lib/domain/permissions';

/** A role that holds some permissions and not others, which nobody has yet: here, its own list. */
vi.mock('$lib/domain/permissions', () => ({
	holds: ({ role }: { role: string }, permission: Permission) =>
		role.split(' ').includes(permission)
}));
vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const { handleAccess } = await import('./gate');

async function ask(held: string, address: string, method = 'GET'): Promise<number> {
	const url = new URL(address, 'http://localhost');
	const event = {
		url,
		route: { id: url.pathname },
		locals: { user: { id: 'someone', role: held } },
		isDataRequest: false,
		isRemoteRequest: false,
		request: new Request(url, { method, headers: { accept: 'application/json' } })
	};
	// A page that refuses nobody: what passes here is what the table lets through.
	const page = async () => new Response('from the page');
	return (await handleAccess({ event, resolve: page } as never)).status;
}

it('asks every permission of a line, and for an action those of its page too', async () => {
	for (const [held, address, method, status] of [
		['members:read', '/admin/invitations', 'GET', 403],
		['members:invite', '/admin/invitations', 'GET', 403],
		['members:read members:invite', '/admin/invitations', 'GET', 200],
		['members:read', '/admin?/deleteUser', 'POST', 403],
		['members:delete', '/admin?/deleteUser', 'POST', 403],
		['members:read members:delete', '/admin?/deleteUser', 'POST', 200],
		['settings:read', '/admin/pdf?/save', 'POST', 403],
		['settings:read settings:write', '/admin/pdf?/save', 'POST', 200],
		['space:read transactions:write', '/transactions?/bulkTag', 'POST', 403],
		['space:read transactions:write tags:write', '/transactions?/bulkTag', 'POST', 200]
	] as const)
		expect(await ask(held, address, method), `${held} on ${address}`).toBe(status);
});

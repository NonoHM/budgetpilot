import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	prisma: { user: { findUnique: vi.fn() } }
}));
vi.mock('$lib/server/db', () => db);
const inbox = vi.hoisted(() => ({ countUnreadAlerts: vi.fn(async () => 0) }));
vi.mock('$lib/server/alerts/inbox', () => inbox);
const assistant = vi.hoisted(() => ({
	readAssistantAccess: vi.fn(async (): Promise<object | null> => null)
}));
vi.mock('$lib/server/assistant/access', () => assistant);

import { load } from './+layout.server';

/** #1451: the root layout carries the member's base, so every screen formats its totals in it. */
describe('root layout load', () => {
	const run = (user: unknown, navCookie?: string) =>
		load({
			locals: { user },
			url: new URL('http://localhost/'),
			depends: () => {},
			cookies: { get: (name: string) => (name === 'bp-nav' ? navCookie : undefined) }
		} as never) as Promise<{
			baseDenomination: unknown;
			navCollapsed?: boolean;
			alertCount?: Promise<number>;
		}>;

	it("carries the signed-in member's base, read with its exponent", async () => {
		db.prisma.user.findUnique.mockResolvedValue({ baseCurrency: 'JPY' });
		const data = await run({ id: 'user-a', email: 'a@example.test', role: 'USER' });
		expect(data.baseDenomination).toEqual({ currency: 'JPY', exponent: 0 });
		expect(db.prisma.user.findUnique).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: 'user-a' } })
		);
	});

	it("carries how many of the member's alerts are new, without waiting for it", async () => {
		db.prisma.user.findUnique.mockResolvedValue({ baseCurrency: 'EUR' });
		let answer = (_: number) => {};
		inbox.countUnreadAlerts.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
		const user = { id: 'user-a', email: 'a@example.test', role: 'USER' };
		const { alertCount } = await run(user);
		answer(3);
		expect(await alertCount).toBe(3);
		expect(inbox.countUnreadAlerts).toHaveBeenLastCalledWith('user-a');
		expect(await run(null)).not.toHaveProperty('alertCount');
	});

	it("carries the member's choice about the assistant, and nothing where there is none (#1575)", async () => {
		db.prisma.user.findUnique.mockResolvedValue({ baseCurrency: 'EUR' });
		const user = { id: 'user-a', email: 'a@example.test', role: 'USER' };
		expect(await run(user)).not.toHaveProperty('assistant');
		assistant.readAssistantAccess.mockResolvedValueOnce({ state: 'on', host: null });
		expect(await run(user)).toHaveProperty('assistant', { state: 'on', host: null });
		expect(assistant.readAssistantAccess).toHaveBeenLastCalledWith('user-a');
	});

	it('carries what the member asked to be called, and nothing in its place (#1905)', async () => {
		db.prisma.user.findUnique.mockResolvedValue({ baseCurrency: 'EUR' });
		const member = { id: 'user-a', email: 'a@example.test', role: 'USER' };
		const shown = { email: 'a@example.test', role: 'USER' };
		expect(await run({ ...member, name: 'Paul Mercier' })).toHaveProperty('user', {
			...shown,
			name: 'Paul Mercier'
		});
		expect((await run(member)) as object).toHaveProperty('user', shown);
	});

	it('carries the default with no member and reads nothing', async () => {
		inbox.countUnreadAlerts.mockClear();
		assistant.readAssistantAccess.mockClear();
		db.prisma.user.findUnique.mockClear();
		const data = await run(null);
		expect(data.baseDenomination).toEqual({ currency: 'EUR', exponent: 2 });
		expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
		expect(inbox.countUnreadAlerts).not.toHaveBeenCalled();
		expect(assistant.readAssistantAccess).not.toHaveBeenCalled();
	});

	// The password alone brought them this far, so nothing of the account may follow (#1740).
	it.each([
		['a password to replace', { forcePasswordChange: true, totpEnabled: true }, 'off'],
		['two-factor to set up', { forcePasswordChange: false, totpEnabled: false }, 'everyone']
	])('sends a member held on %s none of their data', async (_, state, required) => {
		inbox.countUnreadAlerts.mockClear();
		assistant.readAssistantAccess.mockClear();
		db.prisma.user.findUnique.mockClear();
		vi.stubEnv('BP_REQUIRE_TWO_FACTOR', required);
		try {
			const data = await run({
				id: 'user-a',
				email: 'a@example.test',
				role: 'USER',
				name: 'Paul Mercier',
				...state
			});
			expect(data).toHaveProperty('user', { email: 'a@example.test', role: 'USER' });
			expect(data).not.toHaveProperty('alertCount');
			expect(data.baseDenomination).toEqual({ currency: 'EUR', exponent: 2 });
			expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
			expect(inbox.countUnreadAlerts).not.toHaveBeenCalled();
			expect(assistant.readAssistantAccess).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('carries the hidden amounts, so the first paint is already masked (#1826)', async () => {
		const read = async (value?: string) =>
			(await load({
				locals: { user: null },
				url: new URL('http://localhost/'),
				depends: () => {},
				cookies: { get: (name: string) => (name === 'bp-amounts' ? value : undefined) }
			} as never)) as { amountsHidden?: boolean };
		expect((await read('hidden')).amountsHidden).toBe(true);
		expect(await read('shown')).not.toHaveProperty('amountsHidden');
		expect(await read()).not.toHaveProperty('amountsHidden');
	});

	it('carries the folded to-do list, so the first paint is already folded (#1880)', async () => {
		const read = async (value?: string) =>
			load({
				locals: { user: null },
				url: new URL('http://localhost/'),
				depends: () => {},
				cookies: { get: (name: string) => (name === 'bp-todo' ? value : undefined) }
			} as never);
		expect(await read('folded')).toHaveProperty('todoFolded', true);
		expect(await read('open')).not.toHaveProperty('todoFolded');
		expect(await read()).not.toHaveProperty('todoFolded');
	});

	it('carries the collapsed column only for the listed cookie value', async () => {
		expect((await run(null, 'collapsed')).navCollapsed).toBe(true);
		expect((await run(null, 'expanded')).navCollapsed ?? false).toBe(false);
		expect((await run(null)).navCollapsed ?? false).toBe(false);
	});
});

import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
	prisma: { user: { findUnique: vi.fn() } }
}));
vi.mock('$lib/server/db', () => db);

import { load } from './+layout.server';

/** #1451: the root layout carries the member's base, so every screen formats its totals in it. */
describe('root layout load', () => {
	const run = (user: unknown, navCookie?: string) =>
		load({
			locals: { user },
			url: new URL('http://localhost/'),
			cookies: { get: (name: string) => (name === 'bp-nav' ? navCookie : undefined) }
		} as never) as Promise<{
			baseDenomination: unknown;
			navCollapsed?: boolean;
		}>;

	it("carries the signed-in member's base, read with its exponent", async () => {
		db.prisma.user.findUnique.mockResolvedValue({ baseCurrency: 'JPY' });
		const data = await run({ id: 'user-a', email: 'a@example.test', role: 'USER' });
		expect(data.baseDenomination).toEqual({ currency: 'JPY', exponent: 0 });
		expect(db.prisma.user.findUnique).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: 'user-a' } })
		);
	});

	it('carries the default with no member and reads nothing', async () => {
		db.prisma.user.findUnique.mockClear();
		const data = await run(null);
		expect(data.baseDenomination).toEqual({ currency: 'EUR', exponent: 2 });
		expect(db.prisma.user.findUnique).not.toHaveBeenCalled();
	});

	it('carries the collapsed column only for the listed cookie value', async () => {
		expect((await run(null, 'collapsed')).navCollapsed).toBe(true);
		expect((await run(null, 'expanded')).navCollapsed ?? false).toBe(false);
		expect((await run(null)).navCollapsed ?? false).toBe(false);
	});
});

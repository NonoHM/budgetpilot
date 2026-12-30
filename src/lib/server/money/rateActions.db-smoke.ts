import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { removeRate, restoreRate } from './rateActions';

/** #1910: « Remove » and its « Undo », beside each typed rate. */
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

let owner: string;
let other: string;
const post = (id: string, fields: Record<string, string>) => {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return requestEvent({
		locals: { user: { id } },
		request: new Request('http://localhost/', { method: 'POST', body })
	});
};
const stored = () =>
	prisma.memberRate.findMany({
		where: { userId: owner },
		select: { currency: true, date: true, rate: true }
	});
const rate = { currency: 'GBP', date: new Date('2026-02-03T00:00:00.000Z'), rate: '0.8500' };

beforeAll(async () => {
	[owner, other] = await Promise.all(
		['a', 'b'].map(async (name) => {
			const { id } = await prisma.user.create({
				data: {
					email: `rate-actions-${name}-${crypto.randomUUID()}@budgetpilot.invalid`,
					passwordHash: 'db-smoke-not-a-real-hash'
				},
				select: { id: true }
			});
			return id;
		})
	);
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
});

describe('removeRate and restoreRate', () => {
	it('takes a rate out, then puts the same one back, however often it is asked', async () => {
		const { id } = await prisma.memberRate.create({ data: { userId: owner, ...rate } });
		expect(await removeRate(post(other, { id }))).toMatchObject({ status: 404 });
		expect(await stored()).toEqual([rate]);

		const answer = await removeRate(post(owner, { id }));
		const removed = { currency: 'GBP', date: '2026-02-03', rate: '0.8500' };
		expect(answer).toEqual({ removed });
		expect(await stored()).toEqual([]);
		expect(await removeRate(post(owner, { id }))).toMatchObject({ status: 404 });

		await restoreRate(post(owner, removed));
		await restoreRate(post(owner, removed));
		expect(await stored()).toEqual([rate]);
	});

	it('leaves a rate typed for that day since, and says so', async () => {
		const day = { userId: owner, currency: 'USD', date: new Date('2026-02-04T00:00:00.000Z') };
		await prisma.memberRate.create({ data: { ...day, rate: '1.2' } });
		const refused = await restoreRate(
			post(owner, { currency: 'USD', date: '2026-02-04', rate: '1.1' })
		);
		expect(refused).toMatchObject({ status: 409 });
		expect(await prisma.memberRate.findMany({ where: day, select: { rate: true } })).toEqual([
			{ rate: '1.2' }
		]);
	});

	it('refuses to restore what could not be typed', async () => {
		const before = await stored();
		const refused = await restoreRate(
			post(owner, { currency: 'GBP', date: '2999-01-01', rate: '1' })
		);
		expect(refused).toMatchObject({ status: 400 });
		expect(await stored()).toEqual(before);
	});
});

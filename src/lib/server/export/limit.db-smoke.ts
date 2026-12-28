import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET as transactionsExport } from '../../../routes/transactions/export/+server';
import { GET as backupExport } from '../../../routes/settings/export/+server';

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * The export limit against a real engine: a mocked count cannot say whether both routes write to the
 * one counter, whether a burst passes it, or whether one member's exports refuse another's.
 */
const LIMIT = 3;
let member = '';
let other = '';

const newMember = async (name: string) =>
	(
		await prisma.user.create({
			data: { email: `${name}-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' },
			select: { id: true }
		})
	).id;

async function statusOf(route: 'csv' | 'backup', userId: string): Promise<number> {
	const event = requestEvent({
		locals: { user: { id: userId } },
		url: new URL('http://localhost/transactions/export')
	});
	try {
		const answer = await (route === 'csv' ? transactionsExport : backupExport)(event as never);
		return answer.status;
	} catch (caught) {
		const { status } = caught as { status?: number };
		if (typeof status !== 'number') throw caught;
		return status;
	}
}

beforeEach(async () => {
	vi.stubEnv('BP_EXPORTS_PER_15_MINUTES', String(LIMIT));
	await prisma.loginAttempt.deleteMany({ where: { kind: 'EXPORT' } });
	member = await newMember('exports');
	other = await newMember('exports-other');
});
afterEach(() => vi.unstubAllEnvs());

describe('the export limit', () => {
	it('is one budget for both exports, and one per member', async () => {
		expect([
			await statusOf('csv', member),
			await statusOf('backup', member),
			await statusOf('csv', member),
			await statusOf('csv', member),
			await statusOf('backup', member)
		]).toEqual([200, 200, 200, 429, 429]);
		// Same address, as in one household.
		expect(await statusOf('csv', other)).toBe(200);
	});

	it('a burst never passes more than the limit', async () => {
		const answers = await Promise.all(Array.from({ length: 12 }, () => statusOf('csv', member)));
		expect(answers.filter((status) => status === 200).length).toBeLessThanOrEqual(LIMIT);
		expect(answers.every((status) => status === 200 || status === 429)).toBe(true);
	});

	it('opens again once the window has passed', async () => {
		for (let i = 0; i < LIMIT; i++) await statusOf('csv', member);
		expect(await statusOf('csv', member)).toBe(429);
		await prisma.loginAttempt.updateMany({
			where: { kind: 'EXPORT' },
			data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) }
		});
		expect(await statusOf('csv', member)).toBe(200);
	});
});

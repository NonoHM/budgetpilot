import { describe, expect, it } from 'vitest';
import { createApiRateLimiter, createRunningLimiter } from './rateLimit';

describe('the API rate limit (#1523)', () => {
	it('admits the limit, refuses the next with the wait, then opens a new minute', () => {
		let now = 1_000_000;
		const take = createApiRateLimiter(() => now);
		const first = [take('a', 2), take('a', 2)];
		now += 20_000;
		const refused = take('a', 2);
		now += 40_000;
		expect({ first, refused, next: take('a', 2) }).toStrictEqual({
			first: [null, null],
			refused: 40,
			next: null
		});
	});

	it('counts each member apart', () => {
		const take = createApiRateLimiter(() => 0);
		expect([take('a', 1), take('b', 1), take('a', 1)]).toStrictEqual([null, null, 60]);
	});

	it('forgets a member whose minute is over, so the memory held follows the active ones', () => {
		let now = 0;
		const take = createApiRateLimiter(() => now);
		for (let i = 0; i < 50; i++) take(`member-${i}`, 5);
		now = 60_000;
		take('last', 5);
		expect(take.size()).toBe(1);
	});
});

describe('the requests one member has running (#1523)', () => {
	it('refuses above the limit, for that member alone, until one is answered', () => {
		const enter = createRunningLimiter();
		const [first, second] = [enter('a', 2), enter('a', 2)];
		expect([first, second, enter('b', 2)]).not.toContain(null);
		expect(enter('a', 2)).toBeNull();
		first?.();
		expect(enter('a', 2)).not.toBeNull();
		expect(enter('a', 2)).toBeNull();
	});
});

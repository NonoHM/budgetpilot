import { describe, expect, it } from 'vitest';
import { rateStrength } from './passwordStrength';

const words = ['paul.mercier@example.test', 'paul.mercier', 'budgetpilot'];

describe('rateStrength()', () => {
	it.each([
		['motdepasse123', 'weak', 'common'],
		['budgetpilot2026', 'weak', 'personal'],
		['paul.mercier12', 'weak', 'personal'],
		['aaaaaaaaaaaa', 'weak', 'repeat'],
		['tarte jaune velo lundi', 'strong', null],
		['kzvwpqmtrbxj', 'strong', null]
	])('%s is %s (%s)', (password, level, weakness) => {
		expect(rateStrength(password, words)).toEqual({ level, weakness });
	});
});

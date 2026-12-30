import { describe, expect, it } from 'vitest';
import {
	accessLevelOf,
	accessLevelsOf,
	accessTokenDayChoices,
	API_SCOPES,
	API_SUBJECT_FAMILIES,
	DEFAULT_API_SCOPES,
	defaultAccessTokenDays,
	parseAccessTokenDays,
	parseAccessTokenScopes,
	withAccessLevel
} from './accessTokens';

describe('parseAccessTokenScopes', () => {
	it('keeps the choices, once each and in one order', () => {
		expect(parseAccessTokenScopes(['net-worth:read', 'accounts:read', 'accounts:read'])).toEqual([
			'accounts:read',
			'net-worth:read'
		]);
		expect(parseAccessTokenScopes([...API_SCOPES])).toEqual([...API_SCOPES]);
	});

	it('ticks for the member only what 1.6 ticked', () => {
		expect(DEFAULT_API_SCOPES).toEqual([
			'accounts:read',
			'transactions:read',
			'budgets:read',
			'net-worth:read'
		]);
	});

	it('refuses none, and one it does not know even beside one it does', () => {
		expect(parseAccessTokenScopes([])).toBeNull();
		expect(parseAccessTokenScopes(['accounts:read', 'accounts:delete'])).toBeNull();
	});
});

describe('what the form offers, by subject', () => {
	const subjects = Object.values(API_SUBJECT_FAMILIES).flat();

	it('can give every permission there is', () => {
		const given = subjects.flatMap((subject) =>
			accessLevelsOf(subject).flatMap((level) => withAccessLevel([], subject, level))
		);
		expect(API_SCOPES.filter((scope) => !given.includes(scope))).toEqual([]);
	});

	it('has each subject once, in one family', () => {
		const names = API_SCOPES.map((scope) => scope.slice(0, scope.indexOf(':')));
		expect([...subjects].sort()).toEqual([...new Set(names)].sort());
	});

	it('offers only the levels that stand for a permission', () => {
		expect(accessLevelsOf('budgets')).toEqual(['none', 'read', 'write', 'both']);
		expect(accessLevelsOf('reports')).toEqual(['none', 'read']);
		expect(accessLevelsOf('tags')).toEqual(['none', 'write']);
	});

	it('gives exactly the level chosen, and leaves the other subjects alone', () => {
		for (const subject of subjects) {
			for (const level of accessLevelsOf(subject)) {
				const others = API_SCOPES.filter((scope) => !scope.startsWith(`${subject}:`));
				for (const before of [[...API_SCOPES], others]) {
					const after = withAccessLevel(before, subject, level);
					expect(after.filter((scope) => others.includes(scope))).toEqual(others);
					expect(accessLevelOf(after, subject)).toBe(level);
				}
			}
		}
		expect(withAccessLevel([], 'budgets', 'both')).toEqual(['budgets:read', 'budgets:write']);
		expect(withAccessLevel(['budgets:read'], 'budgets', 'write')).toEqual(['budgets:write']);
	});

	it('takes « net-worth » and « net-worth-history » for two subjects', () => {
		expect(accessLevelOf(['net-worth-history:read'], 'net-worth')).toBe('none');
		expect(withAccessLevel(['net-worth-history:read'], 'net-worth', 'none')).toEqual([
			'net-worth-history:read'
		]);
	});
});

describe('parseAccessTokenDays', () => {
	const year = { min: 1, max: 365 };

	it.each(['1', '30', '47', '365'])('takes %s, a whole number of days up to a year', (days) => {
		expect(parseAccessTokenDays(days, year)).toBe(Number(days));
	});

	it.each(['', '0', '-1', '366', '9999', '1.5', '1e2', '0x1f', ' 30', '030', 'NaN', 'never'])(
		'refuses « %s », never rounding it',
		(days) => {
			expect(parseAccessTokenDays(days, year)).toBeNull();
		}
	);

	it('keeps to the shortest and the longest of the instance, both included', () => {
		const life = { min: 7, max: 1000 };
		expect(['6', '7', '1000', '1001'].map((days) => parseAccessTokenDays(days, life))).toEqual([
			null,
			7,
			1000,
			null
		]);
	});
});

describe('the lives offered', () => {
	it.each([
		{ min: 1, max: 365, offered: [30, 90, 365], first: 90 },
		{ min: 1, max: 60, offered: [30, 60], first: 60 },
		{ min: 1, max: 7, offered: [7], first: 7 },
		{ min: 45, max: 3650, offered: [90, 365], first: 90 },
		{ min: 120, max: 200, offered: [200], first: 200 },
		{ min: 365, max: 3650, offered: [365], first: 365 }
	])('from $min to $max days', ({ min, max, offered, first }) => {
		expect(accessTokenDayChoices({ min, max })).toEqual(offered);
		expect(defaultAccessTokenDays({ min, max })).toBe(first);
	});
});

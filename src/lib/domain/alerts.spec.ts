import { describe, expect, it } from 'vitest';
import {
	badgeCount,
	consentState,
	digestWeek,
	suggestLargeCharge,
	suggestLowBalance
} from './alerts';

const at = (iso: string) => new Date(iso);

/** #1458: the rules behind each alert, on their boundaries. */
describe('consentState', () => {
	const NOW = at('2026-12-27T12:00:00.000Z');
	const state = (status: string, expires: string | null) =>
		consentState({ status, consentExpiresAt: expires ? at(expires) : null }, NOW);

	it('is soon from exactly seven days before the end, not a moment earlier', () => {
		expect(state('active', '2027-01-03T12:00:00.000Z')).toBe('soon');
		expect(state('active', '2027-01-03T12:00:00.001Z')).toBeNull();
	});

	it('is ended from the end itself, even while no sync has noticed', () => {
		expect(state('active', '2026-12-27T12:00:00.000Z')).toBe('ended');
		expect(state('active', '2026-12-27T12:00:00.001Z')).toBe('soon');
	});

	it('is ended for a connection the bank or the sync closed, whatever its date', () => {
		expect(state('expired', null)).toBe('ended');
		expect(state('revoked', '2027-06-01T00:00:00.000Z')).toBe('ended');
		expect(state('error', '2027-06-01T00:00:00.000Z')).toBe('ended');
	});

	it('is nothing for a live connection with no known end', () => {
		expect(state('active', null)).toBeNull();
	});
});

describe('digestWeek', () => {
	it.each([
		['2026-12-27T23:59:59.999Z', '2026-12-14', '2026-12-20'], // a Sunday: its own week is not over
		['2026-12-28T00:00:00.000Z', '2026-12-21', '2026-12-27'], // the Monday after
		['2027-01-03T10:00:00.000Z', '2026-12-21', '2026-12-27'] // across the year
	])('at %s is %s to %s', (now, from, to) => {
		expect(digestWeek(at(now))).toEqual({ from, to });
	});
});

describe('suggestions', () => {
	it('doubles the median month, rounded up to ten, so one odd month does not move it', () => {
		expect(suggestLargeCharge([90_100, 4_000_000, 80_000], 2)).toBe(181_000);
		expect(suggestLargeCharge([10_000, 20_000], 2)).toBe(30_000);
	});

	it('works at another exponent', () => {
		expect(suggestLargeCharge([4_321], 0)).toBe(8_650);
		expect(suggestLowBalance(4_321, 0)).toBe(4_320);
	});

	it('proposes nothing with no history', () => {
		expect(suggestLargeCharge([], 2)).toBeNull();
		expect(suggestLowBalance(null, 2)).toBeNull();
	});

	it('proposes the lowest balance rounded down to ten, and zero for one below it', () => {
		expect(suggestLowBalance(25_999, 2)).toBe(25_000);
		expect(suggestLowBalance(-12_000, 2)).toBe(0);
	});
});

describe('badgeCount', () => {
	it('caps at nine', () => {
		expect([badgeCount(9), badgeCount(10)]).toEqual(['9', '9+']);
	});
});

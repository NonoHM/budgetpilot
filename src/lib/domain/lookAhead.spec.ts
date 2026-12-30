import { describe, expect, it } from 'vitest';
import {
	billsDaysCookie,
	forecastDaysCookie,
	parseBillsDays,
	parseForecastDays
} from './lookAhead';

describe('how far ahead a screen looks (#1739)', () => {
	it('takes the listed lengths', () => {
		expect(['7', '30', '90'].map(parseBillsDays)).toEqual([7, 30, 90]);
		expect(['30', '90', '180'].map(parseForecastDays)).toEqual([30, 90, 180]);
	});

	it('is what it was before for a browser that chose nothing, or sends anything else', () => {
		for (const raw of [undefined, '', '0', '-30', '31', '1e9', '30 ', 'abc']) {
			expect([parseBillsDays(raw), parseForecastDays(raw)], String(raw)).toEqual([30, 90]);
		}
	});

	it('is kept under a name of its own for each screen', () => {
		expect(billsDaysCookie(7, true)).toMatch(/^bp-bills=7; path=\/; .*secure$/);
		expect(forecastDaysCookie(180, false)).toMatch(/^bp-forecast=180; .*samesite=lax$/);
	});
});

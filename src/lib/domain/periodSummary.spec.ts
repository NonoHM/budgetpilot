import { describe, expect, it } from 'vitest';
import { periodSummary } from './periodSummary';

describe('periodSummary', () => {
	it.each([
		['2026-12-01', '2026-12-31', 'décembre 2026', 'December 2026'],
		['2026-10-01', '2026-12-27', '1 oct. – 27 déc. 2026', 'Oct 1 – Dec 27, 2026'],
		['2025-10-01', '2026-01-02', '1 oct. 2025 – 2 janv. 2026', 'Oct 1, 2025 – Jan 2, 2026'],
		['2026-12-05', '2026-12-05', '5 déc. 2026', 'Dec 5, 2026'],
		['2024-02-01', '2024-02-29', 'février 2024', 'February 2024'],
		['2024-02-01', '2024-02-28', '1–28 févr. 2024', 'Feb 1 – 28, 2024']
	])('%s to %s', (from, to, fr, en) => {
		const plain = (text: string) => text.replace(/[\u2009\u202f\u00a0]/g, ' ');
		expect(plain(periodSummary(from, to, 'fr'))).toBe(fr);
		expect(plain(periodSummary(from, to, 'en'))).toBe(en);
	});
});

import { describe, expect, it } from 'vitest';
import { sortSyncedRowsByCurrency } from './syncedCurrency';

const rows = (...codes: string[]) => codes.map((declaredCurrency, i) => ({ i, declaredCurrency }));

describe('#695: synced rows sorted against their bucket currency', () => {
	it('keeps every row in the bucket currency, lists nothing', () => {
		expect(sortSyncedRowsByCurrency(rows('EUR', 'EUR'), 'EUR')).toEqual({
			kept: rows('EUR', 'EUR'),
			otherCurrency: []
		});
	});

	it('lists a row in another currency per currency, never keeps it', () => {
		expect(sortSyncedRowsByCurrency(rows('EUR', 'USD', 'USD', 'GBP'), 'EUR')).toEqual({
			kept: [{ i: 0, declaredCurrency: 'EUR' }],
			otherCurrency: [
				{ currency: 'USD', rows: 2 },
				{ currency: 'GBP', rows: 1 }
			]
		});
	});

	it('never re-denominates: rows all in another currency leave nothing kept', () => {
		expect(sortSyncedRowsByCurrency(rows('USD'), 'EUR').kept).toEqual([]);
	});

	it('a row that declares nothing takes the bucket currency (file-evidence rule)', () => {
		expect(
			sortSyncedRowsByCurrency([{ i: 0 } as { i: number; declaredCurrency?: string }], 'EUR')
		).toEqual({
			kept: [{ i: 0 }],
			otherCurrency: []
		});
	});
});

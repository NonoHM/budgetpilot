import { describe, expect, it } from 'vitest';
import { foldComparableHeader, MAX_COMPARED_HEADER_LENGTH } from './encoding';
import { REQUIRED_COLUMN_ALIASES } from '../profiles/columnAliases';

describe('foldComparableHeader compares the start of a header', () => {
	it('folds an ordinary header whole', () => {
		expect(foldComparableHeader('  Libellé   de l’Opération ')).toBe('libelle de l’operation');
	});

	it('compares no more than its limit', () => {
		expect(foldComparableHeader('é'.repeat(1_000))).toBe('e'.repeat(MAX_COMPARED_HEADER_LENGTH));
	});

	it('leaves every known name far below that limit', () => {
		const names = Object.values(REQUIRED_COLUMN_ALIASES).flat();
		expect(names.length).toBeGreaterThan(5);
		for (const name of names) expect(name.length).toBeLessThan(MAX_COMPARED_HEADER_LENGTH / 2);
	});
});

import { describe, expect, it } from 'vitest';
import { transactionSourceLabel } from './transactionSourceLabel';

// The transaction detail printed the stored token (« manual »). Tests run in `fr` (pinned cookie).
describe('transactionSourceLabel', () => {
	it.each([
		['manual', 'Saisie manuelle'],
		['adjustment', 'Ajustement de relevé'],
		['csv', 'Fichier importé'],
		['revolut', 'Revolut'],
		['banque_populaire', 'Banque Populaire'],
		['enablebanking', 'Banque connectée']
	])('names %s', (source, label) => {
		expect(transactionSourceLabel(source)).toBe(label);
	});

	// A restored backup can hold any string, and showing it is how it gets found.
	it('shows a token it does not know as it is', () => {
		expect(transactionSourceLabel('autre-chose')).toBe('autre-chose');
	});
});

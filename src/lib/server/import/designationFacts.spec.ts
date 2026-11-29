import { describe, expect, it } from 'vitest';
import { EMPTY_ASSIGNMENT } from '$lib/domain/columnDesignation';
import { designationFactsAsDetected, withoutDesignations } from './designationFacts';
import { parseRows } from './utils/csv';

/**
 * An offer produced by a REMEMBERED mapping must not seed detection's columns over it (#352): one
 * press would save them under the same fingerprint. Separates « designations withdrawn, candidates
 * kept » from leaving the detected answer's designations in place. Only the detected answer: under
 * « données » `columnProposals` designates nothing, so there is nothing there to withdraw.
 */
describe('withoutDesignations', () => {
	const facts = designationFactsAsDetected(
		parseRows('Date;Détail;Montant\n24/02/2026;CARREFOUR;-24,90'),
		1,
		{ kind: 'resolved', hasHeaderRow: true }
	);

	it('starts from a fixture where detection designates, or the withdrawal is unobservable', () => {
		expect.assertions(1);
		expect(facts.proposals?.designated).toEqual({ ...EMPTY_ASSIGNMENT, date: 0, amount: 2 });
	});

	it('withdraws the designations under the detected answer and keeps the candidates', () => {
		expect.assertions(1);
		expect(withoutDesignations(facts).proposals).toEqual({
			designated: EMPTY_ASSIGNMENT,
			candidates: facts.proposals?.candidates
		});
	});
});

/**
 * #1280 / #1207 C2c-2: the Date row names the cell that PROVES its order, so line 3 says something
 * line 2 does not. The proof is a whole-column fact: here it sits on the third data row, outside the
 * first row the Date row prints, which is what separates « the column's proof » from « row 1 again ».
 */
describe('dateEvidence', () => {
	const facts = (csv: string) =>
		designationFactsAsDetected(parseRows(csv), 3, { kind: 'resolved', hasHeaderRow: true });

	it('names the proving cell of a proven column, date part only', () => {
		expect.assertions(1);
		const proven = facts(
			'Date;Libellé;Montant\n03/06/2026;A;-1\n05/06/2026;B;-2\n24/06/2026 10:15;C;-3'
		);
		expect(proven.dateEvidence).toEqual(['24/06/2026', null, null]);
	});

	it('names nothing for a column that proves no order', () => {
		expect.assertions(1);
		const ambiguous = facts(
			'Date;Libellé;Montant\n03/06/2026;A;-1\n05/06/2026;B;-2\n07/06/2026;C;-3'
		);
		expect(ambiguous.dateEvidence).toEqual([null, null, null]);
	});
});

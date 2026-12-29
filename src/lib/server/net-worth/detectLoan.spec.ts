import { describe, expect, it } from 'vitest';
import type { RecurringFlow } from '$lib/domain/forecast';
import { loanPaymentIn } from './detectLoan';

const flow = (label: string, averageAmountCents: number, over: Partial<RecurringFlow> = {}) =>
	({ label, averageAmountCents, cadence: 'monthly', ...over }) as RecurringFlow;

describe('loanPaymentIn', () => {
	it.each(['PRLV PRET IMMO CIC', 'Prêt étudiant', 'CREDIT IMMOBILIER', 'Car loan', 'MORTGAGE CO'])(
		'takes « %s » for a loan',
		(label) => {
			expect(loanPaymentIn([flow(label, 50_000)], new Set())?.amountCents).toBe(50_000);
		}
	);

	it.each(['PRET A MANGER PARIS', 'CREDIT AGRICOLE', 'Loyer'])('leaves « %s » out', (label) => {
		expect(loanPaymentIn([flow(label, 50_000)], new Set())).toBeNull();
	});

	it('offers the largest monthly one that no debt follows', () => {
		const flows = [
			flow('PRET AUTO', 20_000),
			flow('PRET IMMO', 110_920),
			flow('PRET TRAVAUX', 90_000),
			flow('PRET ANNUEL', 900_000, { cadence: 'yearly' })
		];
		expect(loanPaymentIn(flows, new Set([110_920]))?.amountCents).toBe(90_000);
	});
});

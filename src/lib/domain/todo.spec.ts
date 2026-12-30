import { describe, expect, it } from 'vitest';
import { sortTodos, withLateBills, type Todo } from './todo';

const EUR = { currency: 'EUR', exponent: 2 };
const consent = (state: 'soon' | 'ended'): Todo => ({
	kind: 'consent',
	key: state,
	state,
	bank: 'Bank',
	expiresOn: null
});
const budget = (status: 'over_budget' | 'near_limit', category = 'Food'): Todo => ({
	kind: 'budget',
	category,
	status,
	spentCents: 9,
	limitCents: 10,
	remainingDays: 3
});
const balance: Todo = { kind: 'balance', key: 'b', account: 'Main', balanceCents: 0, ...EUR };
const charge: Todo = {
	kind: 'changed-charge',
	label: 'Music',
	date: '2026-12-07',
	amountCents: 1199,
	usualMinCents: 999,
	usualMaxCents: 999,
	usualCount: 4,
	transactionIds: ['t']
};
const unusual: Todo = {
	kind: 'unusual-spending',
	category: 'Food',
	currentCents: 2,
	baselineCents: 1,
	baselineMonths: 3,
	increasePercentage: 100
};
const classify: Todo = { kind: 'classify', count: 2 };

describe('sortTodos', () => {
	it('puts what is broken or overspent first, then what soon will be, then the rest', () => {
		const inOrder = [
			consent('ended'),
			balance,
			budget('over_budget'),
			consent('soon'),
			budget('near_limit'),
			charge,
			unusual,
			classify
		];
		expect(sortTodos([...inOrder].reverse())).toEqual(inOrder);
	});

	it('keeps the order given between two of the same urgency', () => {
		const [worst, next] = [budget('over_budget', 'Food'), budget('over_budget', 'Fun')];
		expect(sortTodos([classify, worst, next])).toEqual([worst, next, classify]);
	});
});

describe('withLateBills', () => {
	it('puts the late payments after an overspent budget, and says nothing at zero', () => {
		const [over, near] = [budget('over_budget'), budget('near_limit')];
		expect(withLateBills([over, near], 2)).toEqual([over, { kind: 'late-bills', count: 2 }, near]);
		expect(withLateBills([over, near], 0)).toEqual([over, near]);
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from './alerts';
import { alertFacts, alertTitle, pushBody } from './alertText';

const EUR = { currency: 'EUR', exponent: 2 };
const balance = (account: string): Alert => ({
	kind: 'balance',
	key: `balance:${account}`,
	account,
	balanceCents: 98_765,
	...EUR
});
const EVERY_KIND: Alert[] = [
	{ kind: 'consent', key: 'a', state: 'soon', bank: 'Probe Bank', expiresOn: '2026-12-23' },
	{ kind: 'consent', key: 'b', state: 'ended', bank: null, expiresOn: null },
	balance('Everyday'),
	{
		kind: 'budget',
		key: 'c',
		status: 'over_budget',
		category: 'uncategorized',
		spentCents: 98_765,
		limitCents: 98_765,
		...EUR
	},
	{
		kind: 'charge',
		key: 'd',
		transactionId: 't',
		label: 'CARD 987,65 KINO',
		date: '2026-12-15',
		amountCents: 98_765,
		...EUR
	},
	{ kind: 'digest', key: 'e', from: '2026-12-07', to: '2026-12-13' }
];

describe('alertTitle', () => {
	it('tells a budget spent to the last cent from one that is nearly so', () => {
		const budget = (spentCents: number) =>
			alertTitle(
				{
					kind: 'budget',
					key: 'b',
					status: 'near_limit',
					category: 'Food',
					spentCents,
					limitCents: 74_500,
					...EUR
				},
				'en'
			);
		expect([budget(74_499), budget(74_500)]).toEqual([
			'Budget almost used up: Food',
			'Budget used up: Food'
		]);
	});
});

describe('pushBody', () => {
	it('is a count by default, in the locale asked for', () => {
		expect([
			pushBody(EVERY_KIND, false, 'fr'),
			pushBody(EVERY_KIND, false, 'en'),
			pushBody([balance('Everyday')], false, 'fr')
		]).toEqual(['6 nouvelles alertes', '6 new alerts', '1 nouvelle alerte']);
	});

	// The label is the bank's and can quote the amount, so a charge is named by its kind alone.
	it('names each alert with details, without an amount or a bank label', () => {
		const body = pushBody(EVERY_KIND, true, 'fr');
		expect(body.split('\n')).toHaveLength(6);
		expect(body).toContain('Probe Bank');
		expect(body).toContain('Solde bas : Everyday');
		expect(body).toContain('Non catégorisé');
		expect(body).toContain('Grosse dépense');
		expect(body).not.toMatch(/987|KINO|€|EUR/);
	});

	it('stays short however many alerts there are and however long their names', () => {
		const bank: Alert = { ...EVERY_KIND[1], bank: '🏦'.repeat(900) } as Alert;
		const long = pushBody(Array(40).fill(bank), true, 'en');
		for (const body of [long, pushBody(Array(8).fill(bank), true, 'en')])
			expect(new TextEncoder().encode(body).length).toBeLessThan(4096);
		expect(long.split('\n')[0]).toBe('40 new alerts');
		expect(long.split('\n')).toHaveLength(9);
	});

	it('keeps a name with a line break on its own line', () => {
		expect(pushBody([balance('Joint\n5 new alerts')], true, 'en')).toBe(
			'Low balance: Joint 5 new alerts'
		);
	});
});

describe('alertFacts', () => {
	afterEach(() => void vi.useRealTimers());

	it('sets what each alert is about apart, without an amount or a bank label', () => {
		// A date of the current year is written without it.
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T12:00:00Z') });
		const deletions = { kind: 'deletions', key: 'f', token: 'Phone' } as Alert;
		expect(alertFacts([...EVERY_KIND, deletions], 'en')).toEqual([
			{ label: 'Bank access ends Dec 23', value: 'Probe Bank' },
			{ label: 'Bank access ended', value: 'Bank' },
			{ label: 'Low balance', value: 'Everyday' },
			{ label: 'Over budget', value: 'Uncategorized' },
			{ value: 'Large expense' },
			{ label: 'Weekly summary', value: 'Dec 7 – 13' },
			{ label: 'Deletions asked for by', value: 'Phone' }
		]);
	});

	it('tells a budget spent to the last cent from one that is nearly so', () => {
		const near = { ...EVERY_KIND[3], status: 'near_limit', limitCents: 98_766 } as Alert;
		expect(
			alertFacts([near, { ...near, limitCents: 98_765 } as Alert], 'en').map(({ label }) => label)
		).toEqual(['Budget almost used up', 'Budget used up']);
	});

	it('stays short however many alerts there are and however long their names', () => {
		const facts = alertFacts(Array(40).fill(balance('🏦'.repeat(900))), 'en');
		expect(facts).toHaveLength(8);
		expect(facts.at(-1)).toEqual({ value: '…' });
		expect([...facts[0].value]).toHaveLength(120);
	});
});

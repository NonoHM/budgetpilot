import { describe, expect, it } from 'vitest';
import { rememberUnderlyingClient, underlyingClient, withPlainMoney } from './plainRows';

describe('underlyingClient', () => {
	it('gives the client under the extension, and one with no extension as it is', () => {
		const [base, extended, other] = [{ base: true }, { base: false }, { base: false }];
		rememberUnderlyingClient(extended, base);
		expect(underlyingClient(extended)).toBe(base);
		expect(underlyingClient(other)).toBe(other);
	});
});

describe('withPlainMoney', () => {
	it('turns every 64-bit amount into a number, nested ones too, and leaves the rest alone', () => {
		const date = new Date('2026-05-04T00:00:00.000Z');
		expect(
			withPlainMoney(
				[
					{
						id: 'a',
						date,
						amountCents: -1250n,
						category: null,
						splits: [{ amountCents: -1000n }, { amountCents: -250n }],
						account: { statementBalanceCents: 9n, openingBalanceCents: null }
					}
				],
				'Transaction'
			)
		).toEqual([
			{
				id: 'a',
				date,
				amountCents: -1250,
				category: null,
				splits: [{ amountCents: -1000 }, { amountCents: -250 }],
				account: { statementBalanceCents: 9, openingBalanceCents: null }
			}
		]);
	});

	it('refuses an amount a number cannot hold, naming the column, as the extension does', () => {
		expect(() => withPlainMoney([{ splits: [{ amountCents: 2n ** 60n }] }], 'Transaction')).toThrow(
			/Transaction\.splits\.0\.amountCents/
		);
	});
});

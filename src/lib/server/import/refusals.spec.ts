import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import { CSV_REFUSAL_CODES } from './refusals';
import { TRANSACTION_VALIDATION_CODES } from '$lib/domain/transaction';

const KEY = (code: string) => `import_refusal_${code.replaceAll('-', '_')}`;
const TX_KEY = (code: string) => `import_refusal_tx_${code.replaceAll('-', '_')}`;

describe('refusal catalogue coverage', () => {
	it('every code has a key in both locales, and the population is not empty', () => {
		expect.assertions(3);
		// The absolute figure: a run that checked nothing must not read as clean.
		// 36 here: 28 from the original vocabulary, `transaction-invalid` from the domain
		// conversion, the four file level codes (`file-too-large`, `file-empty`,
		// `too-many-rows`, `header-not-recognized`), `ambiguous-column-mapping` from the
		// alias table, `amount-sign-in-separate-column` for a file whose amounts are magnitudes
		// with the direction in a sibling column, `too-many-columns` for the bound the
		// designation screen needs, and `amount-split-across-columns` for a file whose money is
		// split across a debit and a credit column (#343).
		//
		// EXACT, not a floor. This was `toBeGreaterThanOrEqual(33)`, which is satisfied by a
		// tree that has DELETED a code and added two, and by any future count above 33: an
		// assertion with slack has a blind band the size of its slack. The count is knowable,
		// so every change to it should be deliberate enough to edit this line.
		// 40 since `mixed-date-order`: a date column that proves both a day-first and a
		// month-first reading, which no single reading of the file can satisfy (#433).
		// 41 since `control-character` (#652): a control character in a label, refused at parse
		// rather than silently stripped, because the guard that strips it (`sanitizeImportedText`)
		// has no refusal channel of its own.
		// 42 since `ambiguous-date-order` (#433): a registered profile's date column that proves
		// neither reading, asked about on the auto path rather than defaulted silently.
		// 44 since `multi-account-file` and `ambiguous-account-column` (#485): a discriminant
		// column PROVEN or merely EXHIBITING more than one account, refused or asked before any
		// row is written rather than reported after the fact.
		// 45 since `declared-currency-mismatch` (#600): a currency the file declares, contradicted by
		// the account it is filed into, refused before anything is written.
		// 46 since `date-out-of-range` (#758): a calendar date whose year no engine stores faithfully,
		// refused on its row.
		// 47 since `ambiguous-amount-sign` (#1207): an amount column with no minus sign, asked about
		// rather than read as income.
		// 48 since `amount-sign-against-column` (#1319): a negative Banque Populaire credit, refused.
		// 49 since `amount-sign-against-indicator` (#1323): signs and a direction column disagree.
		// 50 since `other-currency` (#1454): a row in another currency than the account's, listed.
		// 52 since `date-too-far-ahead` (#1565): a date more than a year in the future, refused on its row.
		expect(CSV_REFUSAL_CODES).toHaveLength(52);

		const missingFr = CSV_REFUSAL_CODES.filter((c) => !(KEY(c) in fr));
		const missingEn = CSV_REFUSAL_CODES.filter((c) => !(KEY(c) in en));

		expect(missingFr).toStrictEqual([]);
		expect(missingEn).toStrictEqual([]);
	});

	it('every TransactionValidationCode has an import_refusal_tx_ key in both locales', () => {
		expect.assertions(3);
		// The absolute figure: a run that checked nothing must not read as clean.
		expect(TRANSACTION_VALIDATION_CODES.length).toBeGreaterThanOrEqual(11);

		const missingFr = TRANSACTION_VALIDATION_CODES.filter((c) => !(TX_KEY(c) in fr));
		const missingEn = TRANSACTION_VALIDATION_CODES.filter((c) => !(TX_KEY(c) in en));

		expect(missingFr).toStrictEqual([]);
		expect(missingEn).toStrictEqual([]);
	});
});

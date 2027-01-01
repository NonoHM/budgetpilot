import { afterEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { accountAnswerFor, accountMemoryLabel, prefilledAccountId } from './accountHint';

/**
 * The mapping from a ranked resolution to what the row SAYS.
 *
 * Every case names the two states it separates. The sentences come from the catalogue rather than
 * being retyped: retyping a French literal here would assert something an English locale never
 * renders, and would put the test and the thing under test on one source.
 */
const OPTIONS = [
	{ id: 'a1', name: 'BP · Compte courant', discriminant: '4417', transactionCount: 128 },
	{ id: 'a2', name: 'Revolut · Perso', discriminant: null, transactionCount: 12 }
];

afterEach(() => vi.unstubAllEnvs());

describe('what the account row is given to say', () => {
	it('states the account when the FILE named it, and says where it read it', () => {
		// SEPARATES: « the file itself named the account » FROM « we remembered one ». The user must
		// be able to tell a fact read from their statement from a habit inferred from their history,
		// because only one of the two is evidence about THIS file.
		const answer = accountAnswerFor({ rank: 1, accountId: 'a1', fragment: '4417' }, OPTIONS, null);
		expect(answer.accountId).toBe('a1');
		expect(answer.hint).toBe(m.import_account_hint_from_file({ fragment: '4417' }));
	});

	it('says the file named the account when its account column did (rank 2, #1207)', () => {
		// SEPARATES: « the file's own account column named it » FROM « nothing known about this
		// format », which this rank used to say under an account the file had just supplied.
		const answer = accountAnswerFor({ rank: 2, accountId: 'a1' }, OPTIONS, null);
		expect(answer.accountId).toBe('a1');
		expect(answer.hint).toBe(m.import_account_hint_from_file_column());
	});

	it('states the account when MEMORY named it, with the figures behind the memory', () => {
		// SEPARATES: « the answer remembered for this identifier, stated with its figures » FROM « a
		// bare prefill ». The figures are what make the sentence checkable by the user: an answer
		// they can date is one they can disown.
		// The date arrives ALREADY FORMATTED, from the route that knows the negotiated locale, which
		// is the convention `replaces.namedAt` already follows on this screen. A domain module that
		// reached for an ambient locale is the failure `domain/money.ts` recorded: it passed every
		// gate and died at container startup.
		const answer = accountAnswerFor({ rank: 3, kind: 'remembered', accountId: 'a2' }, OPTIONS, {
			useCount: 3,
			rememberedLabel: '15 août'
		});
		expect(answer.accountId).toBe('a2');
		expect(answer.hint).toBe(m.import_account_hint_from_memory({ count: 3, date: '15 août' }));
	});

	it('says « 1 import », not « 1 imports », on the first re-import after an answer', () => {
		// SEPARATES: « the singular for the one answering import » FROM « the plural for every count
		// ». useCount starts at 1 (the answering import), so the first time the hint can ever show,
		// it shows this figure. Compared as a whole sentence: a substring would pass over « 1 imports ».
		const answer = accountAnswerFor({ rank: 3, kind: 'remembered', accountId: 'a2' }, OPTIONS, {
			useCount: 1,
			rememberedLabel: '15 août'
		});
		expect(answer.hint).toBe(m.import_account_hint_from_memory_one({ count: 1, date: '15 août' }));
		expect(answer.hint).not.toBe(m.import_account_hint_from_memory({ count: 1, date: '15 août' }));
	});

	it('formats the date in the locale it is handed, from the date the answer was given', () => {
		// SEPARATES: « the label is built from `rememberedAt` in the caller's locale » FROM « an
		// ambient locale or another date ». One definition for both hosts of the row.
		const label = accountMemoryLabel(
			{ useCount: 2, rememberedAt: '2026-08-15T12:00:00.000Z' },
			'fr'
		);
		expect(label).toStrictEqual({ useCount: 2, rememberedLabel: '15 août' });
		expect(accountMemoryLabel(null, 'fr')).toBeNull();
	});

	// #2025: Settings said another day for the same memory away from UTC.
	it.each(['America/Los_Angeles', 'Pacific/Auckland'])(
		'says the same day wherever it is written (%s)',
		(zone) => {
			vi.stubEnv('TZ', zone);
			expect(new Date().getTimezoneOffset()).not.toBe(0);
			for (const rememberedAt of ['2026-08-15T00:00:00.000Z', '2026-08-15T23:59:59.999Z']) {
				expect(accountMemoryLabel({ useCount: 1, rememberedAt }, 'fr')?.rememberedLabel).toBe(
					'15 août'
				);
			}
		}
	);

	it('says the file names no account when it carries no identifier (#1290)', () => {
		// SEPARATES: « this file names no account, so nothing can be remembered for it » FROM « first
		// time this format is seen ». The old sentence said the second on a second statement of a
		// remembered format, which read as the app having forgotten (#1290 blind test).
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'unknown', fileNamesAccount: false },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_no_identifier());
	});

	it('asks, even with one account, when the file names no account', () => {
		// SEPARATES: « one account, asked » FROM « one account, filled in ». A fill-in was tried in this
		// PR and withdrawn: a file whose identifier column has one blank cell reads as naming none
		// (#1252), so the only account would receive another account's statement (contradiction pass F1).
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'unknown', fileNamesAccount: false },
			[OPTIONS[0]],
			null
		);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_no_identifier());
	});

	it('prefills the only account, saying so, when the resolver found every column named (#1370)', () => {
		// SEPARATES: « the only-account prefill reaches the row » FROM « the row asks as for unknown ».
		// The resolver decides WHEN (an allow-list on columns, db-smoke); this asserts what the row says.
		const answer = accountAnswerFor({ rank: 3, kind: 'only', accountId: 'a1' }, [OPTIONS[0]], null);
		expect(answer.accountId).toBe('a1');
		expect(answer.hint).toBe(m.import_account_hint_only());
		expect(answer.aboutTheFile).toBe(false);
	});

	it('prefills the account the file name names, saying so (#1208)', () => {
		// SEPARATES: "one match prefills, labelled" FROM "the row asks as for unknown".
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'file-name', accountIds: ['a2'], columnsNamed: true },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBe('a2');
		expect(answer.hint).toBe(m.import_account_hint_file_name());
	});

	it('names the match without preselecting it when a column the app cannot name remains (#1208)', () => {
		// SEPARATES: #1370's allow-list holding for the name FROM a prefill over a masked column.
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'file-name', accountIds: ['a2'], columnsNamed: false },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_file_name_one({ account: 'Revolut · Perso' }));
	});

	it('preselects nothing when the file name matches two accounts (#1208, #1206)', () => {
		// SEPARATES: the forcing step FROM "the first match is preselected".
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'file-name', accountIds: ['a1', 'a2'], columnsNamed: true },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_file_name_several({ count: 2 }));
	});

	it('names the prefilled account for exactly the three prefill kinds (#1208)', () => {
		// SEPARATES: one predicate for "this resolution prefills" FROM a copy per screen that
		// forgets the new kind and drops the prefill or keeps it under a currency refusal.
		expect(prefilledAccountId({ rank: 3, kind: 'remembered', accountId: 'a1' })).toBe('a1');
		expect(prefilledAccountId({ rank: 3, kind: 'only', accountId: 'a1' })).toBe('a1');
		expect(
			prefilledAccountId({ rank: 3, kind: 'file-name', accountIds: ['a2'], columnsNamed: true })
		).toBe('a2');
		expect(
			prefilledAccountId({
				rank: 3,
				kind: 'file-name',
				accountIds: ['a1', 'a2'],
				columnsNamed: true
			})
		).toBeNull();
		expect(
			prefilledAccountId({ rank: 3, kind: 'file-name', accountIds: ['a2'], columnsNamed: false })
		).toBeNull();
		expect(prefilledAccountId({ rank: 1, accountId: 'a1', fragment: '4417' })).toBeNull();
		expect(prefilledAccountId({ rank: 2, accountId: 'a1' })).toBeNull();
		expect(prefilledAccountId({ rank: 3, kind: 'unknown', fileNamesAccount: false })).toBeNull();
	});

	it('prefills nothing when the only account is not among the options (#1370)', () => {
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'only', accountId: 'gone' },
			[OPTIONS[0]],
			null
		);
		expect(answer.accountId).toBeNull();
	});

	it('says none of the accounts has the number when the file names one no account holds (#1290)', () => {
		// SEPARATES: « the file names an account number no live account holds » FROM « the file names
		// none ». Not « first statement »: an archived holder makes that false (contradiction pass F3).
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'unknown', fileNamesAccount: true },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_new_identifier());
	});

	it('states no provenance for a remembered account whose figures did not arrive', () => {
		// SEPARATES: « remembered, figures shown » FROM « remembered, figures absent », where any
		// sentence about the format or the number would be false.
		const answer = accountAnswerFor(
			{ rank: 3, kind: 'remembered', accountId: 'a2' },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBe('a2');
		expect(answer.hint).toBeUndefined();
	});

	it('says the remembered account is gone when the memory is orphaned', () => {
		// SEPARATES: « the memory is empty » FROM « the memory points at an account that no longer
		// exists ». Reporting the second as the first tells the user their format was never seen,
		// which is false and leaves them expecting the prefill to return.
		const answer = accountAnswerFor({ rank: 3, kind: 'orphan' }, OPTIONS, null);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_orphan());
	});

	it('asks when the FILE itself carries more than one account', () => {
		// SEPARATES: « the file names several accounts » FROM « we know several accounts ». The first
		// is a fact about the statement in hand and the second about the user's history, and the
		// sentence that names the wrong one sends them looking in the wrong place.
		const answer = accountAnswerFor({ rank: 1, kind: 'multi-account' }, OPTIONS, null);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_multi_account());
	});

	it('does not prefill an account that is not on the list it was given', () => {
		// SEPARATES: « the prefill names an option the panel actually holds » FROM « it names an id
		// nothing can display ». The second draws a row with a chosen account and a panel with no
		// selection, and the user cannot tell what is filed where. Reachable: an account archived
		// between the resolution and the render is exactly this.
		const answer = accountAnswerFor(
			{ rank: 1, accountId: 'gone', fragment: '4417' },
			OPTIONS,
			null
		);
		expect(answer.accountId).toBeNull();
	});
	it('says the user has NO accounts at all rather than that the format is new', () => {
		// SEPARATES: « you have no accounts, create one » FROM « this is the first statement of this
		// format ». Both are true of a user whose picker is empty, and only the first is the fact
		// they can act on: the second sends them looking for a choice that does not exist. Spec Part
		// G, the empty-picker cell, which is the state Task 8 exists for.
		//
		// The clause is FIRST, ahead of every rank, and that ordering is the assertion: rank 1 here
		// reads a fragment out of the file and names an account nobody holds, so the ranked sentence
		// would describe evidence about a statement to a user who has nowhere to put any statement.
		const answer = accountAnswerFor({ rank: 1, accountId: 'gone', fragment: '4417' }, [], null);
		expect(answer.accountId).toBeNull();
		expect(answer.hint).toBe(m.import_account_hint_no_accounts());
	});
});

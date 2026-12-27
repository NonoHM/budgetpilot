import { describe, expect, it } from 'vitest';
import { buildCollisionRepost } from './collisionRepost';
import type { PendingDesignation } from './pendingDesignation.svelte';
import type { RoleAssignment } from '$lib/domain/columnDesignation';

/**
 * THE FIXTURE MAKES THE TWO VALUES DIFFER, which is the whole point.
 *
 * `view.hasHeaderRow` is what detection guessed and `result.hasHeaderRow` is what the user answered.
 * Every collision fixture in this repository kept both at `true`, so a mapping reading the wrong one
 * agreed with the right one and no test could see it.
 */
const ASSIGNMENT = { date: 0, label: 1, amount: 2, category: null } as unknown as RoleAssignment;

const PENDING = {
	file: new File(['a;b;c\n'], 'releve.csv'),
	view: {
		name: 'releve.csv',
		headers: ['a', 'b', 'c'],
		samples: [['1'], ['2'], ['3']],
		rowCount: 2,
		// DETECTION's guess, and `/import`'s action always sends this as `true`.
		detectedHeaderRow: true
	},
	initialAssignment: ASSIGNMENT,
	account: {
		options: [
			{
				id: 'account-chosen',
				name: 'BP · Compte courant',
				discriminant: '4417',
				transactionCount: 128
			}
		],
		resolution: { rank: 3 as const, kind: 'unknown' as const, fileNamesAccount: false },
		memory: null,
		// Nobody has chosen yet on the way IN. The repost is what fills it.
		chosenId: null
	},
	correction: {
		mappingId: 'mapping-1',
		batchId: 'batch-resolved',
		namedAt: '1 juillet 2026 à 10:59',
		replacedRows: 25,
		hasUserWork: false,
		lockedRows: 0
	}
} as unknown as PendingDesignation;

const ANSWER = {
	assignment: ASSIGNMENT,
	remember: true,
	// The USER's answer, and it disagrees.
	hasHeaderRow: false,
	deleteOldImport: true,
	currencyDeclined: false,
	accountId: 'account-chosen',
	// Unanswered on the way in, so each test states the reading it is about rather than inheriting
	// one. The default is the value that makes a dropped field invisible, so it is never the fixture.
	dateOrder: null as 'day-first' | 'month-first' | null
};

describe('buildCollisionRepost', () => {
	// THE DEFECT. Re-posting detection's guess ate the file's first line as a header, on a file the
	// user had just declared headerless.
	it('re-posts the answer the user gave, not the one detection guessed', () => {
		expect(buildCollisionRepost(PENDING, ANSWER).hasHeaderRow).toBe(false);
	});

	// And the view follows it, so DECLINING reopens the screen the way it was left rather than the
	// way it was guessed. Asserted separately: the two fields are read by different consumers, the
	// repost by the confirm and the view by the decline.
	it('hands the same answer to the view the decline reopens', () => {
		expect(buildCollisionRepost(PENDING, ANSWER).view.detectedHeaderRow).toBe(false);
	});

	/**
	 * #735. The reopened view DESCRIBES the file under that answer, not merely carries it: the
	 * facts for line 1 as data and the count with line 1 in it. Separates « the view was declared »
	 * from « the flag was rewritten over facts about the other reading », which is what rewriting
	 * `detectedHeaderRow` alone did: the screen reopened on « Importer 2 lignes » for three.
	 */
	it('reopens a view whose facts and count describe line 1 as data', () => {
		expect.assertions(2);
		const asData = {
			samples: [
				['a', '1'],
				['b', '2'],
				['c', '3']
			],
			firstRow: ['a', 'b', 'c'],
			previewRows: [['a', 'b', 'c']],
			coverage: [2, 2, 2],
			dateStates: ['no-dates', 'no-dates', 'no-dates'] as const,
			dateReadings: []
		};
		const pending = {
			...PENDING,
			view: { ...PENDING.view, otherHeaderRowFacts: asData }
		} as unknown as PendingDesignation;

		const view = buildCollisionRepost(pending, ANSWER).view;

		expect(view.samples).toStrictEqual(asData.samples);
		expect(view.rowCount).toBe(3);
	});

	// The consent travels because answering re-posts the run. Without it a correction imports beside
	// the import it came to replace, or deletes one the user had chosen to keep.
	it('carries the consent as answered, beside the server-resolved batch id', () => {
		const repost = buildCollisionRepost(PENDING, { ...ANSWER, deleteOldImport: false });

		expect(repost.correction?.deleteOldImport).toBe(false);
		expect(repost.correction?.batchId).toBe('batch-resolved');
	});

	// The account travels for the same reason the consent does: CONFIRMING re-posts the run, and the
	// designation action refuses a submission with no account. A repost that lost it would turn
	// « Importer quand même » into a refusal telling the user to choose an account, with no control
	// in front of them to choose one with.
	it('carries the account the user chose, on both legs of the dialog', () => {
		const repost = buildCollisionRepost(PENDING, ANSWER);

		expect(repost.accountId).toBe('account-chosen');
		// And the offer goes back carrying that choice, so DECLINING reopens the screen showing it
		// rather than re-deriving a prefill and overwriting the user's answer with the application's.
		expect(repost.account?.chosenId).toBe('account-chosen');
	});

	/**
	 * THE READING TRAVELS, and it travels for the same reason `hasHeaderRow` above does: answering
	 * the dialog re-posts the SAME run, so a reading dropped here imports the file under the
	 * application's default while the screen had just stated the user's answer. `row.date` is the
	 * second field of the deduplication key, so that is not one column's value: it is the identity
	 * of every row the file writes.
	 *
	 * The fixture makes the answer DISAGREE with the default, which is the whole point: a builder
	 * that dropped the field and one that hard-coded `day-first` are the same value on any fixture
	 * that answered day-first.
	 */
	it('re-posts the reading the user answered', () => {
		expect(buildCollisionRepost(PENDING, { ...ANSWER, dateOrder: 'month-first' }).dateOrder).toBe(
			'month-first'
		);
	});

	/**
	 * And null survives as null. Separates « the question was never answered » from « it was answered
	 * day-first », which produce the identical dates and must not be recorded as the same decision.
	 * A builder normalising the absent case to a reading would pass the test above.
	 */
	it('carries an unanswered question as unanswered', () => {
		expect(buildCollisionRepost(PENDING, { ...ANSWER, dateOrder: null }).dateOrder).toBeNull();
	});

	/**
	 * #1213: the decline survives the dialog, and so does its absence. Separates « No currency column
	 * was answered » from « nobody answered », which the door asks about from a dialog with no screen.
	 */
	it('carries a currency decline, and its absence', () => {
		expect(
			buildCollisionRepost(PENDING, { ...ANSWER, currencyDeclined: true }).currencyDeclined
		).toBe(true);
		expect(buildCollisionRepost(PENDING, ANSWER).currencyDeclined).toBe(false);
	});

	// #1207 pass B F1: the correction's remembered layers survive the dialog, or the reopened rows
	// lose their « Remembered » line while the save still stores the layer they were kept from.
	it('carries the remembered assignment and layers, and their absence', () => {
		const remembered = {
			mappingId: 'mapping-1',
			assignment: ASSIGNMENT,
			layers: { date: 'rule', label: 'member' },
			amountSign: null
		} as const;
		expect(buildCollisionRepost({ ...PENDING, remembered }, ANSWER).remembered).toEqual(remembered);
		expect(buildCollisionRepost(PENDING, ANSWER).remembered).toBeNull();
	});

	it('carries no correction when the run is not one', () => {
		const repost = buildCollisionRepost({ ...PENDING, correction: null }, ANSWER);

		expect(repost.correction).toBeNull();
	});
});

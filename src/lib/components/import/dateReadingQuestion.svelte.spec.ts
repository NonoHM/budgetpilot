import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import ColumnDesignationScreen from './ColumnDesignationScreen.svelte';
import { EMPTY_ASSIGNMENT, type RoleAssignment } from '$lib/domain/columnDesignation';

/**
 * # THE DATE READING QUESTION, AWAKE. #639, and the successor to `dateReadingQuestionAsleep`.
 *
 * The step was built in #637 and deliberately unreachable: nothing set `step` to `'reading'`, and a
 * gate file held that interim rather than three docstrings describing it. This file is what
 * replaces it, and it asserts the four things the gate asserted the absence of.
 *
 * ## What the answer actually decides, which is why the figures here are dates and not flags
 *
 * `row.date` is the second field of `contentFieldsOf`, joined into the hash stored under
 * `@@unique([userId, dedupeKeyHash])`. So the reading is the identity of every row the file writes,
 * not the value of one column. Measured on all three engines before the field was threaded: the
 * same file under two readings produces two disjoint sets of hashes and nothing collides.
 *
 * ## The two entry points, and why there are two rather than one
 *
 * Designating an ambiguous column DEFERS the close by exactly one question (plate 7b). That covers
 * a column the user has just chosen. It does not cover a column detection already filled in, whose
 * row reads `01/02/2026 → 1 février 2026 · Confirmer`: an imperative that opens a list of columns
 * is a false affordance, so tapping that row opens the question it names. Step 1 stays one tap away
 * through step 2's own foot TapLink, which exists for exactly this.
 *
 * ## WHY NO TEST IN THIS FILE COULD HAVE FOUND THE ONE-WAY DOOR, which a walk found instead
 *
 * Every test below that reaches step 2 reaches it from an UNANSWERED state, because that is the
 * state the question exists for and it is the obvious thing to set up. The defect lived one state
 * further on: once answered, `openPicker` sent the row to step 1 and re-choosing the same column
 * closed the sheet, so there was no route back to the reading at all. A value deciding how every
 * date in the file is read could be set once and never revised.
 *
 * The suite could not see it because the suite never went there. Each test arranged the state it
 * was about, asserted it, and stopped; nothing in a file organised that way asks what happens after
 * its own subject is satisfied. That is not a gap a stricter assertion closes, and it is the SECOND
 * time on this screen that opening the page found what the tests could not: the first was the live
 * region announcing « 1 sur 3 sur 3 », which every substring assertion accepted.
 *
 * **The habit both findings argue for: after a test proves a state is reachable, ask what the user
 * does NEXT from it, and write that.** The two tests at the end of this file are that question
 * answered for the reading, and they are the reason it is now a door rather than a latch.
 *
 * ## The answer is the ANSWER, never the applied reading
 *
 * `onSubmit` carries `null` until a human has chosen, and `decideDateOrder` consults an override
 * only where the column is ambiguous. Sending the applied reading instead would post `day-first`
 * for every proven column and every ISO file, which records a decision nobody took.
 */
const HEADERS = ['Date operation', 'Libelle', 'Montant'];

/** Column 0 ambiguous both ways: 03/04 is the first data row, 05/06 and 07/08 the samples. */
const FILE = {
	name: 'releve.csv',
	headers: HEADERS,
	samples: [
		['05/06/2026', '07/08/2026', '09/10/2026'],
		['CARREFOUR', 'SNCF', 'EDF'],
		['-12,90', '-45,00', '-83,10']
	],
	firstRow: ['03/04/2026', 'CARREFOUR', '-12,90'],
	rowCount: 132,
	detectedHeaderRow: true,
	dateStates: ['ambiguous', 'no-dates', 'no-dates'] as const,
	dateReadings: [
		{
			dayFirst: ['2026-04-03', '2026-06-05', '2026-08-07', '2026-10-09'],
			monthFirst: ['2026-03-04', '2026-05-06', '2026-07-08', '2026-09-10']
		},
		{ dayFirst: [null, null, null, null], monthFirst: [null, null, null, null] },
		{ dayFirst: [null, null, null, null], monthFirst: [null, null, null, null] }
	]
};

/** The same file with column 0 PROVING day-first. Nothing here is a question. */
const PROVEN = { ...FILE, dateStates: ['proven-day', 'no-dates', 'no-dates'] as const };

/**
 * A fourth column, `no-dates`, so the date role can MOVE without vacating another row. Three
 * columns cannot express that: every move lands on an occupied one and the vacated row is then the
 * thing under test rather than the reading.
 */
const FOUR_COLUMN = {
	...FILE,
	headers: [...HEADERS, 'Reference'],
	samples: [...FILE.samples, ['A1', 'B2', 'C3']],
	firstRow: [...FILE.firstRow, 'A1'],
	dateStates: ['ambiguous', 'no-dates', 'no-dates', 'no-dates'] as const,
	dateReadings: [
		...FILE.dateReadings,
		{ dayFirst: [null, null, null, null], monthFirst: [null, null, null, null] }
	]
};

/**
 * The same file with column 0 in ISO, whose FORMAT settles the reading (`proven-shape`): both
 * readings of every cell are the same date, and no day/month order exists to state.
 */
const ISO = {
	...FILE,
	samples: [['2026-06-05', '2026-08-07', '2026-10-09'], FILE.samples[1], FILE.samples[2]],
	firstRow: ['2026-04-03', 'CARREFOUR', '-12,90'],
	dateStates: ['proven-shape', 'no-dates', 'no-dates'] as const,
	dateReadings: [
		{
			dayFirst: ['2026-04-03', '2026-06-05', '2026-08-07', '2026-10-09'],
			monthFirst: ['2026-04-03', '2026-06-05', '2026-08-07', '2026-10-09']
		},
		FILE.dateReadings[1],
		FILE.dateReadings[2]
	]
};

const DATE_DESIGNATED: RoleAssignment = {
	date: 0,
	label: 1,
	amount: 2,
	category: null,
	currency: null
};

const ACCOUNTS = [
	{ id: 'account-1', name: 'BP · Compte courant', discriminant: '4417', transactionCount: 128 }
];

async function mount(props: Record<string, unknown> = {}) {
	return await render(ColumnDesignationScreen, {
		file: FILE,
		initialAssignment: EMPTY_ASSIGNMENT,
		accounts: ACCOUNTS,
		initialAccountId: 'account-1',
		announceDelayMs: 0,
		...props
	});
}

function cardOf(container: HTMLElement) {
	return container.querySelector('[data-testid="designation-card"]') as HTMLElement;
}

beforeEach(async () => {
	await page.viewport(390, 844);
});

describe('the date reading question can be answered', () => {
	/**
	 * THE INSTRUMENT IS ALIVE, in absolute figures, carried over from the gate this file replaces.
	 * Every presence assertion below is meaningless without it: a render that produced a partial
	 * screen fails here before anything else is reported.
	 */
	it('renders the screen it is asserting about', async () => {
		const { container } = await mount({ initialAssignment: DATE_DESIGNATED });

		const card = cardOf(container);
		expect(card).not.toBeNull();
		expect(card.getBoundingClientRect().height).toBe(373);
		const rows = card.querySelectorAll('button[aria-haspopup="listbox"]');
		expect(rows.length).toBe(4);
		expect(rows[0].getBoundingClientRect().height).toBe(86);
	});

	/**
	 * PLATE 7b. Separates « designating an ambiguous column closes the sheet » from « it defers the
	 * close by exactly one question ». The column is APPLIED either way, which is the half that
	 * must not change: the row asks, behind the open question, and states no reading (#1206).
	 */
	it('defers the close by one question when the designated column is ambiguous', async () => {
		const { container } = await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();

		await expect.element(page.getByText(m.import_datesheet_title())).toBeVisible();
		expect(cardOf(container).textContent).toContain('Jour ou mois en premier ? Choisir');
	});

	/**
	 * THE ONE THAT CARRIES THE BAR. Separates « the answer was recorded » from « the answer moved
	 * the dates the user is looking at ». `03/04/2026` read month-first is 4 March, and the absence
	 * of the day-first rendering is what makes this a change rather than an addition.
	 */
	it('moves the stated reading when the other reading is chosen', async () => {
		const { container } = await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();

		const card = cardOf(container);
		expect(card.textContent).toContain('4 mars 2026');
		expect(card.textContent).not.toContain('3 avril 2026');
		expect(page.getByText(m.import_datesheet_title()).elements().length).toBe(0);
	});

	/**
	 * Separates « the answer reaches the submitted payload » from « the answer changed the screen
	 * and nothing else », which is the exact state #639 measured: the screen said 4 March and the
	 * import stored 2026-04-03.
	 */
	it('carries the chosen reading out through onSubmit', async () => {
		const onSubmit = vi.fn();
		await mount({ onSubmit });

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		await page.getByRole('button', { name: /^Libell/ }).click();
		await page.getByRole('option', { name: /Libelle/ }).click();
		await page.getByRole('button', { name: /^Montant/ }).click();
		await page.getByRole('option', { name: /Montant/ }).click();
		await page.getByTestId('designation-primary').click();

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit.mock.calls[0][0]).toMatchObject({ dateOrder: 'month-first' });
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING. `null` and `day-first` are not the same payload: the server's
	 * `decideDateOrder` settles an ambiguous column with the default when nobody answered, and
	 * posting `day-first` there would record a decision no human took. Separates « unanswered » from
	 * « answered day-first », which produce the identical dates and must not produce the identical
	 * stored reading.
	 */
	it('carries null when the question was never answered', async () => {
		const onSubmit = vi.fn();
		await mount({ initialAssignment: DATE_DESIGNATED, onSubmit });

		await page.getByTestId('designation-primary').click();

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit.mock.calls[0][0]).toMatchObject({ dateOrder: null });
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING, second half. A column that PROVES its order was never asked
	 * about, so designating it must close exactly as every other role does. Deferring here would put
	 * a question in front of a user whose file has already answered it, and `decideDateOrder`
	 * discards any answer given.
	 */
	it('closes immediately on a column that proves its own order', async () => {
		const { container } = await render(ColumnDesignationScreen, {
			file: PROVEN,
			initialAssignment: EMPTY_ASSIGNMENT,
			accounts: ACCOUNTS,
			initialAccountId: 'account-1',
			announceDelayMs: 0
		});

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();

		expect(page.getByText(m.import_datesheet_title()).elements().length).toBe(0);
		expect(cardOf(container).textContent).toContain('3 avril 2026');
	});

	/**
	 * THE SECOND ENTRY POINT. Separates « the question is reachable only by re-designating » from
	 * « the row's own imperative opens it ». The row reads `· Confirmer` in this state, and the
	 * planted positive is that imperative: a render whose row said nothing could not report this.
	 */
	it('opens the question from a row whose reading is still unconfirmed', async () => {
		const { container } = await mount({ initialAssignment: DATE_DESIGNATED });

		expect(cardOf(container).textContent).toContain('Jour ou mois en premier ? Choisir');
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();

		await expect.element(page.getByText(m.import_datesheet_title())).toBeVisible();
	});

	/**
	 * Step 1 must stay reachable from step 2, or the second entry point above traps a user who
	 * wanted a different column. Separates « the foot TapLink re-asks step 1 » from « it closes the
	 * sheet », and the planted positive is the column list itself.
	 */
	it('re-asks the column question from the foot of the reading question', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('button', { name: m.import_datesheet_change_column() }).click();

		await expect.element(page.getByRole('option', { name: /Libell/ })).toBeVisible();
		expect(page.getByRole('option').elements().length).toBe(3);
		expect(page.getByText(m.import_datesheet_title()).elements().length).toBe(0);
	});

	/**
	 * AN ANSWER IS ABOUT ONE COLUMN. Separates « the answer applies to the column it was given
	 * about » from « it is carried to whatever column the date role holds », which would state a
	 * reading on a row whose column has no dates in it at all and post it to the parse.
	 *
	 * The fourth column is `no-dates`, so the move vacates nothing and the row's line 3 changes
	 * KIND. The planted positive is that line: the row must state « Aucune date dans cette colonne »
	 * afterwards, so a render that produced no line cannot report the absence of the reading.
	 */
	it('states no reading for a column the answer was not about', async () => {
		const { container } = await render(ColumnDesignationScreen, {
			file: FOUR_COLUMN,
			initialAssignment: DATE_DESIGNATED,
			initialDateOrder: 'month-first',
			accounts: ACCOUNTS,
			initialAccountId: 'account-1',
			announceDelayMs: 0
		});
		expect(cardOf(container).textContent).toContain('4 mars 2026');

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Reference/ }).click();

		const card = cardOf(container);
		expect(card.textContent).toContain(m.import_designate_date_reading_no_dates());
		expect(card.textContent).not.toContain('4 mars 2026');
		expect(card.textContent).not.toContain('3 avril 2026');
	});

	/**
	 * The same property through the SUBMITTED PAYLOAD, which is the half that decides stored data.
	 * Separates « the answer stopped being displayed » from « it stopped being posted »: the screen
	 * could perfectly well draw the new column's line and still send the old column's answer, and
	 * the parse would apply it to a column nobody was asked about.
	 */
	it('carries null once the designation moves off the column the answer was about', async () => {
		const onSubmit = vi.fn();
		await render(ColumnDesignationScreen, {
			file: FOUR_COLUMN,
			initialAssignment: DATE_DESIGNATED,
			initialDateOrder: 'month-first',
			accounts: ACCOUNTS,
			initialAccountId: 'account-1',
			announceDelayMs: 0,
			onSubmit
		});

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Reference/ }).click();
		await page.getByTestId('designation-primary').click();

		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit.mock.calls[0][0]).toMatchObject({ dateOrder: null });
	});

	/**
	 * AND THE DECISION IN THE OTHER DIRECTION, pinned rather than left to be rediscovered.
	 *
	 * Coming BACK to the column the answer was given about revives it, because the answer is about
	 * that column's own cells and those have not changed: the file is the same file. Re-asking there
	 * would be redundant entry for no new information. What must not revive is an answer applied to
	 * a DIFFERENT column, which is the test above.
	 *
	 * The planted positive is the imperative: it has to be absent, and the day-first rendering has
	 * to be absent with it, or « revived » and « reset to the default » would read the same.
	 */
	it('revives the answer when the designation comes back to its own column', async () => {
		const { container } = await render(ColumnDesignationScreen, {
			file: FOUR_COLUMN,
			initialAssignment: DATE_DESIGNATED,
			initialDateOrder: 'month-first',
			accounts: ACCOUNTS,
			initialAccountId: 'account-1',
			announceDelayMs: 0
		});

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Reference/ }).click();
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();

		const card = cardOf(container);
		expect(card.textContent).toContain('4 mars 2026');
		expect(card.textContent).not.toContain('3 avril 2026');
		expect(card.textContent).not.toContain('Choisir');
	});

	/**
	 * THE COLLISION DECLINE LEG. `hasHeaderRow` is carried on BOTH legs of the duplicate-statement
	 * dialog, and the reading is the same kind of value: declining must reopen this screen already
	 * showing the answer, or the user answers a question they have answered. WCAG 2.2 **3.3.7
	 * Redundant Entry**.
	 *
	 * Separates « the seeded answer is applied and stated as confirmed » from « the prop is accepted
	 * and ignored », and only the absence of the day-first rendering can tell those apart.
	 */
	it('opens already answered when a prior answer is handed back to it', async () => {
		const { container } = await mount({
			initialAssignment: DATE_DESIGNATED,
			initialDateOrder: 'month-first'
		});

		const card = cardOf(container);
		expect(card.textContent).toContain('4 mars 2026');
		expect(card.textContent).not.toContain('3 avril 2026');
		expect(card.textContent).not.toContain('Choisir');
	});
	/**
	 * MOVED FROM `dateReadingQuestionAsleep.svelte.spec.ts`, which this file replaces. It is not
	 * about the gate and outlives it: THE TWO HALVES OF LINE 3 DESCRIBE ONE CELL, or the line states
	 * a conversion of something else.
	 *
	 * `firstRow` is OPTIONAL on `DesignationFile`, and the ISO half is always index 0 of
	 * `dateReadings`, which is the first data row's cell by that field's contract. While the raw half
	 * was read through `sampleOf`, a payload with readings and no first row paired `samples[col][0]`'s
	 * raw value with `firstRow`'s conversion: a line that reads perfectly and states a conversion the
	 * import never made. This is the test that caught it, and it is #641's structural half.
	 *
	 * Separates « the pair is true by construction » from « the pair happens to agree because both
	 * production payloads set firstRow ». The fixture deliberately omits `firstRow`, which is the one
	 * shape that can tell them apart. The planted positive is the row itself: its 86 px are asserted,
	 * so a render that produced no row cannot report this absence.
	 */
	it('says nothing on line 3 when the payload carries readings but no first row', async () => {
		const { firstRow: _omitted, ...withoutFirstRow } = FILE;
		const { container } = await render(ColumnDesignationScreen, {
			file: withoutFirstRow,
			initialAssignment: DATE_DESIGNATED,
			accounts: ACCOUNTS,
			initialAccountId: 'account-1',
			announceDelayMs: 0
		});

		const row = container.querySelector(
			'[data-testid="designation-card"] button[aria-haspopup="listbox"]'
		) as HTMLElement;
		expect(row.getBoundingClientRect().height).toBe(86);
		// `samples[0][0]` is 05/06/2026 and `dateReadings[0].dayFirst[0]` is 2026-04-03. Pairing them
		// would print « 05/06/2026 -> 3 avril 2026 », which is the exact lie this separates.
		expect(row.textContent).not.toContain('3 avril 2026');
		expect(row.textContent).not.toContain('5 juin 2026');
	});

	/**
	 * ALSO MOVED, and it is the one that carried the bar while the question was asleep: the row
	 * states a reading, and the reading it states must be the one the parser will actually use, or
	 * the screen displays a date the import will not write.
	 *
	 * `DEFAULT_DATE_ORDER` is day-first, so an UNANSWERED `03/04/2026` must read as 3 April and never
	 * as 4 March. Asserting the absence of the month-first rendering as well as the presence of the
	 * day-first one is what separates « the row agrees with the parser » from « the row printed
	 * something ». It is the display half of « carries null » above, and both are needed: the payload
	 * could be null while the row drew the other reading.
	 */
	it('states no reading until a human has answered (#1206 forcing state)', async () => {
		const { container } = await mount({ initialAssignment: DATE_DESIGNATED });

		const card = cardOf(container);
		// The planted positive: the row asks, so an absent conversion is not an absent row.
		expect(card.textContent).toContain('Jour ou mois en premier ? Choisir');
		expect(card.textContent).not.toContain('3 avril 2026');
		expect(card.textContent).not.toContain('4 mars 2026');
	});

	/**
	 * Contradiction pass, 2026-11-29: an ambiguous column whose FIRST ROW is blank in the Date cell
	 * still asks. Line 3 used to reserve its slot empty there, so the one row that had to ask said
	 * nothing. Separates « the question is on line 3 » from « line 3 is blank ».
	 */
	it('asks on line 3 when the first row has no date cell', async () => {
		const { container } = await mount({
			file: {
				...FILE,
				firstRow: ['', 'CARREFOUR', '-12,90'],
				dateReadings: [
					{
						dayFirst: [null, '2026-06-05', '2026-08-07', '2026-10-09'],
						monthFirst: [null, '2026-05-06', '2026-07-08', '2026-09-10']
					},
					FILE.dateReadings[1],
					FILE.dateReadings[2]
				]
			},
			initialAssignment: DATE_DESIGNATED
		});

		expect(cardOf(container).textContent).toContain('Jour ou mois en premier ? Choisir');
	});

	/**
	 * #1206: no pre-selection on a decision whose wrong value looks right. Separates « the sheet
	 * opens with neither card marked » from « the day-first default is marked Current reading ».
	 */
	it('opens the question with no reading marked', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();

		const options = page.getByRole('option').elements();
		expect(options.length).toBe(2);
		expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'false']);
	});

	/**
	 * #1280: line 3 never repeats line 2's raw value. A proven column names the cell that proves it
	 * instead, which is the one thing line 2 cannot say. Separates « the proof is shown » from
	 * « the raw cell printed twice ».
	 */
	it('names the proving cell on a proven column, and prints the raw cell once', async () => {
		await mount({
			file: { ...PROVEN, dateEvidence: ['24/04/2026', null, null] },
			initialAssignment: DATE_DESIGNATED
		});
		const row = page.getByRole('button', { name: /^Date, colonne désignée/ }).element();

		expect(row.textContent).toContain('3 avril 2026 · prouvé par 24/04/2026');
		expect(row.textContent!.split('03/04/2026').length - 1).toBe(1);
	});

	it('prints the raw cell once on an answered column', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		const row = page.getByRole('button', { name: /^Date, colonne désignée/ }).element();

		expect(row.textContent).toContain('4 mars 2026');
		expect(row.textContent!.split('03/04/2026').length - 1).toBe(1);
	});
	/**
	 * THE TWO ANNOUNCEMENTS, ASSERTED AS WHOLE SENTENCES, because the defect they exist to stop is a
	 * MALFORMED one rather than a missing one.
	 *
	 * Found in a browser, not by a test: designating an ambiguous column announced
	 * « Date : zone_1. Ordre des dates a confirmer. 1 sur 3 sur 3. » The screen's `count` already
	 * carries the whole « 1 sur 3 » phrase, which is what the two shipped announcement keys expect,
	 * and plate 7i's four unwired keys were written as `{count} sur 3` against a bare number. Wiring
	 * one spliced the two conventions. All four were brought onto the shipped one.
	 *
	 * A `toContain` on a fragment would pass over the doubled tail, which is exactly why these
	 * compare the SENTENCE. Separates « the live region said something » from « it said something a
	 * person can read ».
	 */
	it('announces a whole sentence when the column defers the question', async () => {
		const { container } = await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await expect
			.element(page.getByTestId('designation-live'))
			.toHaveTextContent('Date : Date operation. Ordre des dates à confirmer. 1 sur 3.');
		// The planted positive: the question really is on screen, so this is not a sentence about a
		// gesture that did nothing.
		expect(container.querySelectorAll('[data-testid="reading-listbox"]').length).toBe(1);
	});

	/**
	 * The second gesture's own sentence. Separates « answering announced the reading » from
	 * « answering re-announced the designation », which is the sentence a reader would get if the
	 * choose path fell through to the generic branch.
	 */
	it('announces the reading, and the first row under it, when the question is answered', async () => {
		await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		await expect
			.element(page.getByTestId('designation-live'))
			.toHaveTextContent('Dates lues mois puis jour. Première ligne : 4 mars 2026.');
	});
	/**
	 * A USER MUST BE ABLE TO CHANGE THEIR MIND, and the walk is what found that they could not.
	 *
	 * Once the question was answered, `openPicker` sent the row to step 1 (correct: what that row
	 * then offers is the column) and re-choosing the SAME column closed the sheet instead of
	 * re-asking, because the deferral was gated on the question being unanswered. Between them there
	 * was no route back to the reading at all: the only way to reach it was to designate a different
	 * column and come back, which resets the answer. A one-way door on a value that decides how every
	 * date in the file is read.
	 *
	 * Separates « the reading can be changed » from « the reading can be set once ». The retained
	 * marker is asserted too, so this also covers the sheet reopening on the answer in force rather
	 * than on the default.
	 */
	it('re-asks the reading when the designated column is chosen again', async () => {
		await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		// Answered. Now the row offers the column, and the column offers the reading again.
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();

		await expect.element(page.getByText(m.import_datesheet_title())).toBeVisible();
		// The sheet reopens on the answer in force, not on the application default.
		const options = page.getByRole('option').elements();
		expect(options.length).toBe(2);
		expect(options[1].getAttribute('aria-selected')).toBe('true');
		expect(options[0].getAttribute('aria-selected')).toBe('false');
	});

	/**
	 * And the reading can then be changed BACK, which is the half that proves the route is a door
	 * rather than a second one-way trip. Separates « the sheet reopened » from « choosing there still
	 * applies ».
	 */
	it('applies a second answer given through that route', async () => {
		const { container } = await mount();

		await page.getByRole('button', { name: /^Date, aucune colonne/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		expect(cardOf(container).textContent).toContain('4 mars 2026');

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Date operation/ }).click();
		await page.getByRole('option', { name: /Jour puis mois/ }).click();

		const card = cardOf(container);
		expect(card.textContent).toContain('3 avril 2026');
		expect(card.textContent).not.toContain('4 mars 2026');
	});
});

/**
 * #645, walked as the issue measured it: the Date row's accessible name, read off the DOM, before
 * and after the reading is confirmed. Before this, answering took the reading OUT of the name
 * (« exemple 03/04/2026 ») while line 3 kept showing it, so the one user who cannot see line 3 lost
 * the answer the moment they gave it.
 */
describe('#645: the Date row names the reading in force once it is confirmed', () => {
	const NNBSP = String.fromCharCode(0x202f);
	const dateRow = () => page.getByRole('button', { name: /^Date, colonne désignée/ });

	it('separates answered from unconfirmed: the name keeps the reading, now with the first row', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });
		// #1206: the unanswered name states NO order, the same forcing state line 3 draws.
		expect(dateRow().element().getAttribute('aria-label')).toBe(
			`Date, colonne désignée${NNBSP}: Date operation, ordre des dates à choisir, non sélectionné`
		);

		await dateRow().click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();

		expect(dateRow().element().getAttribute('aria-label')).toBe(
			`Date, colonne désignée${NNBSP}: Date operation, dates lues mois puis jour, première ligne${NNBSP}: 4 mars 2026`
		);
	});

	it('separates a proven column from an answered one: the order the file proved is named, unasked', async () => {
		await mount({ file: PROVEN, initialAssignment: DATE_DESIGNATED });

		expect(dateRow().element().getAttribute('aria-label')).toBe(
			`Date, colonne désignée${NNBSP}: Date operation, dates lues jour puis mois, première ligne${NNBSP}: 3 avril 2026`
		);
	});

	it('separates an ISO column from a proven one: no day/month order is claimed for it', async () => {
		await mount({ file: ISO, initialAssignment: DATE_DESIGNATED });

		expect(dateRow().element().getAttribute('aria-label')).toBe(
			'Date, colonne désignée : Date operation, exemple 2026-04-03'
		);
	});
});

/**
 * #683, plate 7b: once the reading is ANSWERED, the Date row opens the column list, and the column
 * list's foot carries « Changer l'ordre des dates » back to the reading. Before this the key existed
 * in both catalogues and in no source file, and `openPicker`'s docstring claimed the link.
 *
 * The journey is the acceptance, per AGENTS.md: answer, reopen, change the answer through the link,
 * and observe the row and the submitted payload move. The route it takes is `chooseReading`, the
 * path #639 and #668 break-checked; the link adds no writer of the reading.
 */
describe('#683: the column list leads back to an answered reading', () => {
	const changeOrder = () =>
		page.getByRole('button', { name: m.import_designate_date_change_order() });

	it('separates an answer that can be revised from the column list from one that cannot', async () => {
		const onSubmit = vi.fn();
		const { container } = await mount({ initialAssignment: DATE_DESIGNATED, onSubmit });

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		expect(cardOf(container).textContent).toContain('4 mars 2026');

		// Answered: the row now opens the COLUMN list, and the link is the way back.
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await expect.element(page.getByRole('option', { name: /Libell/ })).toBeVisible();
		await changeOrder().click();

		await expect.element(page.getByText(m.import_datesheet_title())).toBeVisible();
		const options = page.getByRole('option').elements();
		expect(options).toHaveLength(2);
		// It reopens on the answer in force, not on the application default.
		expect(options[1].getAttribute('aria-selected')).toBe('true');

		await page.getByRole('option', { name: /Jour puis mois/ }).click();
		expect(cardOf(container).textContent).toContain('3 avril 2026');
		expect(cardOf(container).textContent).not.toContain('4 mars 2026');

		await page.getByTestId('designation-primary').click();
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit.mock.calls[0][0]).toMatchObject({ dateOrder: 'day-first' });
	});

	it('separates the anchored panel (1280) from the sheet: the link leads back there too', async () => {
		// The two widths mount two different `ColumnPicker`s, each with its own handlers, so a link
		// wired into one is not evidence about the other.
		await page.viewport(1280, 900);
		const { container } = await mount({ initialAssignment: DATE_DESIGNATED, wide: true });

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await expect.element(page.getByTestId('column-picker-panel')).toBeVisible();
		await changeOrder().click();
		await page.getByRole('option', { name: /Jour puis mois/ }).click();

		expect(cardOf(container).textContent).toContain('3 avril 2026');
		expect(cardOf(container).textContent).not.toContain('4 mars 2026');
	});

	it('separates an unanswered reading from an answered one: no link, the row itself asks', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('button', { name: m.import_datesheet_change_column() }).click();

		// The planted positive: this IS the column list, so an absent link is not an absent list.
		await expect.element(page.getByRole('option', { name: /Libell/ })).toBeVisible();
		expect(changeOrder().elements()).toHaveLength(0);
	});

	it('separates an answered column from one that proves its order: no link on a proof', async () => {
		await mount({ file: PROVEN, initialAssignment: DATE_DESIGNATED });

		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();

		await expect.element(page.getByRole('option', { name: /Libell/ })).toBeVisible();
		expect(changeOrder().elements()).toHaveLength(0);
	});

	it('separates the Date picker from any other role: no link under the Libelle list', async () => {
		await mount({ initialAssignment: DATE_DESIGNATED });
		await page.getByRole('button', { name: /^Date, colonne désignée/ }).click();
		await page.getByRole('option', { name: /Mois puis jour/ }).click();

		await page.getByRole('button', { name: /^Libell/ }).click();

		await expect.element(page.getByRole('option', { name: /Libell/ })).toBeVisible();
		expect(changeOrder().elements()).toHaveLength(0);
	});
});

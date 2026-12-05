import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ColumnDesignationScreen from './ColumnDesignationScreen.svelte';
import * as m from '$lib/paraglide/messages';
import {
	EMPTY_ASSIGNMENT,
	type DesignationFile,
	type RoleAssignment
} from '$lib/domain/columnDesignation';

/**
 * #1213: THE CURRENCY ROLE ON THE HEADERLESS SCREEN, as the screen hands it to its page.
 *
 * The door's half (ask, refuse, import) is `routes/import/headerlessCurrency.db-smoke.ts`. This is
 * the screen's: the row exists only while line 1 is data, detection's one column of codes is
 * prefilled so the member confirms it in one action, and « Aucune colonne devise » leaves the screen
 * as a decline rather than as « nobody answered », which the door would ask about again.
 */

const ROW = ['2026-06-01', 'CB A', '-10.00', 'USD'];

/** As `/import` sends it: line 1 guessed as headers, the headerless facts as the other answer. */
const FILE: DesignationFile = {
	name: 'releve.csv',
	headers: ROW,
	samples: [['2026-06-02'], ['CB B'], ['-20.00'], ['USD']],
	firstRow: ['2026-06-02', 'CB B', '-20.00', 'USD'],
	// Two data rows under the headers guess: the switch locks a file of one (`lockedReason`).
	rowCount: 2,
	detectedHeaderRow: true,
	// #1262: the detector reads data lines under a header row too.
	proposals: {
		designated: { ...EMPTY_ASSIGNMENT, currency: 3 },
		candidates: { date: [], label: [], amount: [], category: [], currency: [3] }
	},
	otherHeaderRowFacts: {
		samples: [['2026-06-01'], ['CB A'], ['-10.00'], ['USD']],
		firstRow: ROW,
		previewRows: undefined,
		coverage: undefined,
		dateStates: undefined,
		dateEvidence: undefined,
		dateReadings: undefined,
		proposals: {
			designated: { ...EMPTY_ASSIGNMENT, currency: 3 },
			candidates: { date: [], label: [], amount: [], category: [], currency: [3] }
		},
		amountSignStates: undefined
	}
};

const ASSIGNMENT: RoleAssignment = { ...EMPTY_ASSIGNMENT, date: 0, label: 1, amount: 2 };

async function open() {
	const submissions: Array<Record<string, unknown>> = [];
	await render(ColumnDesignationScreen, {
		file: FILE,
		initialAssignment: ASSIGNMENT,
		accounts: [{ id: 'account-1', name: 'Compte courant', discriminant: '', transactionCount: 0 }],
		initialAccountId: 'account-1',
		onSubmit: (result: Record<string, unknown>) => submissions.push(result)
	} as never);
	return submissions;
}

const currencyRow = () =>
	page.getByRole('button', { name: new RegExp(`^${m.import_columns_role_currency()},`) });

async function toggleHeaderRow() {
	await page
		.getByRole('button', { name: /^Date,/ })
		.first()
		.click();
	await page.getByRole('switch').first().click();
	await page.getByRole('button', { name: m.import_columns_picker_close() }).first().click();
}

async function submit() {
	await page
		.getByRole('button', { name: m.import_columns_submit_many({ count: 3 }) })
		.first()
		.click();
}

describe('#1213: the Currency role', () => {
	/** #1262: separates « offered with a header row, prefilled » from « headerless only ». */
	it('is offered and prefilled while line 1 is read as headers', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		const submissions = await open();
		await page
			.getByRole('button', { name: m.import_columns_submit_many({ count: 2 }) })
			.first()
			.click();
		expect(submissions[0]).toMatchObject({ hasHeaderRow: true, assignment: { currency: 3 } });
	});

	/** #1262: a designation with a currency column is never remembered, so no choice is offered. */
	it('offers no « Do not remember it » while a currency column is designated', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);
		await open();
		await expect.element(page.getByRole('button', { name: /^Date,/ }).first()).toBeVisible();
		expect(page.getByText(m.import_columns_remember_opt_out()).elements()).toHaveLength(0);
	});

	/**
	 * Separates « detection's column is prefilled and leaves as the designation » from « the row is
	 * drawn empty », which would make every press ask at the door.
	 */
	it('prefills the detected column once line 1 is data, and submits it', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);
		const submissions = await open();
		await toggleHeaderRow();
		await submit();
		expect(submissions).toHaveLength(1);
		expect(submissions[0]).toMatchObject({
			hasHeaderRow: false,
			assignment: { currency: 3 },
			currencyDeclined: false
		});
	});

	/** Separates « declined » from « nobody answered »: the door asks about the second. */
	it('« Aucune colonne devise » submits a decline', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		const submissions = await open();
		await toggleHeaderRow();
		await currencyRow().first().click();
		await page.getByRole('button', { name: m.import_columns_picker_no_currency() }).click();
		await submit();
		expect(submissions[0]).toMatchObject({
			assignment: { currency: null },
			currencyDeclined: true
		});
	});

	/**
	 * Code pass B: a REOPENED screen (duplicate dialog declined, rows-failed revisit) arrives already
	 * headerless with the member's earlier answer. A decline must come back as a decline: prefilling
	 * the detected column over it posted the reverse of what the member said.
	 */
	it('a reopened screen keeps a decline rather than prefilling over it', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		const submissions: Array<Record<string, unknown>> = [];
		await render(ColumnDesignationScreen, {
			file: {
				...FILE,
				...FILE.otherHeaderRowFacts,
				detectedHeaderRow: false,
				rowCount: 3,
				otherHeaderRowFacts: undefined
			},
			initialAssignment: ASSIGNMENT,
			initialCurrencyDeclined: true,
			accounts: [
				{ id: 'account-1', name: 'Compte courant', discriminant: '', transactionCount: 0 }
			],
			initialAccountId: 'account-1',
			onSubmit: (result: Record<string, unknown>) => submissions.push(result)
		} as never);
		await submit();
		expect(submissions[0]).toMatchObject({
			assignment: { currency: null },
			currencyDeclined: true
		});
	});

	/** #1262: a reopen read as headers keeps the member's currency column, now a visible row. */
	it('keeps a currency carried into a screen that reads line 1 as headers', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		const submissions: Array<Record<string, unknown>> = [];
		await render(ColumnDesignationScreen, {
			file: FILE,
			initialAssignment: { ...ASSIGNMENT, currency: 3 },
			accounts: [
				{ id: 'account-1', name: 'Compte courant', discriminant: '', transactionCount: 0 }
			],
			initialAccountId: 'account-1',
			onSubmit: (result: Record<string, unknown>) => submissions.push(result)
		} as never);
		await page
			.getByRole('button', { name: m.import_columns_submit_many({ count: 2 }) })
			.first()
			.click();
		expect(submissions[0]).toMatchObject({ assignment: { currency: 3 } });
	});

	/**
	 * Found by the #1213 walk: a declined Currency row printed Category's empty sentence, « None,
	 * transactions will arrive uncategorised », a false statement about the file. Compared whole.
	 */
	it('a declined Currency row says the account currency applies', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		await open();
		await toggleHeaderRow();
		await currencyRow().first().click();
		await page.getByRole('button', { name: m.import_columns_picker_no_currency() }).click();
		await expect
			.element(
				currencyRow().first().getByText(m.import_columns_row_currency_empty(), { exact: true })
			)
			.toBeVisible();
	});

	/** #1265 (1): a decline answers the question, so the row stops saying « 2 possible columns ». */
	it('a decline among two candidates says the account currency applies', async () => {
		expect.assertions(1);
		await page.viewport(1280, 900);
		await render(ColumnDesignationScreen, {
			file: {
				...FILE,
				proposals: {
					designated: EMPTY_ASSIGNMENT,
					candidates: { date: [], label: [], amount: [], category: [], currency: [1, 3] }
				}
			},
			initialAssignment: ASSIGNMENT,
			initialCurrencyDeclined: true,
			accounts: [
				{ id: 'account-1', name: 'Compte courant', discriminant: '', transactionCount: 0 }
			],
			initialAccountId: 'account-1'
		} as never);
		await expect
			.element(
				currencyRow().first().getByText(m.import_columns_row_currency_empty(), { exact: true })
			)
			.toBeVisible();
	});

	/**
	 * #1265 (2): the detected column held by Category, nobody answered: the next press asks, so the
	 * row must not say the account's currency applies. It reads « Choose a column ».
	 */
	it('an unanswered row whose column another role holds reads « Choose a column »', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);
		await render(ColumnDesignationScreen, {
			file: FILE,
			initialAssignment: { ...ASSIGNMENT, category: 3 },
			accounts: [
				{ id: 'account-1', name: 'Compte courant', discriminant: '', transactionCount: 0 }
			],
			initialAccountId: 'account-1'
		} as never);
		await expect
			.element(currencyRow().first().getByText(m.import_columns_row_empty(), { exact: true }))
			.toBeVisible();
		// Design critique: the badge stays, so the row agrees with the counter (« 0 of 3 »).
		await expect
			.element(currencyRow().first().getByText(m.import_columns_optional_badge()))
			.toBeVisible();
	});
});

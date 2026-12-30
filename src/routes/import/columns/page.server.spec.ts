import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { refusalLabel } from '$lib/i18n/refusalLabel';
import { resolveImportMaxRows } from '$lib/server/import/resourceBounds';

/**
 * The designation action's memorisation branch, which had NO server test of its own.
 *
 * `/import/columns/+page.server.ts` is where a user's four indices become a stored
 * correspondance, and until this file existed nothing asserted when that write happens. The
 * branch under test is the one a headerless file must not take: **a file whose first line is data
 * is designated every time and never memorised**, because the fingerprint is taken over the cells
 * of row 0 and for such a file row 0 changes with every statement.
 *
 * Measured rather than reasoned: the same headerless statement in June and in July produces
 * different digests, while a file whose header row is merely UNREADABLE produces identical ones.
 * A correspondance written here could never be found again — it would sit in a capped table
 * forever, counting against a limit whose only escape is deleting it by hand.
 *
 * Mocked at the store boundary, the same reasoning `/settings`' spec records: `store.db-smoke.ts`
 * already covers `saveColumnMapping`'s own guarantees against three real engines. What only this
 * level can show is WHETHER THE ROUTE CALLS IT.
 */

const store = vi.hoisted(() => ({
	saveColumnMapping: vi.fn(async () => ({ ok: true as const, id: 'mapping-1' })),
	readColumnMapping: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
	recordColumnMappingUse: vi.fn(async () => {})
}));

const persist = vi.hoisted(() => ({
	createImportBatch: vi.fn(async () => 'batch-1'),
	// D3: removes a batch a failed write filed nothing under. Its where clause is asserted against
	// real engines in `writeStep.db-smoke.ts`.
	deleteEmptyImportBatch: vi.fn(async () => true),
	/**
	 * The account the USER CHOSE, resolved once and used by both the collision check and the write.
	 *
	 * It replaced a name-based lookup that could return null for a bucket not yet created. There is
	 * no such case now: an account picked from the panel exists, so one shape serves both callers
	 * and they can no longer reason about two different accounts.
	 */
	resolveImportBucketAccountById: vi.fn(async () => ({
		accountId: 'account-1',
		currency: 'EUR',
		exponent: 2,
		providerAccountId: null,
		bankConnectionId: null
	})),
	// A REAL class, because the route branches on `instanceof` to tell the archived refusal from the
	// not-found one. A plain object here would make every refusal read as not-found and the archived
	// case would go untested while looking tested.
	ImportBucketAccountError: class ImportBucketAccountError extends Error {
		reason: 'not-found' | 'archived';
		constructor(reason: 'not-found' | 'archived') {
			super(reason);
			this.reason = reason;
		}
	},
	// The shape `persistImportedTransactions` actually returns. It used to be
	// `{ imported, duplicates, netWorthLinkStatus }` here, which is a shape the route has not read
	// for some time: every figure it takes off this value was `undefined` and no test noticed,
	// because none of them asserted a figure. The replace guard reads `importedRows`, so the drift
	// had to be closed before it could be tested at all.
	persistImportedTransactions: vi.fn(async () => ({
		importedRows: 4,
		duplicateRows: 0,
		importedDebitCents: 0,
		importedCreditCents: 0
	}))
}));

const collision = vi.hoisted(() => ({
	describeIncomingBatch: vi.fn(() => ({ rowCount: 4, from: null, to: null, amountCents: 0 })),
	findCollidingBatch: vi.fn(async () => null)
}));

const db = vi.hoisted(() => ({
	prisma: {
		// The limiter this door now consults. `count` returning 0 is the honest "not limited",
		// which is the state these tests assume; the thresholds are asserted in
		// `auth/rateLimit.spec.ts`.
		loginAttempt: {
			count: vi.fn(async () => 0),
			create: vi.fn(async () => ({})),
			deleteMany: vi.fn(async () => ({ count: 0 }))
		},
		categorizationRule: { findMany: vi.fn(async () => []) },
		/**
		 * The read behind the summary's « N lignes importées dans X ».
		 *
		 * Returns a REAL account shape rather than null, because null makes the line absent and an
		 * absent line is what every one of these tests would report if the read were broken. The
		 * name it returns is deliberately not the stored key: `displayAccountName` substitutes for
		 * the generic bucket, and a fixture named « Compte import CSV » here would make this fake
		 * decide which branch the projection takes.
		 */
		account: {
			findFirst: vi.fn(async () => ({
				name: 'Compte de test',
				nameKey: 'compte-de-test',
				source: 'csv',
				institution: null
			}))
		},
		importBatch: {
			findFirst: vi.fn(
				async (): Promise<{
					id: string;
					createdAt: Date;
					periodStart: Date | null;
					periodEnd: Date | null;
				} | null> => ({
					id: 'batch-old',
					createdAt: new Date('2026-06-30T10:00:00.000Z'),
					// The SAME days the fixture parses to, so the ordinary tests exercise the delete path.
					// Left null, the overlap check answers "unknown, do not withhold" and every test here
					// would pass without the route ever consulting the period — which is a mock deciding
					// the outcome rather than the code.
					periodStart: new Date('2026-06-01T00:00:00.000Z'),
					periodEnd: new Date('2026-06-07T00:00:00.000Z')
				})
			)
		},
		transaction: { count: vi.fn(async () => 0) }
	}
}));

// Answers the number of transactions it deleted, or null when the batch did not resolve (L4b-2).
const deleteBatch = vi.hoisted(() => ({
	deleteImportBatch: vi.fn(async (): Promise<number | null> => 0)
}));

vi.mock('$lib/server/import/mapping/store', () => store);
// `ImportWriteError` is the REAL class, for the reason `ImportBucketAccountError` above gives: the
// write step's classifier branches on `instanceof`, and a stand-in would make every failure read as
// an unrecognised one.
vi.mock('$lib/server/import/persist', async (importOriginal) => ({
	ImportWriteError: (await importOriginal<typeof import('$lib/server/import/persist')>())
		.ImportWriteError,
	...persist,
	// The write step asks for the batch WITH its creation instant (D3: a partial failure names the
	// import by it). Delegates to the `createImportBatch` mock so every test that sets that one keeps
	// governing the id; the instant is fixed.
	createImportBatchRow: async (input: unknown) => ({
		id: await (persist.createImportBatch as (input: unknown) => Promise<string>)(input),
		createdAt: new Date('2026-09-27T11:31:05.000Z')
	})
}));
vi.mock('$lib/server/import/collision', () => collision);
vi.mock('$lib/server/import/deleteBatch', () => deleteBatch);
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));
// The lock is asked of a real engine in `statementLock.db-smoke.ts`; here it only answers.
const lock = vi.hoisted(() => ({
	lockedRowsOf: vi.fn(async () => 0),
	lockedRowsByImport: vi.fn(async () => new Map<string, number>())
}));
vi.mock('$lib/server/accounts/statementLock', () => lock);
// The real writer, observed: #1211 asserts which answer about line 1 this door hands it.
vi.mock('$lib/server/import/accountMemory', async (importOriginal) => {
	const original = await importOriginal<typeof import('$lib/server/import/accountMemory')>();
	return { ...original, rememberAnsweredAccount: vi.fn(original.rememberAnsweredAccount) };
});
// Every line the route writes, captured instead of printed (L4b-2 reads `sensitive_delete`).
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
}));

const { actions } = await import('./+page.server');
const { rememberAnsweredAccount } = await import('$lib/server/import/accountMemory');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');

/** Four transactions, three columns, and NO title row. */
const HEADERLESS = [
	'2026-06-01,Mercerie Lafayette,-45.20',
	'2026-06-02,Pharmacie du Pont,-18.90',
	'2026-06-03,Salaire,2450.00',
	'2026-06-07,Fleuriste Bellevue,-31.00'
].join('\n');

const WITH_HEADER = `date,label,amount\n${HEADERLESS}`;

async function submit(csv: string, hasHeaderRow: boolean, extra: Record<string, string> = {}) {
	const form = new FormData();
	form.set('csvFile', new File([csv], 'releve.csv', { type: 'text/csv' }));
	form.set('remember', 'true');
	form.set('hasHeaderRow', String(hasHeaderRow));
	form.set('dateIndex', '0');
	form.set('labelIndex', '1');
	form.set('amountIndex', '2');
	// The account is now part of every designation, so the helper posts one. A submission without
	// it is a refusal, and that refusal has its own tests rather than being the default every other
	// test would silently exercise.
	form.set('accountId', 'account-1');
	for (const [key, value] of Object.entries(extra)) form.set(key, value);

	// Typed at the seam rather than cast per assertion: the action's declared return is a union of
	// every `fail()` shape and the success one, and narrowing it here keeps each test reading the
	// field it means.
	return (await actions.default({
		request: new Request('http://localhost/import/columns', { method: 'POST', body: form }),
		locals: { user: { id: 'user-a', email: 'a@example.test', role: 'USER' } },
		// This door is rate limited like the other two, so the action reads the caller's address.
		getClientAddress: () => '127.0.0.1'
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any)) as unknown as {
		status?: number;
		data?: {
			error?: string;
			keepDesignation?: boolean;
			writeFailure?: unknown;
			askAmountSign?: number;
		};
		replaced?: {
			kind: 'none' | 'deleted' | 'withheld' | 'withheldOtherPeriod';
			replacedAt?: string;
			replacedRows?: number;
			importedRows?: number;
			replacedPeriod?: { from: string | null; to: string | null };
		};
	};
}

describe('the designation action and a file with no header row', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.saveColumnMapping.mockResolvedValue({ ok: true as const, id: 'mapping-1' });
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-1',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
		persist.createImportBatch.mockResolvedValue('batch-1');
	});

	it('writes NO correspondance, even though the user asked to remember', async () => {
		expect.assertions(2);

		await submit(HEADERLESS, false);

		// `remember` was posted as `true`. The refusal to memorise is the route's decision about
		// the FILE, not the user's about the convenience.
		expect(store.saveColumnMapping).not.toHaveBeenCalled();
		expect(store.recordColumnMappingUse).not.toHaveBeenCalled();
	});

	it('still imports every row, the first one included', async () => {
		expect.assertions(2);

		await submit(HEADERLESS, false);

		expect(persist.persistImportedTransactions).toHaveBeenCalledTimes(1);
		// FOUR. The defect this closes imported three and said nothing about the fourth. The
		// transactions are found by SHAPE rather than by argument position, so the assertion
		// survives a signature change instead of silently reading `undefined`.
		const [input] = persist.persistImportedTransactions.mock.calls[0] as unknown as [
			{ transactions: Array<{ label: string }> }
		];
		expect(input.transactions.map((t) => t.label)).toEqual([
			'Mercerie Lafayette',
			'Pharmacie du Pont',
			'Salaire',
			'Fleuriste Bellevue'
		]);
	});

	/**
	 * The direction this change is NOT moving in.
	 *
	 * An ordinary file must go on being memorised, or the whole column-mapping path stops working
	 * and every statement asks again. Same submission, same indices, one flag different.
	 */
	it('still memorises a file that HAS a header row', async () => {
		expect.assertions(2);

		await submit(WITH_HEADER, true);

		expect(store.saveColumnMapping).toHaveBeenCalledTimes(1);
		expect(store.recordColumnMappingUse).toHaveBeenCalledTimes(1);
	});

	/**
	 * #1207 C2b, ASVS v5.0.0-8.3.1: the layer stored with each kept role is the server's own
	 * computation. Separates « detected, kept » (`rule`) from « the member chose another column »
	 * (`member`), and a layer the FORM posts from the one stored: `dateLayer=model` is ignored.
	 */
	it('stores the layer the server computed for each role, never one the form posts', async () => {
		expect.assertions(1);
		store.readColumnMapping.mockResolvedValueOnce(null);
		const csv = `date,label,amount,note\n${HEADERLESS.split('\n')
			.map((line) => `${line},x`)
			.join('\n')}`;

		await submit(csv, true, { labelIndex: '3', dateLayer: 'model', labelLayer: 'rule' });

		expect(store.saveColumnMapping.mock.calls[0]?.slice(3)).toEqual([
			{ dateLayer: 'rule', labelLayer: 'member', amountLayer: 'rule', categoryLayer: null },
			// #1294: no sign answer applied in these files, so none is kept.
			null
		]);
	});

	/**
	 * Separates « kept the remembered column » (its stored layer carried forward, `member` here
	 * although detection also designates it) from « detected » (`rule`).
	 */
	/**
	 * #1207 pass A finding 1, at the bar: on a remembered offer the screen withdraws detection
	 * (#352), so a member who moves a row onto the alias-named column sees no line there. The save
	 * must not store that choice as a `rule`. Separates « the member chose it on a screen with no
	 * detection » (member) from « detection proposed it » (rule).
	 */
	it('stores the member for a pick made on a remembered screen, even onto the alias column', async () => {
		expect.assertions(1);
		const columns = {
			matchBy: 'name',
			dateColumn: 'date',
			labelColumn: 'note',
			amountColumn: 'amount',
			categoryColumn: null,
			dateIndex: null,
			labelIndex: null,
			amountIndex: null,
			categoryIndex: null,
			columnCount: 4
		};
		const { layersKeyOf } = await import('$lib/server/import/mapping/layers');
		store.readColumnMapping.mockResolvedValueOnce({
			...columns,
			dateLayer: 'rule',
			labelLayer: 'member',
			amountLayer: 'rule',
			categoryLayer: null,
			layersKey: layersKeyOf({ ...columns, amountSign: null, amountSignAccountId: null })
		});
		const csv = `date,label,amount,note\n${HEADERLESS.split('\n')
			.map((line) => `${line},x`)
			.join('\n')}`;

		await submit(csv, true, { labelIndex: '1' });

		// No correction, so the screen drew blank rows: nothing is carried either (narrow pass).
		expect(store.saveColumnMapping.mock.calls[0]?.slice(3)).toEqual([
			{ dateLayer: 'member', labelLayer: 'member', amountLayer: 'member', categoryLayer: null },
			// #1294: no sign answer applied in these files, so none is kept.
			null
		]);
	});

	/**
	 * #1207 narrow pass: a recognised file whose correspondance is partial or lost opens on BLANK
	 * rows (detection withdrawn, no « Remembered » line). A column picked there is the member's, even
	 * when it is the one the old row named. Separates « drawn as remembered » from « picked again ».
	 */
	it('carries nothing from a remembered row the screen did not draw', async () => {
		expect.assertions(1);
		const columns = {
			matchBy: 'name',
			dateColumn: 'date',
			labelColumn: 'label',
			amountColumn: 'amount',
			categoryColumn: null,
			dateIndex: null,
			labelIndex: null,
			amountIndex: null,
			categoryIndex: null,
			columnCount: 3
		};
		// The key the store writes, through the production function: without it the layers read
		// unknown (#1207 F4), which the case below this one would then not separate.
		const { layersKeyOf } = await import('$lib/server/import/mapping/layers');
		store.readColumnMapping.mockResolvedValueOnce({
			...columns,
			dateLayer: null,
			labelLayer: 'member',
			amountLayer: 'rule',
			categoryLayer: null,
			layersKey: layersKeyOf({ ...columns, amountSign: null, amountSignAccountId: null })
		});

		await submit(WITH_HEADER, true);

		expect(store.saveColumnMapping.mock.calls[0]?.slice(3)).toEqual([
			{ dateLayer: 'member', labelLayer: 'member', amountLayer: 'member', categoryLayer: null },
			// #1294: no sign answer applied in these files, so none is kept.
			null
		]);
	});
});

/**
 * The replace, which is the wave's whole point, and the one guard that stands between it and a
 * silent loss of transactions.
 */
describe('a corrected import replaces the batch it was launched from', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.saveColumnMapping.mockResolvedValue({ ok: true as const, id: 'mapping-1' });
		// `importedRows` rather than the older `imported`, because the guard reads it. A mock whose
		// shape has drifted from the route reads as `undefined` and compares false against every
		// number, so the guard would be untestable and look correct.
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-1',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
		persist.createImportBatch.mockResolvedValue('batch-new');
		db.prisma.importBatch.findFirst.mockResolvedValue({
			id: 'batch-old',
			createdAt: new Date('2026-06-30T10:00:00.000Z'),
			periodStart: new Date('2026-06-01T00:00:00.000Z'),
			periodEnd: new Date('2026-06-07T00:00:00.000Z')
		});
		// Zero by default, so the ordinary tests below exercise the DELETE path rather than the
		// withholding one. The withholding tests set their own figure.
		db.prisma.transaction.count.mockResolvedValue(0);
		deleteBatch.deleteImportBatch.mockResolvedValue(0);
	});

	/**
	 * #1207 (owner ruling 2026-11-05: carry): a CORRECTION draws its rows as « Remembered », so a
	 * kept column carries the layer it was stored with, whether or not the old import is deleted
	 * (no `replaceBatchId` here, the case the second narrow pass found). The posted id is COMPARED
	 * with the row the server read under the member, never used to read one. Separates « correction
	 * of the row read » (carried) from « any remembered row » (the memorise block above).
	 */
	it('carries a remembered layer on a correction of the row it read', async () => {
		expect.assertions(1);
		const columns = {
			matchBy: 'name',
			dateColumn: 'date',
			labelColumn: 'label',
			amountColumn: 'amount',
			categoryColumn: null,
			dateIndex: null,
			labelIndex: null,
			amountIndex: null,
			categoryIndex: null,
			columnCount: 3
		};
		const { layersKeyOf } = await import('$lib/server/import/mapping/layers');
		store.readColumnMapping.mockResolvedValueOnce({
			id: 'mapping-kept',
			...columns,
			dateLayer: null,
			labelLayer: 'member',
			amountLayer: 'rule',
			categoryLayer: null,
			layersKey: layersKeyOf({ ...columns, amountSign: null, amountSignAccountId: null })
		});

		await submit(WITH_HEADER, true, { rememberedMappingId: 'mapping-kept' });

		expect(store.saveColumnMapping.mock.calls[0]?.slice(3)).toEqual([
			{ dateLayer: null, labelLayer: 'member', amountLayer: 'rule', categoryLayer: null },
			// #1294: no sign answer applied in these files, so none is kept.
			null
		]);
	});

	// Separates « the screen drew THIS row » from « any posted id » (break F2).
	it('carries nothing when the posted correspondance is not the row read', async () => {
		expect.assertions(1);
		const columns = {
			matchBy: 'name',
			dateColumn: 'date',
			labelColumn: 'label',
			amountColumn: 'amount',
			categoryColumn: null,
			dateIndex: null,
			labelIndex: null,
			amountIndex: null,
			categoryIndex: null,
			columnCount: 3
		};
		const { layersKeyOf } = await import('$lib/server/import/mapping/layers');
		store.readColumnMapping.mockResolvedValueOnce({
			id: 'mapping-kept',
			...columns,
			dateLayer: null,
			labelLayer: 'member',
			amountLayer: 'rule',
			categoryLayer: null,
			layersKey: layersKeyOf({ ...columns, amountSign: null, amountSignAccountId: null })
		});

		await submit(WITH_HEADER, true, { rememberedMappingId: 'mapping-other' });

		expect(store.saveColumnMapping.mock.calls[0]?.slice(3)).toEqual([
			{ dateLayer: 'member', labelLayer: 'member', amountLayer: 'member', categoryLayer: null },
			// #1294: no sign answer applied in these files, so none is kept.
			null
		]);
	});

	it('deletes the named batch AFTER the rows are written', async () => {
		expect.assertions(1);

		const order: string[] = [];
		persist.persistImportedTransactions.mockImplementationOnce(async () => {
			order.push('write');
			return {
				importedRows: 4,
				duplicateRows: 0,
				importedDebitCents: 0,
				importedCreditCents: 0
			};
		});
		deleteBatch.deleteImportBatch.mockImplementationOnce(async () => {
			order.push('delete');
			return 0;
		});

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		// The ordering IS the control, so it is asserted rather than assumed from reading the code.
		expect(order).toEqual(['write', 'delete']);
	});

	/**
	 * #1207 C2c-S1, final-code pass F1. The write is told which batch the consented replace will
	 * delete, so persist does not skip a new row as the mirror of a row about to be deleted.
	 * Separates « handed to the write » from « resolved and dropped », under which a correction of
	 * an unsigned statement lands nothing and then deletes the old rows: stored zero times.
	 */
	it('tells the write which batch the replace will delete', async () => {
		expect.assertions(1);
		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });
		expect(persist.persistImportedTransactions).toHaveBeenCalledWith(
			expect.objectContaining({ replacesBatchId: 'batch-old' })
		);
	});

	/**
	 * D3 (#662): the write itself failed, after two rows landed. Before, the throw left this action
	 * uncaught, so the delete below it never ran either, but the user met a bare 500 and the error
	 * page replaced the screen holding their designations. Now it is a sentence, and the ordering
	 * guarantee still has to hold on this branch: a correction whose write failed must not delete the
	 * import it was meant to replace.
	 */
	it('deletes NOTHING and names the rows saved when the write fails midway', async () => {
		expect.assertions(4);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { ImportWriteError } = await import('$lib/server/import/persist');
		persist.persistImportedTransactions.mockRejectedValueOnce(
			new ImportWriteError({ kind: 'failed', landedRows: 2 })
		);

		const result = await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
		expect(result.status).toBe(500);
		// The FAILURE travels, not a sentence: the page renders it with the history's formatter, in
		// the reader's time zone (D3). The instant is the new batch's, never the one being replaced.
		expect(result.data?.writeFailure).toEqual({
			kind: 'partly-saved',
			landedRows: 2,
			createdAt: '2026-09-27T11:31:05.000Z'
		});
		// The designations stay on screen: the repair is on `/imports`, not a new designation.
		expect(result.data?.keepDesignation).toBe(true);
	});

	/**
	 * D3: the recap says « utilisée N fois » about designations that WORKED. A run whose write
	 * failed is not one, so the use is counted only once the write succeeded. Separates « counted
	 * after the rows landed » from « counted before the write ».
	 */
	it('counts no use of the saved correspondance when the write fails', async () => {
		expect.assertions(2);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { ImportWriteError } = await import('$lib/server/import/persist');
		persist.persistImportedTransactions.mockRejectedValueOnce(
			new ImportWriteError({ kind: 'failed', landedRows: 0 })
		);

		const result = await submit(WITH_HEADER, true);

		// CALIBRATION: the write did fail, and the correspondance was saved (so a use was possible).
		expect(result.status).toBe(500);
		expect(store.recordColumnMappingUse).not.toHaveBeenCalled();
	});

	it('refuses an archive that is not a workbook with its own sentence, not « empty » (#595)', async () => {
		expect.assertions(2);
		const { strToU8, zipSync } = await import('fflate');
		const archive = zipSync({ 'notes.txt': strToU8('une archive, pas un classeur') });
		const form = new FormData();
		form.set(
			'csvFile',
			new File([archive as Uint8Array<ArrayBuffer>], 'releve.xlsx', {
				type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
			})
		);
		form.set('accountId', 'account-1');

		const result = (await actions.default({
			request: new Request('http://localhost/import/columns', { method: 'POST', body: form }),
			locals: { user: { id: 'user-a', email: 'a@example.test', role: 'USER' } },
			getClientAddress: () => '127.0.0.1'
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} as any)) as unknown as { status?: number; data?: { error?: string } };

		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(
			"Ce fichier .xlsx n'est pas un classeur lisible. Exportez-le de nouveau, ou en CSV."
		);
	});

	it('deletes NOTHING when the import is refused', async () => {
		expect.assertions(2);

		// A file whose every row is invalid under the posted designation. The worst outcome this
		// design can produce is the old rows destroyed and no new ones written, and the route
		// returns before any write on this path.
		const result = await submit('date,label,amount\nnot-a-date,,x', true, {
			replaceBatchId: 'batch-old'
		});

		expect(result.status).toBe(400);
		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
	});

	it('withholds the delete when the corrected run imports FEWER rows than the batch it replaces', async () => {
		expect.assertions(2);

		// The only case in this design where the repair destroys more than it repairs. The control
		// consented to REPLACE, not to replace with less, so consent is re-taken once the numbers
		// exist. Asserted on the delete not happening, never only on the returned figure: a version
		// that reports the loss and deletes anyway would pass a figure-only assertion.
		db.prisma.transaction.count.mockResolvedValue(30);
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 28,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});

		const result = await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
		expect(result.replaced).toEqual({
			kind: 'withheld',
			replacedAt: '2026-06-30T10:00:00.000Z',
			replacedRows: 30,
			importedRows: 28
		});
	});

	it('deletes when the corrected run imports the same number, which is the boundary', async () => {
		expect.assertions(2);

		// Tested ON the boundary: equal is the single value where "fewer" and "fewer or equal"
		// disagree, and it is the ordinary case of a correction that only moved a label column.
		db.prisma.transaction.count.mockResolvedValue(4);
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});

		const result = await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(deleteBatch.deleteImportBatch).toHaveBeenCalledWith('user-a', 'batch-old');
		expect(result.replaced).toEqual({ kind: 'deleted', replacedAt: '2026-06-30T10:00:00.000Z' });
	});

	// #187. Separates « refused before the write » from « refused after it », which would leave both
	// imports, and from a correspondance already saved by a run that was refused.
	it('writes nothing when a statement covers the replaced import and nothing unlocks it', async () => {
		lock.lockedRowsOf.mockResolvedValueOnce(3);

		const refusal = await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(refusal).toMatchObject({
			status: 409,
			data: { replaceLockedRows: 3, keepDesignation: true }
		});
		expect(store.saveColumnMapping).not.toHaveBeenCalled();
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
	});

	it('replaces the covered import once it is unlocked', async () => {
		lock.lockedRowsOf.mockResolvedValueOnce(3);
		db.prisma.transaction.count.mockResolvedValue(4);
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old', unlock: '1' });

		expect(deleteBatch.deleteImportBatch).toHaveBeenCalledWith('user-a', 'batch-old');
	});

	it('withholds the delete when the file handed back covers another period', async () => {
		expect.assertions(2);

		// THE WRONG STATEMENT. `correctionMatchesFile` on `/import` compares the header SHAPE, and two
		// statements from one bank have identical headers by construction, so it passes on precisely
		// the file that must not be accepted. Walked in a browser before this guard existed: correcting
		// a July import with June's file deleted July and left two copies of June, with the summary
		// reporting the deletion as a success.
		//
		// The counts are left EQUAL, which is what makes this test about the period rather than about
		// the fewer-rows guard: 4 imported against 4 replaced, so that guard cannot fire and this one
		// is the only thing standing between the user and the loss.
		db.prisma.transaction.count.mockResolvedValue(4);
		db.prisma.importBatch.findFirst.mockResolvedValue({
			id: 'batch-old',
			createdAt: new Date('2026-06-30T10:00:00.000Z'),
			periodStart: new Date('2026-07-01T00:00:00.000Z'),
			periodEnd: new Date('2026-07-31T00:00:00.000Z')
		});

		const result = await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		// Asserted on the delete not happening, never only on the returned figure: a version that
		// reports the mismatch and deletes anyway would pass a figure-only assertion.
		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
		expect(result.replaced).toEqual({
			kind: 'withheldOtherPeriod',
			replacedAt: '2026-06-30T10:00:00.000Z',
			replacedPeriod: { from: '2026-07-01T00:00:00.000Z', to: '2026-07-31T00:00:00.000Z' }
		});
	});

	it('deletes when the periods merely touch, which is the boundary', async () => {
		expect.assertions(1);

		// The single day where `<=` and `<` disagree. The fixture parses to 1–7 June, so a batch ending
		// on 1 June shares exactly one day with it. `periodOverlap.spec.ts` tests the function on this
		// boundary; this asserts the ROUTE is asking it, and asking it the right way round.
		db.prisma.importBatch.findFirst.mockResolvedValue({
			id: 'batch-old',
			createdAt: new Date('2026-06-30T10:00:00.000Z'),
			periodStart: new Date('2026-05-01T00:00:00.000Z'),
			periodEnd: new Date('2026-06-01T00:00:00.000Z')
		});

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(deleteBatch.deleteImportBatch).toHaveBeenCalledWith('user-a', 'batch-old');
	});

	it('deletes an undated batch rather than withholding on what it cannot know', async () => {
		expect.assertions(1);

		// The direction this guard must not take. A batch with no recorded period holds no dated
		// transaction, so the delete destroys nothing, and withholding there would cost the user the
		// thirteen-step tail to protect an empty batch. The collision check makes the same call on the
		// same input for the same reason: this mechanism only speaks when it is certain.
		db.prisma.importBatch.findFirst.mockResolvedValue({
			id: 'batch-old',
			createdAt: new Date('2026-06-30T10:00:00.000Z'),
			periodStart: null,
			periodEnd: null
		});

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(deleteBatch.deleteImportBatch).toHaveBeenCalledWith('user-a', 'batch-old');
	});

	it('counts the replaced batch live rather than reading its importedRows column', async () => {
		expect.assertions(1);

		// A fact about the past against a verdict on the present. If the user has deleted rows by
		// hand since that import, `importedRows` overstates what the delete will destroy, and the
		// guard would pass while real rows died.
		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(db.prisma.transaction.count).toHaveBeenCalledWith({
			where: { userId: 'user-a', importBatchId: 'batch-old' }
		});
	});

	it('resolves the posted batch id against this user before it can decide a delete', async () => {
		expect.assertions(2);

		// The id crossed a navigation in the browser's memory, so it is an input. Another user's
		// batch resolves to null and nothing downstream runs.
		db.prisma.importBatch.findFirst.mockResolvedValue(null);

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-of-user-b' });

		// The WHERE clause and nothing else, which is what this test is named for and the reason it was
		// written: the plan's own tenancy test cannot fail, because it mocks this call to return null
		// and the mock therefore decides the outcome. Dropping `userId` from the production query
		// leaves that one green and reddens this one.
		//
		// Narrowed from asserting the whole call, which also pinned `select`. That coupling made the
		// one test standing between this route and an IDOR redden whenever a field was added to the
		// selection — twice now — and a test that cries wolf on unrelated changes is a test somebody
		// eventually edits without reading. `select` is not a security property and has its own
		// coverage in the period tests above, which fail outright if the period stops being selected.
		expect(db.prisma.importBatch.findFirst).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: 'batch-of-user-b', userId: 'user-a' } })
		);
		expect(deleteBatch.deleteImportBatch).not.toHaveBeenCalled();
	});

	it('excludes the replaced batch from the collision search', async () => {
		expect.assertions(1);

		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });

		expect(collision.findCollidingBatch).toHaveBeenCalledWith('user-a', expect.anything(), {
			excludeBatchId: 'batch-old'
		});
	});

	it('does not exclude anything when the run is not a correction', async () => {
		expect.assertions(1);

		// The direction this change is not moving in. The guard fired on the observed defect from a
		// run that carried no correction at all, and it has to go on doing that.
		await submit(WITH_HEADER, true);

		expect(collision.findCollidingBatch).toHaveBeenCalledWith('user-a', expect.anything(), {});
	});

	// L4b-2 (#250): the replace writes `sensitive_delete` with the bucket of the transactions the
	// delete reports removing, and a withheld replace writes none.
	const deletes = () =>
		logWriter.log.mock.calls
			.map(([line]) => line as { event: string; attributes: Record<string, unknown> })
			.filter((line) => line.event === 'sensitive_delete');

	it('L4b-2: a replace writes one sensitive_delete import_replace with the deleted bucket', async () => {
		logWriter.log.mockClear();
		db.prisma.transaction.count.mockResolvedValue(4);
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		deleteBatch.deleteImportBatch.mockResolvedValue(4);
		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });
		expect(deletes()).toEqual([
			{
				event: 'sensitive_delete',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
					'budgetpilot.data.operation': 'import_replace',
					'budgetpilot.data.scope': 'import',
					'budgetpilot.data.transactions_deleted': '2-9'
				}
			}
		]);
	});

	// #187: the unlock is logged with the delete it allowed, and with no other.
	it.each([
		['covered rows deleted', 3, 4, ['unlock_reconciled']],
		['no covered row', 0, 4, []],
		['the delete withheld', 3, 1, []]
	])(
		'logs the unlock only for a delete it allowed: %s',
		async (_case, locked, imported, logged) => {
			logWriter.log.mockClear();
			lock.lockedRowsOf.mockResolvedValueOnce(locked);
			db.prisma.transaction.count.mockResolvedValue(4);
			persist.persistImportedTransactions.mockResolvedValue({
				importedRows: imported,
				duplicateRows: 0,
				importedDebitCents: 0,
				importedCreditCents: 0
			});

			await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old', unlock: '1' });

			expect(
				logWriter.log.mock.calls
					.map(([line]) => line.attributes?.['budgetpilot.data.operation'])
					.filter((operation) => operation === 'unlock_reconciled')
			).toEqual(logged);
		}
	);

	// Green today; red if the line is written on the withheld branch, where nothing was deleted.
	it('L4b-2: a withheld replace writes none', async () => {
		logWriter.log.mockClear();
		db.prisma.transaction.count.mockResolvedValue(30);
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 28,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		await submit(WITH_HEADER, true, { replaceBatchId: 'batch-old' });
		expect(deletes()).toEqual([]);
	});
});

describe('the account a statement is filed into, and the five ways the id can be wrong', () => {
	/**
	 * THE 5XX STANDARD, WHICH IS ALREADY SET AND MUST NOT REGRESS.
	 *
	 * The last audit drove 49 form actions through two hostile passes with ZERO server errors.
	 * `accountId` is the first client-supplied object reference this route has ever accepted, so it
	 * is the first new way to try to break that, and every one of the five wrong answers below has
	 * to come back as something the user can read and act on.
	 *
	 * The refusal says what to DO, not what went wrong. « Choisissez le compte de ce relevé avant
	 * d'importer » rather than « accountId invalide », which names a field the user never saw and
	 * leaves them nothing to do about it.
	 *
	 * WHAT THIS FILE CAN AND CANNOT PROVE. The resolver is mocked here, so the four not-found cases
	 * necessarily collapse into one behaviour: this asserts what the ROUTE does with a refusal.
	 * That the four are genuinely refused, and refused INDISTINGUISHABLY, is asserted against a real
	 * engine in `resolveByChosenId.db-smoke.ts`, because a fake decides what `findFirst` returns and
	 * « the query was scoped by userId » and « the fake had nothing to return » are the same green.
	 */
	beforeEach(() => {
		vi.clearAllMocks();
		store.saveColumnMapping.mockResolvedValue({ ok: true as const, id: 'mapping-1' });
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 4,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		persist.createImportBatch.mockResolvedValue('batch-1');
	});

	const NOT_FOUND = ['not-a-cuid', '', 'clbogus000000000000000000', 'another-users-account-id'];

	it.each(NOT_FOUND)(
		'refuses accountId %j with a readable 400 and never a server error',
		async (accountId) => {
			// SEPARATES: « the route refused and said what to do » FROM « the route threw and the
			// user got a 500 ». A throw is also a refusal from the attacker's side and is useless
			// from the user's, which is why the status is asserted and not merely the absence of a
			// success.
			expect.assertions(4);
			persist.resolveImportBucketAccountById.mockRejectedValue(
				new persist.ImportBucketAccountError('not-found')
			);
			const result = await submit(WITH_HEADER, true, { accountId });
			expect(result.status).toBe(400);
			expect(result.status).toBeLessThan(500);
			expect(result.data?.error).toBe(m.import_account_error_required());
			// The designations survive the refusal: the user is being asked which account, not
			// asked to designate the columns again.
			expect(result.data?.keepDesignation).toBe(true);
		}
	);

	it('refuses an ARCHIVED account of the user’s own with its OWN sentence', async () => {
		// SEPARATES: « the refusal names what to do about an archived account » FROM « every refusal
		// says the same thing ». They own this one, so telling them it is archived discloses nothing
		// and is the only version that explains why a valid choice was rejected. Sending them back
		// to a panel that does not contain it, with no reason, is the alternative.
		expect.assertions(3);
		persist.resolveImportBucketAccountById.mockRejectedValue(
			new persist.ImportBucketAccountError('archived')
		);
		const result = await submit(WITH_HEADER, true, { accountId: 'archived-account' });
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(m.import_account_error_archived());
		expect(result.data?.error).not.toBe(m.import_account_error_required());
	});

	it('writes NOTHING on the way to refusing', async () => {
		// SEPARATES: « the refusal happened before any write » FROM « a batch was created and then
		// the request failed ». A refusal that leaves a batch behind is only a refusal from the
		// caller's side, and it is the shape that makes an abandoned run cost the user a row.
		expect.assertions(2);
		persist.resolveImportBucketAccountById.mockRejectedValue(
			new persist.ImportBucketAccountError('not-found')
		);
		await submit(WITH_HEADER, true, { accountId: 'nope' });
		expect(persist.createImportBatch).not.toHaveBeenCalled();
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	it('files the statement into the account the user chose', async () => {
		// The calibration the four refusals above need: without it they are equally explained by a
		// route that refuses everything. SEPARATES « the chosen id reaches the write » FROM « the
		// route ignores it and writes somewhere else ».
		expect.assertions(2);
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-chosen',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
		await submit(WITH_HEADER, true, { accountId: 'account-chosen' });
		expect(persist.resolveImportBucketAccountById).toHaveBeenCalledWith({
			userId: 'user-a',
			accountId: 'account-chosen'
		});
		expect(persist.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ accountId: 'account-chosen' })
		);
	});
});

/**
 * THE READING THE USER ANSWERED, AND WHETHER IT REACHES THE PARSE. #639.
 *
 * ## Why the dates and not a flag
 *
 * The defect this closes is not « an option was dropped ». It is that a user who answered « Mois
 * puis jour » read `4 mars 2026` on the designation row, pressed Importer, and the import stored
 * `2026-04-03`. So every test below asserts the DATES that reached the write, read off
 * `persistImportedTransactions`' own argument, because that is the value a user's money is filed
 * under. A test asserting that the action forwarded a string would pass over a parser that ignored
 * it.
 *
 * `createImportBatch` is asserted beside it: the stored `ImportBatch.dateOrder` is the only record
 * of how a file was read, and a parse that applied one reading while the batch recorded another is
 * a false displayed figure on `/imports`.
 *
 * ## The four tests in the direction this is NOT going
 *
 * An override that could outrank the file's own proof would be worse than no override: a column
 * containing `24/06/2026` PROVES day-first, and honouring an answer there refuses that row loudly
 * and moves every ambiguous row beside it by up to eleven months. `decideDateOrder` holds that
 * precedence and these assert it through the door rather than restating it.
 */
const AMBIGUOUS_OPAQUE = [
	'zone_1,zone_2,zone_3',
	'01/02/2026,Abonnement Fibre Doriane,-39.90',
	'03/02/2026,Primeur Sainte Anne,-17.45',
	'05/02/2026,Remboursement Teleconsultation,49.00'
].join('\n');

/** 24 cannot be a month, so this column PROVES day-first. No answer can outrank a proof. */
const PROVES_DAY_FIRST = [
	'zone_1,zone_2,zone_3',
	'24/06/2026,Abonnement Fibre Doriane,-39.90',
	'01/02/2026,Primeur Sainte Anne,-17.45'
].join('\n');

/** Both readings proved, in one column. Refused, and an answer cannot rescue it. */
const MIXED = [
	'zone_1,zone_2,zone_3',
	'24/06/2026,Abonnement Fibre Doriane,-39.90',
	'06/24/2026,Primeur Sainte Anne,-17.45'
].join('\n');

/** No cell carries the ambiguous grammar, so neither reading can change any parse. */
const ISO_ONLY = [
	'zone_1,zone_2,zone_3',
	'2026-02-01,Abonnement Fibre Doriane,-39.90',
	'2026-02-03,Primeur Sainte Anne,-17.45'
].join('\n');

/** Two card payments written as magnitudes, dates proven day-first: only the sign is open. */
const UNSIGNED_OPAQUE = [
	'zone_1,zone_2,zone_3',
	'24/06/2026,Primeur Sainte Anne,17.45',
	'22/06/2026,Abonnement Fibre Doriane,39.90'
].join('\n');

function typesWritten(): string[] {
	const [input] = persist.persistImportedTransactions.mock.calls[0] as unknown as [
		{ transactions: Array<{ metadata: { type: string } }> }
	];
	return input.transactions.map((transaction) => transaction.metadata.type);
}

function datesWritten(): string[] {
	const [input] = persist.persistImportedTransactions.mock.calls[0] as unknown as [
		{ transactions: Array<{ date: string }> }
	];
	return input.transactions.map((transaction) => transaction.date);
}

describe('the reading the user answered decides how the file is read', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.saveColumnMapping.mockResolvedValue({ ok: true as const, id: 'mapping-1' });
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 3,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-1',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
		persist.createImportBatch.mockResolvedValue('batch-1');
	});

	/**
	 * #1200, THE RULING: the server refuses an unanswered ambiguous column. This door used to pass
	 * `dateOrderPromptedClientSide: true` and trust the screen to have asked, and two doors on the
	 * screen post no answer (a designated row arriving seeded, and Escape on the reading step), so
	 * the file was stored day-first with nothing said. Separates « refused, the designation kept,
	 * the sentence naming the confirmation » from « stored under the default ». The sentence is
	 * compared whole: the generic no-valid-rows sentence is also a 400 with `keepDesignation`.
	 */
	it('refuses an unanswered ambiguous column and writes nothing', async () => {
		expect.assertions(5);
		const result = await submit(AMBIGUOUS_OPAQUE, true);
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(m.import_error_ambiguous_date_order());
		expect(result.data?.keepDesignation).toBe(true);
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	/**
	 * THE ONE THAT CARRIES THE BAR. Separates « the answer reached the parse » from « the answer
	 * was accepted and discarded », and the two are the same green on any assertion weaker than
	 * the dates themselves.
	 */
	it('reads the column month-first when that is what the user answered', async () => {
		expect.assertions(2);
		await submit(AMBIGUOUS_OPAQUE, true, { dateOrder: 'month-first' });
		expect(datesWritten()).toEqual(['2026-01-02', '2026-03-02', '2026-05-02']);
		expect(persist.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ dateOrder: 'month-first' })
		);
	});

	/**
	 * Separates « day-first was answered » from « no answer arrived », which produce the identical
	 * dates. Only the STORED reading can tell them apart, and it has to, because the disclosure on
	 * `/imports` states what the import applied.
	 */
	it('reads the column day-first when that is what the user answered', async () => {
		expect.assertions(2);
		await submit(AMBIGUOUS_OPAQUE, true, { dateOrder: 'day-first' });
		expect(datesWritten()).toEqual(['2026-02-01', '2026-02-03', '2026-02-05']);
		expect(persist.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ dateOrder: 'day-first' })
		);
	});

	/**
	 * A CLOSED SET, POSITIVELY VALIDATED: a value outside the two readings is no answer, so on an
	 * ambiguous column it is refused like a missing one (#1200). ASVS 5.0 v5.0.0-2.2.1, whose text
	 * is quoted where the validation lives, in `domain/dateReading.ts`.
	 *
	 * Separates « the value was validated against the two readings » from « the string was passed
	 * through ». A passed-through `Mois puis jour` would reach the parser as a truthy `dateOrder`,
	 * skip the refusal, and import.
	 */
	it('refuses a value that is not one of the two readings', async () => {
		expect.assertions(3);
		const result = await submit(AMBIGUOUS_OPAQUE, true, { dateOrder: 'Mois puis jour' });
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(m.import_error_ambiguous_date_order());
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	/** The empty field, which is what a form posts for an unanswered question. */
	it('refuses an empty field', async () => {
		expect.assertions(3);
		const result = await submit(AMBIGUOUS_OPAQUE, true, { dateOrder: '' });
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(m.import_error_ambiguous_date_order());
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	/**
	 * #1207 C2c-S1, THE RULING: an amount column with no minus sign is asked about, never stored as
	 * income. Separates « refused, the designation kept, the Amount column named for the step » from
	 * « stored under the old default ». `askAmountSign` is what opens the step on the screen.
	 */
	it('refuses an unanswered unsigned amount column and names it for the sign step', async () => {
		expect.assertions(4);
		const result = await submit(UNSIGNED_OPAQUE, true);
		expect(result.status).toBe(400);
		expect(result.data?.askAmountSign).toBe(2);
		expect(result.data?.keepDesignation).toBe(true);
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	/** Separates « the answer reached the parse » from « it was read and discarded ». */
	it('writes every row as money out when that is what the member answered', async () => {
		expect.assertions(1);
		await submit(UNSIGNED_OPAQUE, true, { amountSign: 'out' });
		expect(typesWritten()).toEqual(['expense', 'expense']);
	});

	/**
	 * A CLOSED PAIR, POSITIVELY VALIDATED (ASVS 5.0 v5.0.0-2.2.1): a value outside `out` and `in` is
	 * no answer. Separates « validated against the pair » from « passed through », where any truthy
	 * string would reach the parser as an answer and import.
	 */
	it('refuses a sign value that is not one of the two answers', async () => {
		expect.assertions(2);
		const result = await submit(UNSIGNED_OPAQUE, true, { amountSign: 'expense' });
		expect(result.data?.askAmountSign).toBe(2);
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING: the refusal is keyed on the file's verdict, not on the field.
	 * A column with nothing ambiguous in it needs no answer. Separates « refuse what the file leaves
	 * open » from « refuse every post without a `dateOrder` », which would break every ISO file.
	 */
	it('imports an unanswered column that has nothing to decide', async () => {
		expect.assertions(1);
		await submit(ISO_ONLY, true);
		expect(datesWritten()).toEqual(['2026-02-01', '2026-02-03']);
	});

	/**
	 * #1200's contradiction pass, F1, through the door. Headerless, line 1 repeats the date in
	 * columns 0 and 1, the member designates column 1, which proves day-first, so the screen asks
	 * nothing. Separates « the refusal follows the column the screen judged » from « it follows an
	 * equal neighbour », which would refuse this file on every press with no control to answer.
	 */
	it('imports a headerless file whose designated date column proves its order', async () => {
		expect.assertions(1);
		await submit(
			[
				'05/01/2026;05/01/2026;CARTE A;-10,00',
				'07/01/2026;13/01/2026;CARTE B;-20,00',
				'08/01/2026;09/01/2026;CARTE C;-30,00'
			].join('\n'),
			false,
			{ dateIndex: '1', labelIndex: '2', amountIndex: '3' }
		);
		expect(datesWritten()).toEqual(['2026-01-05', '2026-01-13', '2026-01-09']);
	});

	/** Same direction: a column that proves its own order needs no answer either. */
	it('imports an unanswered column that proves its own order', async () => {
		expect.assertions(1);
		await submit(PROVES_DAY_FIRST, true);
		expect(datesWritten()).toEqual(['2026-06-24', '2026-02-01']);
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING. A file that PROVES its order ignores the answer entirely.
	 * `24/06/2026` read month-first is month 24, which is not a date: honouring the answer here
	 * would refuse that row and move `01/02/2026` beside it to 2026-01-02.
	 */
	it('ignores the answer on a column that proves its own order', async () => {
		expect.assertions(2);
		await submit(PROVES_DAY_FIRST, true, { dateOrder: 'month-first' });
		expect(datesWritten()).toEqual(['2026-06-24', '2026-02-01']);
		expect(persist.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ dateOrder: 'day-first' })
		);
	});

	/**
	 * #619, THROUGH THE ROUTE THAT STILL PRODUCES IT. This door reads `dateOrder` off the form with
	 * no binding to the file, so a request posted by hand (or by a page whose own screen state has
	 * drifted from the file) can pair an answer with a column that proves the other order. The proof
	 * still wins, as the test above asserts; this separates « the summary says the answer was not
	 * applied, naming the proving cell » from « the answer was discarded in silence ».
	 */
	it('tells the user when the file overruled the answer it was posted with', async () => {
		expect.assertions(1);
		const result = (await submit(PROVES_DAY_FIRST, true, { dateOrder: 'month-first' })) as {
			importResult?: { dateOrderDisclosure?: unknown };
		};
		expect(result.importResult?.dateOrderDisclosure).toStrictEqual({
			kind: 'overruled',
			order: 'day-first',
			proof: '24/06/2026'
		});
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING, second half. A column proving BOTH readings has no true
	 * answer to give, so an answer must not rescue it: honouring one would import half the rows
	 * wrong with the user's own choice as the alibi.
	 */
	it('still refuses a column that proves both readings, answer or no answer', async () => {
		expect.assertions(3);
		const result = await submit(MIXED, true, { dateOrder: 'month-first' });
		expect(result.status).toBe(400);
		expect(result.data?.keepDesignation).toBe(true);
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
	});

	/**
	 * THE DIRECTION THIS IS NOT GOING, third half. An ISO column has no cell either reading could
	 * disagree about, so the answer applies to nothing and the two readings produce the identical
	 * import. The stored value is the default rather than the answer, which keeps « indistinguishable
	 * » and « answered » from being recorded as the same thing.
	 */
	it('leaves an ISO column untouched by the answer', async () => {
		expect.assertions(2);
		await submit(ISO_ONLY, true, { dateOrder: 'month-first' });
		expect(datesWritten()).toEqual(['2026-02-01', '2026-02-03']);
		expect(persist.createImportBatch).toHaveBeenCalledWith(
			expect.objectContaining({ dateOrder: 'day-first' })
		);
	});
});

/**
 * #485 on the designation door. Correction 2's own finding: this door has no PRIOR mechanism that
 * could have already asked whether a file covers more than one account (it picks a single
 * destination account from a plain list; it never reads the file's own account column), so the
 * fix applies here identically to the auto path, with no suppression flag to draw.
 *
 * The account column here is the file's FOURTH, unmapped column: `dateIndex`/`labelIndex`/
 * `amountIndex` name the first three, and `findDiscriminantColumn` scans every column regardless
 * of which ones are mapped to a role.
 */
describe('a file naming more than one account, on the designation door', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		store.saveColumnMapping.mockResolvedValue({ ok: true as const, id: 'mapping-1' });
		persist.persistImportedTransactions.mockResolvedValue({
			importedRows: 2,
			duplicateRows: 0,
			importedDebitCents: 0,
			importedCreditCents: 0
		});
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-1',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
		persist.createImportBatch.mockResolvedValue('batch-1');
	});

	const PROVEN = [
		'date,label,amount,compte',
		'2026-06-01,AUCHAN,-42.10,FR7630001007941234567890185',
		'2026-06-02,SNCF,-30.00,FR3730001007949876543210192'
	].join('\n');
	const UNPROVEN = [
		'date,label,amount,compte',
		'2026-06-01,AUCHAN,-42.10,10000001',
		'2026-06-02,SNCF,-30.00,10000002'
	].join('\n');

	it('refuses outright when the column PROVES two accounts, and writes nothing', async () => {
		expect.assertions(3);
		const result = await submit(PROVEN, true);
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(refusalLabel({ code: 'multi-account-file', column: 3 }));
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	// #670: this door has no control to answer the ask, so it must not ship the "confirm before
	// importing" sentence with nothing to confirm with. It refuses instead, naming the recourse,
	// which is the OTHER honest outcome `designationCanHelp`'s own principle leaves open
	// (silently dropping the column was the third option, and it reopens #485 on this one door).
	it('refuses with the recourse named, rather than asking a question nothing here can answer', async () => {
		expect.assertions(4);
		const result = await submit(UNPROVEN, true);
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(
			m.import_error_account_column_unanswerable({ header: 'compte' })
		);
		expect(result.data?.error).not.toBe(m.import_error_ambiguous_account_column());
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	/**
	 * #1211 on the door that carries the answer: a file declared headerless has a transaction on
	 * line 1, so a second account named only there is evidence like any other line.
	 */
	const IBAN_A = 'FR7630006000011234567890189';
	const IBAN_B = 'DE89370400440532013000';
	const headerless = (first: string, later: string) =>
		[
			`2026-06-01,AUCHAN,-42.10,${first}`,
			`2026-06-02,SNCF,-30.00,${later}`,
			`2026-06-03,FNAC,-5.00,${later}`
		].join('\n');

	// SEPARATES « line 1 is evidence » FROM « line 1 is skipped as a header »: skipped, the file
	// reads as account B throughout and three rows are written under one account.
	it('#1211: refuses a headerless file whose line 1 alone proves a second account', async () => {
		expect.assertions(2);
		const result = await submit(headerless(IBAN_A, IBAN_B), false);
		expect(result.data?.error).toBe(refusalLabel({ code: 'multi-account-file', column: 3 }));
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	// SEPARATES « the memory reads the file under the member's answer » FROM « under a header row »:
	// line 1's account cell is blank, so the file imports, and a header reading of it would remember
	// the identifier lines 2 and 3 share although line 1 is a transaction that names none (pass A, F3).
	it('#1211: hands the memory writer the answer the parse read', async () => {
		expect.assertions(1);
		await submit(headerless('', IBAN_B), false);
		expect(vi.mocked(rememberAnsweredAccount)).toHaveBeenCalledWith(
			expect.objectContaining({ hasHeaderRow: false })
		);
	});

	// SEPARATES « the refusal names the column by position » FROM « by line 1's cell »: on a
	// headerless file line 1 is a transaction, so its account number is no header name (pass F1).
	it('#1211: names the column by position, never by line 1, on a headerless file', async () => {
		expect.assertions(2);
		const result = await submit(headerless('12345678', '87654321'), false);
		expect(result.data?.error).toBe(
			m.import_error_account_column_unanswerable_no_header({ count: 4 })
		);
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	// No dialog exists on this door (#670), so the offer payload that would feed one must not be
	// built either: a payload with nothing to consume it is drafted, not built.
	it('carries no accountColumn offer, since nothing here renders one', async () => {
		expect.assertions(1);
		const result = (await submit(UNPROVEN, true)) as unknown as {
			data?: { accountColumn?: unknown };
		};
		expect(result.data?.accountColumn).toBeUndefined();
	});

	it('imports normally once the column is confirmed to name something else', async () => {
		expect.assertions(2);
		const result = await submit(UNPROVEN, true, { accountColumnAnswer: 'not-account:3' });
		expect(result.status).toBeUndefined();
		expect(persist.createImportBatch).toHaveBeenCalledTimes(1);
	});

	it('refuses the same way once the column is confirmed to name accounts', async () => {
		expect.assertions(3);
		const result = await submit(UNPROVEN, true, { accountColumnAnswer: 'is-account:3' });
		expect(result.status).toBe(400);
		expect(result.data?.error).toBe(refusalLabel({ code: 'multi-account-file', column: 3 }));
		expect(persist.createImportBatch).not.toHaveBeenCalled();
	});

	it('leaves an ordinary single-account file untouched', async () => {
		expect.assertions(2);
		const single = [
			'date,label,amount,compte',
			'2026-06-01,AUCHAN,-42.10,FR7630001007941234567890185',
			'2026-06-02,SNCF,-30.00,FR7630001007941234567890185'
		].join('\n');
		const result = await submit(single, true);
		expect(result.status).toBeUndefined();
		expect(persist.createImportBatch).toHaveBeenCalledTimes(1);
	});
});

/**
 * THE HEADER-SCOPED REFUSAL THIS DOOR NAMES (#343), read through `emptyParseFacts`.
 *
 * Nothing drove this door to it before D1 moved the predicate into `offerFacts.ts`: a break reading
 * the wrong scope stayed green over every spec. Debit designated as the amount of a file whose
 * credits sit in a sibling column is the shape the mapped parser refuses as split.
 *
 * The expected sentence is the parser's OWN header fact through the production label, so this
 * asserts which fact the door picks, not a retyped copy of the pair's wording. Break (`header`
 * read from row-scoped refusals): red, separating « the door names the file-level fact » from
 * « the door says nothing valid to import ».
 */
describe('a file whose money the designation splits, on the designation door', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('names the split rather than the generic sentence', async () => {
		expect.assertions(2);
		const split = [
			'date,label,debit,credit',
			'2026-06-01,Mercerie Lafayette,-45.20,',
			'2026-06-03,Salaire,,2450.00'
		].join('\n');
		// The same two production steps the door takes, so the oracle is the parser's fact and not
		// a sentence typed here: the indices `submit` posts, then the mapped parse.
		const { importHeaderCells, parseCsvTransactionRows } = await import('$lib/server/import/csv');
		const { parseRows } = await import('$lib/server/import/utils/csv');
		const { mappingFromPostedIndices } = await import('$lib/server/import/mapping/designation');
		const rows = parseRows(split);
		const designated = mappingFromPostedIndices({
			headers: importHeaderCells(rows),
			posted: { date: '0', label: '1', amount: '2' },
			hasHeaderRow: true
		});
		if (!designated.ok) throw new Error('the fixture no longer designates');
		const parsed = parseCsvTransactionRows(rows, {
			now: new Date('2026-12-27T10:00:00.000Z'),
			profile: 'mapped',
			columnMapping: designated.mapping,
			hasHeaderRow: true
		});
		const headerFact = parsed.invalidRows.find((row) => row.scope.kind === 'header')?.fact;
		if (!headerFact) throw new Error('the fixture no longer produces a header refusal');

		const result = await submit(split, true);

		expect(headerFact.code).toBe('amount-split-across-columns');
		expect(result.data?.error).toBe(refusalLabel(headerFact));
	});
});

/**
 * #622 / #648: A DATE COLUMN PROVING BOTH READINGS, on the designation door.
 *
 * Scoped `{ kind: 'file' }` by `emptyResult` (`utils/csv.ts`), never `{ kind: 'header' }`, so
 * before D2 this fell through `emptyParseFacts`'s narrower match and reached the generic sentence
 * — the same one a file with no recognisable header gets. The designated column here is the
 * file's ONLY date column, so there is nothing else to redesignate; the fact still names the two
 * contradicting cells rather than leaving the user guessing which of their columns is wrong.
 *
 * Break (`fileScoped` read from `scope.kind === 'header'` only): red, separating « the door names
 * the file-scoped fact » from « the door says nothing valid to import ».
 *
 * #622's SECOND DEFECT, on the same fact: this door's sentence names the COLUMN the user
 * designated rather than « ce fichier », which is the file's own producer's wording and blames
 * the file for a choice the user made. `designatedDateColumn` is read off the production
 * designation step itself (`designated.mapping.dateColumn`), never retyped, so the oracle and the
 * door consult the one value.
 */
describe('a designated date column proving both readings, on the designation door', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('names the column and the contradiction, not the generic sentence or "ce fichier"', async () => {
		expect.assertions(3);
		const mixed = [
			'date,label,amount',
			'24/06/2026,Mercerie,-45.20',
			'06/24/2026,Pharmacie,-18.90'
		].join('\n');
		// The same two production steps the door takes: the indices `submit` posts, then the mapped
		// parse, so the oracle is the parser's own fact rather than a sentence typed here.
		const { importHeaderCells, parseCsvTransactionRows } = await import('$lib/server/import/csv');
		const { parseRows } = await import('$lib/server/import/utils/csv');
		const { mappingFromPostedIndices } = await import('$lib/server/import/mapping/designation');
		const rows = parseRows(mixed);
		const designated = mappingFromPostedIndices({
			headers: importHeaderCells(rows),
			posted: { date: '0', label: '1', amount: '2' },
			hasHeaderRow: true
		});
		if (!designated.ok) throw new Error('the fixture no longer designates');
		const parsed = parseCsvTransactionRows(rows, {
			now: new Date('2026-12-27T10:00:00.000Z'),
			profile: 'mapped',
			columnMapping: designated.mapping,
			hasHeaderRow: true
		});
		const fileFact = parsed.invalidRows.find((row) => row.scope.kind === 'file')?.fact;
		if (!fileFact || fileFact.code !== 'mixed-date-order')
			throw new Error('the fixture no longer produces a mixed-date-order refusal');

		const result = await submit(mixed, true);

		expect(fileFact.code).toBe('mixed-date-order');
		expect(result.data?.error).toBe(
			refusalLabel(fileFact, { designatedDateColumn: designated.mapping.dateColumn })
		);
		// The FILE-level wording never appears on this door once a column was designated: it is the
		// one the auto path uses, and using it here is exactly the defect #622 measured.
		expect(result.data?.error).not.toBe(refusalLabel(fileFact));
	});
});

/**
 * #648's added note (D1, 2026-09-26): this refusal had NO route-level test, unlike its sibling
 * `amount-split-across-columns` above. It is already scoped `{ kind: 'header' }` at its two
 * production sites (`generic.ts`, `mapped.ts`), so `emptyParseFacts` already found it before D2;
 * this closes the coverage gap rather than a code defect.
 */
describe('an amount column whose sign lives in a sibling column, on the designation door', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('names the sign-in-separate-column refusal rather than the generic sentence', async () => {
		expect.assertions(2);
		const signInSeparateColumn = [
			'date,label,amount,sens',
			'2026-06-01,Mercerie,45.20,D',
			'2026-06-03,Salaire,2450.00,C'
		].join('\n');
		const { importHeaderCells, parseCsvTransactionRows } = await import('$lib/server/import/csv');
		const { parseRows } = await import('$lib/server/import/utils/csv');
		const { mappingFromPostedIndices } = await import('$lib/server/import/mapping/designation');
		const rows = parseRows(signInSeparateColumn);
		const designated = mappingFromPostedIndices({
			headers: importHeaderCells(rows),
			posted: { date: '0', label: '1', amount: '2' },
			hasHeaderRow: true
		});
		if (!designated.ok) throw new Error('the fixture no longer designates');
		const parsed = parseCsvTransactionRows(rows, {
			now: new Date('2026-12-27T10:00:00.000Z'),
			profile: 'mapped',
			columnMapping: designated.mapping,
			hasHeaderRow: true
		});
		const headerFact = parsed.invalidRows.find((row) => row.scope.kind === 'header')?.fact;
		if (!headerFact || headerFact.code !== 'amount-sign-in-separate-column')
			throw new Error('the fixture no longer produces a sign-in-separate-column refusal');

		const result = await submit(signInSeparateColumn, true);

		expect(headerFact.code).toBe('amount-sign-in-separate-column');
		expect(result.data?.error).toBe(refusalLabel(headerFact));
	});
});

/**
 * THE STEP ORDER, FROM THE SIDE THAT SKIPS A STEP. ASVS v5.0.0-2.3.1: « Verify that the application
 * will only process business logic flows for the same user in the expected sequential step order
 * and without skipping steps. »
 *
 * `/import` refuses a file over the row bound and never offers this screen for it (#628). A client
 * can still post it here directly, with four valid indices and an account, skipping the step that
 * refused it. This door re-reads the file and must refuse it for the same reason, before any write.
 *
 * Break (`fileDimensionRefusal` returns null in `parseImportRows`): red, separating « the bound is
 * decided where the file is read, at every door » from « the bound lives at the door that offered
 * the screen ».
 *
 * #648: THE SENTENCE ITSELF, not only the refusal. This case is scoped `{ kind: 'file' }`
 * (`emptyResult` in `utils/csv.ts`), never `{ kind: 'header' }`, so before D2 `emptyParseFacts`
 * never found it and this test asserted the generic `import_error_no_valid_transactions` — the
 * same sentence a file with no recognisable header gets, which leaves the user re-designating at
 * random on a file no designation can fix. MEASURED against this test before the fix: it passed
 * on the generic sentence, which is the defect pinned rather than caught.
 */
describe('a file over the row bound, posted straight to the designation door', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		persist.resolveImportBucketAccountById.mockResolvedValue({
			accountId: 'account-1',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null,
			bankConnectionId: null
		});
	});

	it('names the row bound rather than the generic sentence, and writes nothing', async () => {
		expect.assertions(5);
		const rows = Array.from(
			{ length: 1001 },
			(_, i) => `2026-06-${String((i % 28) + 1).padStart(2, '0')},Mercerie ${i},-4.20`
		);

		const result = await submit(['date,label,amount', ...rows].join('\n'), true);

		expect(result.status).toBe(400);
		// The bound's OWN sentence, through the production label, so this asserts which fact the
		// door picks rather than a retyped copy of the wording.
		expect(result.data?.error).toBe(
			refusalLabel({ code: 'too-many-rows', max: resolveImportMaxRows() })
		);
		expect(persist.createImportBatch).not.toHaveBeenCalled();
		expect(persist.persistImportedTransactions).not.toHaveBeenCalled();
		expect(store.saveColumnMapping).not.toHaveBeenCalled();
	});
});

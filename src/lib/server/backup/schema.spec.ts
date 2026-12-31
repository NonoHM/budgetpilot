import { DEFAULT_PDF_STYLE } from '$lib/pdf/style';
import { describe, expect, it } from 'vitest';
import {
	backupExportSchema,
	MAX_ANCHOR_IDS,
	MAX_ANCHOR_CELL_CHARS,
	MAX_IMPORTED_RECURRING_STREAM_ACTIONS,
	MAX_RECURRING_STREAM_ACTIONS,
	MAX_REPORTED_ISSUES,
	MAX_RESTORED,
	parseAnchorTransactionIds,
	parseBackupExport,
	restoreRefusal
} from './schema';
import { NET_WORTH_ACCOUNT_TYPES } from '$lib/domain/netWorth';
import { MAX_TAGS_PER_TRANSACTION } from '$lib/domain/tags';
import { MAX_SPLITS_PER_TRANSACTION } from '$lib/domain/allocation';
import { MAX_IMPORTED_MEMBER_RATES } from '$lib/domain/exchangeRate';

function buildValidPayload() {
	return {
		formatVersion: 1 as const,
		exportedAt: new Date().toISOString(),
		userEmail: 'user-a@example.test',
		accounts: [{ id: 'acc-1', name: 'Compte courant', currency: 'EUR', source: 'manual' }],
		categories: [{ id: 'cat-1', name: 'Courses' }],
		importBatches: [
			{
				id: 'batch-1',
				source: 'csv',
				fileName: 'releve.csv',
				profile: 'generic',
				rowCount: 1,
				importedRows: 1,
				duplicateRows: 0,
				invalidRows: 0,
				periodStart: null,
				periodEnd: null
			}
		],
		transactions: [
			{
				id: 'tx-1',
				accountId: 'acc-1',
				categoryId: 'cat-1',
				importBatchId: 'batch-1',
				date: new Date('2026-06-15T00:00:00.000Z').toISOString(),
				label: 'Carrefour',
				amountCents: 4_200,
				type: 'expense' as const,
				source: 'csv',
				notes: null,
				bankOperationType: 'CB',
				manualCategory: null,
				natureManual: null,
				dedupeKey: 'dedupe-1',
				metadataJson: null
			}
		],
		monthlyBudgets: [{ id: 'budget-1', categoryName: 'Courses', amountCents: 30_000 }],
		categoryRules: [
			{
				id: 'rule-1',
				name: 'Règle courses',
				matchText: 'carrefour',
				targetCategory: 'Courses',
				targetNature: null,
				enabled: true
			}
		],
		categorizationRules: [
			{
				id: 'legacy-rule-1',
				pattern: 'carrefour',
				targetCategory: 'Courses',
				type: null,
				active: true
			}
		],
		categoryNatureMappings: [
			{ id: 'mapping-1', categoryName: 'Courses', nature: 'spending' as const }
		],
		tags: [{ id: 'file-clay', name: 'Portugal', colorToken: 'clay' as string }],
		transactionTags: [] as Array<{ transactionId: string; tagId: string }>,
		transactionSplits: [] as Array<{
			id: string;
			transactionId: string;
			categoryId: string;
			amountCents: number;
			position: number;
			note: string | null;
		}>
	};
}

describe('backupExportSchema', () => {
	it('accepte un payload valide complet', () => {
		expect.assertions(1);

		const result = backupExportSchema.safeParse(buildValidPayload());

		expect(result.success).toBe(true);
	});

	it('accepte un payload valide avec toutes les listes vides', () => {
		expect.assertions(1);

		const payload = {
			...buildValidPayload(),
			accounts: [],
			categories: [],
			importBatches: [],
			transactions: [],
			monthlyBudgets: [],
			categoryRules: [],
			categorizationRules: [],
			categoryNatureMappings: []
		};

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(true);
	});

	// The boundary is SHOWN to refuse rather than assumed to. MEASURED: each of these codes makes
	// `new Intl.NumberFormat(l, { style: 'currency', currency })` raise a RangeError, so a row
	// carrying one takes down every screen that renders it, persistently, from an uploaded file.
	it.each(['AB', 'ABCD', '', 'ABC DEF', '<script>', 'eur'])(
		'rejects a malformed currency code (%s) on an account',
		(currency) => {
			expect.assertions(1);

			const payload = buildValidPayload();
			const result = backupExportSchema.safeParse({
				...payload,
				accounts: payload.accounts.map((account) => ({ ...account, currency }))
			});

			expect(result.success).toBe(false);
		}
	);

	// THE AMBIGUITY THE WHOLE PAIR EXISTS TO PREVENT, at the one boundary that can still admit it.
	// A file naming JOD with no exponent beside it is a row whose integer means either 10.00 or
	// 1.000, and the restore would have to guess. Measured before the rule existed: it parsed.
	it.each([
		['currency without exponent', { currency: 'JOD' }],
		['exponent without currency', { exponent: 3 }]
	])('rejects a %s on a transaction', (_name, partial) => {
		expect.assertions(1);

		const payload = buildValidPayload();
		const result = backupExportSchema.safeParse({
			...payload,
			transactions: payload.transactions.map((transaction) => ({ ...transaction, ...partial }))
		});

		expect(result.success).toBe(false);
	});

	it('still accepts a file written before the exponent column existed', () => {
		expect.assertions(2);

		// No `exponent` anywhere, which is every backup taken before this change. The restore
		// stamps it, so refusing here would make every existing file unrestorable.
		const result = backupExportSchema.safeParse(buildValidPayload());

		expect(result.success).toBe(true);
		expect(buildValidPayload().transactions[0]).not.toHaveProperty('exponent');
	});

	// #1479: the GRAMMAR alone let a file restore a pair no writer of the application has ever
	// produced, and every screen then read those rows in a unit nothing else agrees on. A pair is
	// kept if the ISO 4217 table returns it (`denominationOf`) or if its exponent is 2, the legacy
	// stamp (see `refuseUnlistedPair`). The reason is asserted, so a refusal for another cause
	// cannot pass for this one.
	const NOT_A_PAIR = /is neither its ISO 4217 minor unit nor the legacy stamp 2/;

	function refusalOf(result: ReturnType<typeof backupExportSchema.safeParse>): string {
		return result.success
			? 'accepted'
			: result.error.issues.map((issue) => issue.message).join('; ');
	}

	it.each([
		['yen at three decimals', { currency: 'JPY', exponent: 3 }],
		['euros at three decimals', { currency: 'EUR', exponent: 3 }],
		['an unknown code at no decimals', { currency: 'ZZZ', exponent: 0 }]
	])('rejects %s on an account', (_name, partial) => {
		expect.assertions(1);

		const payload = buildValidPayload();
		const result = backupExportSchema.safeParse({
			...payload,
			accounts: payload.accounts.map((account) => ({ ...account, ...partial }))
		});

		expect(refusalOf(result)).toMatch(NOT_A_PAIR);
	});

	it.each([
		['yen at three decimals', { currency: 'JPY', exponent: 3 }],
		['euros at three decimals', { currency: 'EUR', exponent: 3 }],
		['an unknown code at no decimals', { currency: 'ZZZ', exponent: 0 }]
	])('rejects %s on a transaction', (_name, partial) => {
		expect.assertions(1);

		const payload = buildValidPayload();
		const result = backupExportSchema.safeParse({
			...payload,
			transactions: payload.transactions.map((transaction) => ({ ...transaction, ...partial }))
		});

		expect(refusalOf(result)).toMatch(NOT_A_PAIR);
	});

	// The legacy stamp: rows the app itself stored at 2 before #1451 (and still writes into such a
	// bucket) restore, whatever their code. Separates « exponent 2 kept » from « table only ».
	it.each([
		['yen at two decimals', { currency: 'JPY', exponent: 2 }],
		['an unlisted code at two decimals', { currency: 'ZZZ', exponent: 2 }],
		['a three-decimal code with no exponent (stamped 2)', { currency: 'KWD' }]
	])('accepts %s on an account, as a legacy pair', (_name, partial) => {
		expect.assertions(1);

		const payload = buildValidPayload();
		const result = backupExportSchema.safeParse({
			...payload,
			accounts: payload.accounts.map((account) => ({ ...account, ...partial }))
		});

		expect(refusalOf(result)).toBe('accepted');
	});

	// The calibration for the refusals above: every pair the table returns at another exponent than
	// 2 still restores, so a validator that refused everything off 2 would fail here.
	it.each([
		{ currency: 'JPY', exponent: 0 },
		{ currency: 'KWD', exponent: 3 },
		{ currency: 'USD', exponent: 2 }
	])('accepts $currency at its ISO exponent $exponent', (pair) => {
		expect.assertions(1);

		const payload = buildValidPayload();
		const result = backupExportSchema.safeParse({
			...payload,
			accounts: payload.accounts.map((account) => ({ ...account, ...pair })),
			transactions: payload.transactions.map((transaction) => ({ ...transaction, ...pair }))
		});

		expect(result.success).toBe(true);
	});

	// An exponent from an uploaded file is a scaling factor on money. Bounded to what ISO 4217
	// actually uses, so a crafted backup cannot restore rows a hundred million times their size.
	it.each([-1, 5, 100, 1.5])(
		'rejects an exponent outside the range ISO 4217 uses (%s)',
		(exponent) => {
			expect.assertions(1);

			const payload = buildValidPayload();
			const result = backupExportSchema.safeParse({
				...payload,
				transactions: payload.transactions.map((transaction) => ({ ...transaction, exponent }))
			});

			expect(result.success).toBe(false);
		}
	);

	it('rejette un formatVersion différent de 1', () => {
		expect.assertions(1);

		const payload = { ...buildValidPayload(), formatVersion: 2 };

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un champ non déclaré au niveau racine (ex. userId client)', () => {
		expect.assertions(1);

		const payload = { ...buildValidPayload(), userId: 'user-a' };

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un passwordHash injecté sur un objet imbriqué', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.accounts = [{ ...payload.accounts[0], passwordHash: '$2b$12$fake' } as never];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un role injecté sur un objet transaction', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactions = [{ ...payload.transactions[0], role: 'ADMIN' } as never];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette une date ISO invalide sur une transaction', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactions[0].date = 'pas-une-date';

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un amountCents non entier', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactions[0].amountCents = 42.5;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette une nature de transaction hors énumération', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactions[0].natureManual = 'bitcoin' as never;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un type de transaction hors énumération income/expense', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactions[0].type = 'transfer' as never;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un id de compte vide', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.accounts[0].id = '';

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('accepte un netWorthAccountId absent (compat rétroactive, ancien format sans le lien)', () => {
		expect.assertions(1);

		const result = backupExportSchema.safeParse(buildValidPayload());

		expect(result.success).toBe(true);
	});

	it('accepte un netWorthAccountId null ou renseigné sur un compte', () => {
		expect.assertions(2);

		const withNull = buildValidPayload();
		withNull.accounts = [{ ...withNull.accounts[0], netWorthAccountId: null } as never];

		const withValue = buildValidPayload();
		withValue.accounts = [{ ...withValue.accounts[0], netWorthAccountId: 'nw-acc-1' } as never];

		expect(backupExportSchema.safeParse(withNull).success).toBe(true);
		expect(backupExportSchema.safeParse(withValue).success).toBe(true);
	});

	it('rejette un netWorthAccountId vide sur un compte', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.accounts = [{ ...payload.accounts[0], netWorthAccountId: '' } as never];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un champ forgé injecté aux côtés d’un netWorthAccountId valide (isAdmin)', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.accounts = [
			{ ...payload.accounts[0], netWorthAccountId: 'nw-acc-1', isAdmin: true } as never
		];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un tableau accounts qui n’est pas un tableau', () => {
		expect.assertions(1);

		const payload = { ...buildValidPayload(), accounts: 'not-an-array' };

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('accepte un defaultKey qui est une clé système réelle', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.categories = [{ ...payload.categories[0], defaultKey: 'food' } as never];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(true);
	});

	it('accepte un defaultKey absent ou null (export pré-i18n)', () => {
		expect.assertions(2);

		const withoutKey = buildValidPayload();
		const withNullKey = buildValidPayload();
		withNullKey.categories = [{ ...withNullKey.categories[0], defaultKey: null } as never];

		expect(backupExportSchema.safeParse(withoutKey).success).toBe(true);
		expect(backupExportSchema.safeParse(withNullKey).success).toBe(true);
	});

	it('rejette un defaultKey forgé hors de l’enum des clés système', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.categories = [{ ...payload.categories[0], defaultKey: 'hacked-key' } as never];

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rétrocompatibilité : un ancien fichier sans bankConnections est accepté (défaut [])', () => {
		expect.assertions(2);

		const payload = buildValidPayload();

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.bankConnections).toEqual([]);
		}
	});

	it('accepte un payload dont bankConnections contient une entrée valide (métadonnées non sensibles uniquement)', () => {
		expect.assertions(1);

		const payload = {
			...buildValidPayload(),
			bankConnections: [
				{
					id: 'bank-1',
					provider: 'enablebanking',
					status: 'active' as const,
					consentExpiresAt: new Date('2026-12-01T00:00:00.000Z').toISOString(),
					lastSyncAt: null
				}
			]
		};

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(true);
	});

	it('rejette une entrée bankConnections qui embarque credentialsEncrypted (.strict())', () => {
		expect.assertions(1);

		const payload = {
			...buildValidPayload(),
			bankConnections: [
				{
					id: 'bank-1',
					provider: 'enablebanking',
					status: 'active' as const,
					consentExpiresAt: null,
					lastSyncAt: null,
					credentialsEncrypted: 'iv:tag:secret'
				}
			]
		};

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette une entrée bankConnections qui embarque providerSessionId (.strict())', () => {
		expect.assertions(1);

		const payload = {
			...buildValidPayload(),
			bankConnections: [
				{
					id: 'bank-1',
					provider: 'enablebanking',
					status: 'active' as const,
					consentExpiresAt: null,
					lastSyncAt: null,
					providerSessionId: 'session-secret'
				}
			]
		};

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	it('rejette un status bankConnections hors énumération', () => {
		expect.assertions(1);

		const payload = {
			...buildValidPayload(),
			bankConnections: [
				{
					id: 'bank-1',
					provider: 'enablebanking',
					status: 'pending',
					consentExpiresAt: null,
					lastSyncAt: null
				}
			]
		};

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
	});

	/**
	 * Les colonnes texte sans override natif valent `varchar(191)` sur MySQL et rien du tout sur
	 * SQLite/PostgreSQL. Une borne Zod au-dessus de 191 rendait donc le résultat d'une restauration
	 * dépendant du moteur : le même fichier passait sur deux providers et échouait à l'insert sur le
	 * troisième. Ce tableau est la contrepartie du commentaire de schemaGenerator.ts — il échoue si
	 * quelqu'un réélargit une de ces bornes, ce qu'aucune relecture du commentaire ne ferait.
	 */
	const portableBounds: ReadonlyArray<
		[string, (payload: ReturnType<typeof buildValidPayload>, value: string) => void]
	> = [
		['Account.source', (p, v) => void (p.accounts[0].source = v)],
		['Category.name', (p, v) => void (p.categories[0].name = v)],
		['ImportBatch.source', (p, v) => void (p.importBatches[0].source = v)],
		['ImportBatch.profile', (p, v) => void (p.importBatches[0].profile = v)],
		['Transaction.source', (p, v) => void (p.transactions[0].source = v)],
		// `manualCategory` is null in the fixture, so TypeScript narrows the property to `null`.
		// The Zod schema types it `string | null`; the assertion re-widens it to what the column
		// actually holds rather than loosening the fixture and weakening every other test.
		[
			'Transaction.manualCategory',
			(p, v) => void ((p.transactions[0] as { manualCategory: string | null }).manualCategory = v)
		],
		['MonthlyBudget.categoryName', (p, v) => void (p.monthlyBudgets[0].categoryName = v)],
		['CategoryRule.name', (p, v) => void (p.categoryRules[0].name = v)],
		['CategoryRule.targetCategory', (p, v) => void (p.categoryRules[0].targetCategory = v)],
		[
			'CategorizationRule.targetCategory',
			(p, v) => void (p.categorizationRules[0].targetCategory = v)
		],
		[
			'CategoryNatureMapping.categoryName',
			(p, v) => void (p.categoryNatureMappings[0].categoryName = v)
		],
		['Tag.name', (p, v) => void (p.tags[0].name = v)]
	];

	it.each(portableBounds)(
		'%s accepte 191 caractères et rejette 192 (largeur de la colonne la plus étroite)',
		(_column, assign) => {
			expect.assertions(2);

			const atLimit = buildValidPayload();
			assign(atLimit, 'a'.repeat(191));
			const overLimit = buildValidPayload();
			assign(overLimit, 'a'.repeat(192));

			expect(backupExportSchema.safeParse(atLimit).success).toBe(true);
			expect(backupExportSchema.safeParse(overLimit).success).toBe(false);
		}
	);

	it('BankConnection.provider accepte 191 caractères et rejette 192', () => {
		expect.assertions(2);

		const build = (value: string) => ({
			...buildValidPayload(),
			bankConnections: [
				{
					id: 'bank-1',
					provider: value,
					status: 'active' as const,
					consentExpiresAt: null,
					lastSyncAt: null
				}
			]
		});

		expect(backupExportSchema.safeParse(build('a'.repeat(191))).success).toBe(true);
		expect(backupExportSchema.safeParse(build('a'.repeat(192))).success).toBe(false);
	});

	it('NetWorthAccount.name et SavingsGoal.name acceptent 191 caractères et rejettent 192', () => {
		expect.assertions(4);

		const withNetWorth = (name: string) => ({
			...buildValidPayload(),
			netWorthAccounts: [
				{
					id: 'nw-1',
					name,
					type: 'savings' as const,
					balanceCents: 1_000,
					deletedAt: null
				}
			]
		});
		const withGoal = (name: string) => ({
			...buildValidPayload(),
			savingsGoals: [
				{
					id: 'goal-1',
					name,
					targetAmountCents: 100_000,
					netWorthAccountId: null,
					currentAmountCents: 0,
					startingBalanceCents: 0,
					targetDate: null,
					reachedAt: null,
					reachedBannerDismissedAt: null
				}
			]
		});

		expect(backupExportSchema.safeParse(withNetWorth('a'.repeat(191))).success).toBe(true);
		expect(backupExportSchema.safeParse(withNetWorth('a'.repeat(192))).success).toBe(false);
		expect(backupExportSchema.safeParse(withGoal('a'.repeat(191))).success).toBe(true);
		expect(backupExportSchema.safeParse(withGoal('a'.repeat(192))).success).toBe(false);
	});

	// Same shape as the SavingsGoal case above rather than a row in `portableBounds`:
	// `buildValidPayload()` carries no `recurringStreamActions` array (the field defaults to `[]`,
	// which is what the back-compat test below asserts), so the fixture is built per case here.
	const buildActionPayload = (overrides: Record<string, unknown> = {}) => ({
		...buildValidPayload(),
		recurringStreamActions: [
			{
				id: 'action-1',
				kind: 'IGNORE' as const,
				direction: 'expense' as const,
				normalizedLabel: 'edf',
				label: 'EDF',
				anchorTransactionIds: JSON.stringify(['tx-1']),
				dueDate: new Date('2026-08-05T00:00:00.000Z').toISOString(),
				createdAt: new Date('2026-07-31T00:00:00.000Z').toISOString(),
				updatedAt: new Date('2026-07-31T00:00:00.000Z').toISOString(),
				...overrides
			}
		]
	});

	it.each([['normalizedLabel'], ['label']])(
		'RecurringStreamAction.%s accepte 191 caractères et rejette 192',
		(field) => {
			expect.assertions(2);

			const atLimit = buildActionPayload({ [field]: 'a'.repeat(191) });
			const overLimit = buildActionPayload({ [field]: 'a'.repeat(192) });

			expect(backupExportSchema.safeParse(atLimit).success).toBe(true);
			expect(backupExportSchema.safeParse(overLimit).success).toBe(false);
		}
	);

	/**
	 * Bounded well above 191 on purpose: the column carries a `@db.Text` override, so the
	 * narrowest provider stores it as `text` like the others. Asserted so that narrowing it to
	 * MAX_PORTABLE_STRING — which would reject an ordinary weekly stream's anchor list — goes red.
	 */
	it('RecurringStreamAction.anchorTransactionIds est accepté au-delà de 191 caractères', () => {
		expect.assertions(2);

		const ids = Array.from({ length: 52 }, (_, index) => `tx-${index}`);
		const serialized = JSON.stringify(ids);
		expect(serialized.length).toBeGreaterThan(191);

		expect(
			backupExportSchema.safeParse(buildActionPayload({ anchorTransactionIds: serialized })).success
		).toBe(true);
	});

	/**
	 * Availability bound, not an integrity one. Every transaction an action anchors leaves the
	 * bulk `createMany` for its own `create` inside the single interactive transaction, so an
	 * unbounded list lets a small hand-edited file hold a pooled connection for the whole
	 * LONG_TRANSACTION_OPTIONS ceiling.
	 */
	it('rejette un fichier au-delà de MAX_IMPORTED_RECURRING_STREAM_ACTIONS', () => {
		expect.assertions(4);

		const build = (count: number) => ({
			...buildValidPayload(),
			recurringStreamActions: Array.from({ length: count }, (_, index) => ({
				...buildActionPayload().recurringStreamActions[0],
				id: `action-${index}`
			}))
		});

		expect(backupExportSchema.safeParse(build(MAX_IMPORTED_RECURRING_STREAM_ACTIONS)).success).toBe(
			true
		);
		expect(
			backupExportSchema.safeParse(build(MAX_IMPORTED_RECURRING_STREAM_ACTIONS + 1)).success
		).toBe(false);

		// The gap that keeps a user's own export restorable: the write path refuses past
		// MAX_RECURRING_STREAM_ACTIONS, but a concurrent count-then-insert can overshoot it by a
		// little, and an import bound equal to the write cap would turn that race into a permanent
		// restore failure. Anything in the gap must still validate.
		expect(MAX_IMPORTED_RECURRING_STREAM_ACTIONS).toBeGreaterThan(MAX_RECURRING_STREAM_ACTIONS);
		expect(backupExportSchema.safeParse(build(MAX_RECURRING_STREAM_ACTIONS + 1)).success).toBe(
			true
		);
	});

	/**
	 * The cell bound and the write-path cap are a pair: the restore rewrites this column with
	 * freshly generated 25-char cuids, so a cell of MAX_ANCHOR_IDS of them must still be
	 * something this schema accepts. Asserted here as well as against the real write path, so
	 * narrowing the cell bound alone goes red.
	 */
	it('accepte une cellule pleine de MAX_ANCHOR_IDS cuids', () => {
		expect.assertions(2);

		expect(MAX_ANCHOR_IDS * 28 + 2).toBeLessThanOrEqual(MAX_ANCHOR_CELL_CHARS);

		const full = JSON.stringify(Array.from({ length: MAX_ANCHOR_IDS }, () => 'c'.repeat(25)));

		expect(
			backupExportSchema.safeParse(buildActionPayload({ anchorTransactionIds: full })).success
		).toBe(true);
	});

	it('rejette une action portant un champ non déclaré (strict)', () => {
		expect.assertions(2);

		const smuggled = buildActionPayload({ userId: 'other-user' });
		const unknownKind = buildActionPayload({ kind: 'DELETE' });

		expect(backupExportSchema.safeParse(smuggled).success).toBe(false);
		expect(backupExportSchema.safeParse(unknownKind).success).toBe(false);
	});

	it('accepte un payload sans recurringStreamActions (export antérieur à la fonctionnalité)', () => {
		expect.assertions(2);

		const result = backupExportSchema.safeParse(buildValidPayload());

		expect(result.success).toBe(true);
		expect(result.success && result.data.recurringStreamActions).toStrictEqual([]);
	});

	/**
	 * La seule borne laissée au-dessus de 191, délibérément : la banque fournit cet uid et la
	 * synchro l'écrit sans le tronquer, donc le resserrer rejetterait l'export d'une install
	 * SQLite ou PostgreSQL au lieu de supprimer une divergence. Voir la note dans schema.ts.
	 */
	it('Account.providerAccountId reste accepté au-delà de 191 caractères', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.accounts = [{ ...payload.accounts[0], providerAccountId: 'a'.repeat(500) } as never];

		expect(backupExportSchema.safeParse(payload).success).toBe(true);
	});

	it('accepte un compte dont bankConnectionId est absent, null ou renseigné', () => {
		expect.assertions(3);

		const absent = buildValidPayload();
		const withNull = buildValidPayload();
		withNull.accounts = [{ ...withNull.accounts[0], bankConnectionId: null } as never];
		const withValue = buildValidPayload();
		withValue.accounts = [{ ...withValue.accounts[0], bankConnectionId: 'bank-1' } as never];

		expect(backupExportSchema.safeParse(absent).success).toBe(true);
		expect(backupExportSchema.safeParse(withNull).success).toBe(true);
		expect(backupExportSchema.safeParse(withValue).success).toBe(true);
	});
});

describe('parseAnchorTransactionIds', () => {
	it('lit un tableau JSON de chaînes non vides', () => {
		expect.assertions(1);

		expect(parseAnchorTransactionIds(JSON.stringify(['a', 'b']))).toEqual(['a', 'b']);
	});

	it('rend une liste vide sur du JSON illisible ou non-tableau', () => {
		expect.assertions(3);

		expect(parseAnchorTransactionIds('not json')).toEqual([]);
		expect(parseAnchorTransactionIds('{"a":1}')).toEqual([]);
		expect(parseAnchorTransactionIds('"a"')).toEqual([]);
	});

	it('filtre les éléments qui ne sont pas des chaînes non vides', () => {
		expect.assertions(1);

		expect(parseAnchorTransactionIds('["ok", 42, "", null, "aussi"]')).toEqual(['ok', 'aussi']);
	});
});

describe('tags', () => {
	it('defaults both tag arrays to empty so an older export still restores', () => {
		expect.assertions(3);

		const payload = buildValidPayload() as Record<string, unknown>;
		delete payload.tags;
		delete payload.transactionTags;

		const parsed = backupExportSchema.safeParse(payload);

		expect(parsed.success).toBe(true);
		if (parsed.success) {
			expect(parsed.data.tags).toEqual([]);
			expect(parsed.data.transactionTags).toEqual([]);
		}
	});

	it('rejects a colorToken outside the closed palette set', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.tags = [{ id: 'file-clay', name: 'Portugal', colorToken: 'vigne9' }];

		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});

	it('rejects a raw hex smuggled in as a colorToken', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.tags = [{ id: 'file-clay', name: 'Portugal', colorToken: '#ff0000' }];

		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});

	it('rejects an undeclared field on a tag', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.tags = [
			{ id: 'file-clay', name: 'Portugal', colorToken: 'clay', userId: 'someone-else' } as never
		];

		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});

	it('accepts a pair array within the relative bound', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		// One transaction in the fixture, so the ceiling is MAX_TAGS_PER_TRANSACTION pairs.
		payload.transactionTags = Array.from({ length: MAX_TAGS_PER_TRANSACTION }, (_, i) => ({
			transactionId: payload.transactions[0].id,
			tagId: `file-tag-${i}`
		}));

		expect(backupExportSchema.safeParse(payload).success).toBe(true);
	});

	it('accepts a part array within the relative bound', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		// One transaction in the fixture, so the ceiling is MAX_SPLITS_PER_TRANSACTION parts.
		payload.transactionSplits = Array.from({ length: MAX_SPLITS_PER_TRANSACTION }, (_, i) => ({
			id: `file-split-${i}`,
			transactionId: payload.transactions[0].id,
			categoryId: 'file-cat-1',
			amountCents: -100,
			position: i,
			note: null
		}));

		expect(backupExportSchema.safeParse(payload).success).toBe(true);
	});

	// The upper half of the bound. A security review pointed out that only the lower one was
	// covered, which is exactly the "a check never seen to fail is not yet a check" shape: the
	// comparison read correctly by inspection and nothing had ever run it.
	it('rejects a part array amplified beyond what the transactions could legally carry', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactionSplits = Array.from({ length: MAX_SPLITS_PER_TRANSACTION + 1 }, (_, i) => ({
			id: `file-split-${i}`,
			transactionId: payload.transactions[0].id,
			categoryId: 'file-cat-1',
			amountCents: -100,
			position: i,
			note: null
		}));

		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});

	// WHICH GUARD ACTUALLY REFUSES A FRACTIONAL PART, asked rather than assumed. The per-part rule
	// in domain/allocation.ts refuses a non-safe integer, and adding it to the restore validator
	// leaves that conjunct UNREACHABLE there: `z.number().int()` bounds the value at
	// ±Number.MAX_SAFE_INTEGER and refuses a fraction, so a payload carrying one never reaches
	// assertReferentialIntegrity at all. Recorded here, at the guard that really fires, so a
	// future reader does not conclude from the restore tests that the validator is what stops it.
	//
	// The two conjuncts that ARE load-bearing in the restore are zero and opposite sign: this
	// schema accepts both, and backup.spec.ts covers them there.
	it('rejects a fractional part amount, and a non-safe integer, before any validator sees them', () => {
		expect.assertions(3);

		const withAmount = (amountCents: number) => {
			const payload = buildValidPayload();
			payload.transactionSplits = [
				{
					id: 'file-split-0',
					transactionId: payload.transactions[0].id,
					categoryId: 'file-cat-1',
					amountCents,
					position: 0,
					note: null
				}
			];
			return backupExportSchema.safeParse(payload).success;
		};

		expect(withAmount(-2_000.5)).toBe(false);
		expect(withAmount(-(Number.MAX_SAFE_INTEGER + 2))).toBe(false);
		// The control: an ordinary integer of the same shape is accepted, so the two refusals above
		// are about the value rather than about the fixture.
		expect(withAmount(-2_000)).toBe(true);
	});

	it('rejects a pair array amplified beyond what the transactions could legally carry', () => {
		expect.assertions(1);

		const payload = buildValidPayload();
		payload.transactionTags = Array.from({ length: MAX_TAGS_PER_TRANSACTION + 1 }, (_, i) => ({
			transactionId: payload.transactions[0].id,
			tagId: `file-tag-${i}`
		}));

		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});

	it('scales the relative bound with the number of transactions, refusing nothing legal', () => {
		expect.assertions(2);

		// Two transactions doubles the ceiling. An absolute bound could not do this without
		// either refusing a legal export or leaving an amplification through.
		const payload = buildValidPayload();
		payload.transactions = [
			payload.transactions[0],
			{ ...payload.transactions[0], id: 'tx-2', dedupeKey: 'dedupe-2' }
		];
		payload.transactionTags = Array.from({ length: MAX_TAGS_PER_TRANSACTION * 2 }, (_, i) => ({
			transactionId: 'tx-1',
			tagId: `file-tag-${i}`
		}));

		expect(backupExportSchema.safeParse(payload).success).toBe(true);

		payload.transactionTags.push({ transactionId: 'tx-1', tagId: 'file-tag-overflow' });
		expect(backupExportSchema.safeParse(payload).success).toBe(false);
	});
});

/**
 * #758 on the restore path. A backup carries dates as timestamps, `Date.parse` admits years from
 * before 0000 to beyond 9999, and each one lands in a `DateTime` column: MariaDB reads a year 0000
 * row back as 2000, PostgreSQL throws `22008` for it and reads a year 10000 row back as an Invalid
 * Date. The validator refuses what an engine cannot store faithfully, before any write, which is
 * the rule `MAX_PORTABLE_STRING` already applies to text.
 *
 * Breaks, each separately: the range refinement removed (red on every « refuses » case, which then
 * reads `success: true`); the classifier answering `invalid` for everything (red on the reason
 * assertions, separating « the user is told it is a date » from « told the file is corrupt »); the
 * classifier ignoring the other issues (red on the mixed case, separating « every reason is the
 * range » from « one of them is »).
 */
describe('restore refuses a year no engine stores faithfully', () => {
	it.each([
		'0000-01-16T00:00:00.000Z',
		'0050-06-15T00:00:00.000Z',
		'0999-12-31T23:59:59.999Z',
		'+010000-01-01T00:00:00.000Z'
	])('refuses a transaction dated %s, for the range reason', (date) => {
		expect.assertions(2);
		const payload = buildValidPayload();
		payload.transactions[0].date = date;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success).toBe(false);
		expect(result.success ? null : restoreRefusal(result.error)).toEqual({
			reason: 'date-out-of-range',
			kinds: ['transactions']
		});
	});

	it.each(['1000-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z'])(
		'accepts a transaction dated %s, a storable bound',
		(date) => {
			expect.assertions(1);
			const payload = buildValidPayload();
			payload.transactions[0].date = date;

			expect(backupExportSchema.safeParse(payload).success).toBe(true);
		}
	);

	/**
	 * Every date field, not only the transaction's: an import batch period is the column PostgreSQL
	 * threw on first in #758's measurement. Separates « the range is a property of the one backup
	 * date reader » from « bolted on to `transactions[].date` ».
	 */
	it('refuses an import batch period in year 0000, for the range reason', () => {
		expect.assertions(1);
		const payload = buildValidPayload();
		payload.importBatches[0].periodStart = '0000-01-16T00:00:00.000Z' as never;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success ? null : restoreRefusal(result.error)).toEqual({
			reason: 'date-out-of-range',
			kinds: ['importBatches']
		});
	});

	/**
	 * The sentence names every kind of record at fault, once each and in the file's order, so the
	 * owner of an export knows where to look. Separates « names both » from « names the first ».
	 */
	it('names every kind of record carrying an out-of-range date, once each', () => {
		expect.assertions(1);
		const payload = buildValidPayload();
		payload.importBatches[0].periodStart = '0000-01-16T00:00:00.000Z' as never;
		payload.importBatches[0].periodEnd = '0000-01-17T00:00:00.000Z' as never;
		payload.transactions[0].date = '0026-05-01T00:00:00.000Z';

		const result = backupExportSchema.safeParse(payload);

		expect(result.success ? null : restoreRefusal(result.error)).toEqual({
			reason: 'date-out-of-range',
			kinds: ['importBatches', 'transactions']
		});
	});

	/**
	 * A file with an out-of-range date AND another fault is not described by the date sentence: it
	 * would send the owner to fix one date and meet the refusal again. Separates « every issue is the
	 * range » from « one of them is ».
	 */
	it('calls a file invalid when the range is not its only fault', () => {
		expect.assertions(1);
		const payload = buildValidPayload();
		payload.transactions[0].date = '0026-05-01T00:00:00.000Z';
		payload.transactions[0].amountCents = 42.5;

		const result = backupExportSchema.safeParse(payload);

		expect(result.success ? null : restoreRefusal(result.error)).toEqual({ reason: 'invalid' });
	});

	/**
	 * A string that is not a date at all stays « corrupt »: the range sentence would tell the user the
	 * file holds a date it does not hold. Separates the two reasons.
	 */
	it('keeps an unparseable date as invalid, not out of range', () => {
		expect.assertions(1);
		const payload = buildValidPayload();
		payload.transactions[0].date = 'pas-une-date';

		const result = backupExportSchema.safeParse(payload);

		expect(result.success ? null : restoreRefusal(result.error)).toEqual({ reason: 'invalid' });
	});
});

describe("an account's archived state and institution (#1176)", () => {
	function withAccountFields(fields: Record<string, unknown>) {
		const payload = buildValidPayload();
		payload.accounts = [{ ...payload.accounts[0], ...fields } as never];
		return backupExportSchema.safeParse(payload);
	}

	/** Where each issue points, so a refusal is asserted by its field and not by its existence. */
	function issuePaths(result: ReturnType<typeof withAccountFields>): string[] {
		return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
	}

	it('accepts an archived account', () => {
		expect(issuePaths(withAccountFields({ archivedAt: '2026-04-07T09:30:15.250Z' }))).toEqual([]);
	});

	it('accepts an account that was never archived', () => {
		expect(issuePaths(withAccountFields({ archivedAt: null }))).toEqual([]);
	});

	it('refuses an archivedAt that is not a date, at that field', () => {
		expect(issuePaths(withAccountFields({ archivedAt: 'yesterday' }))).toEqual([
			'accounts.0.archivedAt'
		]);
	});

	it('names accounts when an archivedAt is outside the years the app stores', () => {
		// SEPARATES « accounts is a restore date kind » FROM the generic refusal, which tells the
		// member nothing about which record to fix. Found by pass B on #1176.
		const result = withAccountFields({ archivedAt: '0001-01-01T00:00:00.000Z' });

		expect(result.success ? null : restoreRefusal(result.error)).toEqual({
			reason: 'date-out-of-range',
			kinds: ['accounts']
		});
	});

	it('refuses an institution or a discriminant written into an account', () => {
		// The restore derives the institution from the source, so a file stating one is hand edited;
		// the discriminant is excluded from the plaintext file by design. Both are unknown keys.
		for (const smuggled of [{ institution: 'Revolut' }, { discriminant: '4417' }]) {
			const result = withAccountFields(smuggled);
			expect(
				result.success ? [] : result.error.issues.map((issue) => [issue.code, issue.path.join('.')])
			).toEqual([['unrecognized_keys', 'accounts.0']]);
		}
	});
});

// #1452: a typed rate restores only as a row the rates screen could have written.
describe('backupExportSchema memberRates', () => {
	const rate = { currency: 'GBP', date: '2026-11-27T00:00:00.000Z', rate: '0.834' };
	const parse = (memberRates: unknown[]) =>
		backupExportSchema.safeParse({ ...buildValidPayload(), memberRates }).success;

	it('accepts a rate keyed by its calendar day, and a file without the key', () => {
		expect([parse([rate]), backupExportSchema.safeParse(buildValidPayload()).success]).toEqual([
			true,
			true
		]);
	});

	it.each([
		['a time of day', { ...rate, date: '2026-11-27T12:00:00.000Z' }],
		['the euro, which is the anchor', { ...rate, currency: 'EUR' }],
		['a code that is no currency', { ...rate, currency: 'XYZ' }],
		['a zero rate', { ...rate, rate: '0' }],
		['a comma decimal', { ...rate, rate: '0,834' }],
		['a year no engine stores', { ...rate, date: '0026-11-27T00:00:00.000Z' }],
		[
			'an expanded year, the same instant as a plain one',
			{ ...rate, date: '+002026-11-27T00:00:00.000Z' }
		],
		['a day the calendar does not have', { ...rate, date: '2026-02-30T00:00:00.000Z' }]
	])('refuses %s', (_name, bad) => {
		expect(parse([bad])).toBe(false);
	});

	it('refuses two rates for one currency and date', () => {
		expect(parse([rate, { ...rate, rate: '0.9' }])).toBe(false);
	});

	// #1569: an unbounded array let one restore load 250k rates every rates read then scanned.
	it('accepts the import cap and refuses one rate past it', () => {
		const many = (n: number) =>
			Array.from({ length: n }, (_, i) => ({
				...rate,
				date: new Date(Date.UTC(1950, 0, 1) + i * 86_400_000).toISOString()
			}));
		expect([
			parse(many(MAX_IMPORTED_MEMBER_RATES)),
			parse(many(MAX_IMPORTED_MEMBER_RATES + 1))
		]).toEqual([true, false]);
	});
});

describe('backupExportSchema memberRates, the restore sentence', () => {
	const rate = { currency: 'GBP', date: '2026-11-27T00:00:00.000Z', rate: '0.834' };
	const refusal = (date: string) => {
		const result = backupExportSchema.safeParse({
			...buildValidPayload(),
			memberRates: [{ ...rate, date }]
		});
		return result.success ? null : restoreRefusal(result.error);
	};

	// Code review: the object-level check must not turn a year no engine stores into a generic
	// refusal; the member is told which kind of record holds the date.
	it('names exchange rates for a year no engine stores', () => {
		expect(refusal('0026-11-27T00:00:00.000Z')).toEqual({
			reason: 'date-out-of-range',
			kinds: ['memberRates']
		});
	});

	// The form refuses a date after today; a restored file must not schedule a silent override.
	it('refuses a rate dated after today', () => {
		expect(refusal('2999-01-01T00:00:00.000Z')).not.toBeNull();
	});
});

// #1483: a base currency restores only as a code the settings picker could have written.
describe('backupExportSchema baseCurrency', () => {
	const parse = (baseCurrency: unknown) =>
		backupExportSchema.safeParse({ ...buildValidPayload(), baseCurrency }).success;

	it('accepts a listed code, the euro included, and a file without the key', () => {
		expect([
			parse('GBP'),
			parse('EUR'),
			backupExportSchema.safeParse(buildValidPayload()).success
		]).toEqual([true, true, true]);
	});

	it.each([
		['a code that is no currency', 'XYZ'],
		['a lower-case code', 'gbp'],
		['an empty string', ''],
		['a number', 826],
		['null', null]
	])('refuses %s, naming the key', (_name, bad) => {
		const result = backupExportSchema.safeParse({ ...buildValidPayload(), baseCurrency: bad });
		expect(result.success ? [] : result.error.issues.map((issue) => issue.path[0])).toEqual([
			'baseCurrency'
		]);
	});
});

// #1882: names are read at the restore; the shape and the size are held here.
describe('backupExportSchema dashboardLayout', () => {
	const parse = (dashboardLayout: unknown) =>
		backupExportSchema.safeParse({ ...buildValidPayload(), dashboardLayout }).success;
	const empty = { grid: null, order: null, hidden: [] };
	const tile = { name: 'bills', x: 0, w: 12, h: 9 };

	it('accepts a layout, one naming a later block, none, and a file without the key', () => {
		expect([
			parse({ grid: [tile, { ...tile, name: 'weather' }], order: ['weather'], hidden: [] }),
			parse(null),
			backupExportSchema.safeParse(buildValidPayload()).success
		]).toEqual([true, true, true]);
	});

	it.each([
		['a text', 'bills'],
		['a missing list', { grid: null, order: null }],
		['a name that is no text', { ...empty, order: [1] }],
		['more names than any version has', { ...empty, order: Array(51).fill('bills') }],
		['more tiles than any version has', { ...empty, grid: Array(51).fill(tile) }],
		['a tile whose width is no whole number', { ...empty, grid: [{ ...tile, w: 1.5 }] }],
		['a name of any length', { ...empty, hidden: ['x'.repeat(51)] }]
	])('refuses %s', (_name, bad) => {
		expect(parse(bad)).toBe(false);
	});
});

// #1458: the settings restore only as a row the alerts screen could have written.
describe('backupExportSchema alertSettings', () => {
	const settings = {
		consentExpiry: true,
		weeklyDigest: false,
		budgetLimit: true,
		largeChargeCents: 1_000_000_000_000,
		lowBalanceCents: -10_000_000_000_000,
		unusualPercent: 50,
		unusualFromCents: 1_000_000_000_000,
		currency: 'EUR',
		exponent: 2
	};
	const parse = (...alertSettings: unknown[]) =>
		backupExportSchema.safeParse({ ...buildValidPayload(), alertSettings }).success;

	it('accepts the thresholds at their bounds, none at all, and a file without the key', () => {
		const file = backupExportSchema.parse(buildValidPayload());
		expect([
			parse(settings),
			parse({ ...settings, largeChargeCents: null, lowBalanceCents: null }),
			parse({ ...settings, lowBalanceCents: 0 }),
			parse({
				...settings,
				largeChargeCents: 10_000_000_000,
				lowBalanceCents: 100_000_000_000,
				unusualPercent: null,
				unusualFromCents: null,
				currency: 'JPY',
				exponent: 0
			}),
			file.alertSettings
		]).toEqual([true, true, true, true, []]);
	});

	it.each([
		['a charge of zero', { largeChargeCents: 0 }],
		['a negative charge', { largeChargeCents: -1 }],
		['a charge past what the form takes', { largeChargeCents: 1_000_000_000_001 }],
		['a balance past what the form takes', { lowBalanceCents: -10_000_000_000_001 }],
		['an increase the form does not offer', { unusualPercent: 31 }],
		['an unusual amount of zero', { unusualFromCents: 0 }],
		['an unusual amount past what the form takes', { unusualFromCents: 1_000_000_000_001 }],
		['an exponent that is not the currency’s', { exponent: 0 }],
		['a code that is no currency', { currency: 'XYZ' }],
		['a font over the size limit', { font: 'A'.repeat(1_100_000) }],
		['a key it does not know', { userId: 'someone-else' }]
	])('refuses %s', (_name, change) => {
		expect(parse({ ...settings, ...change })).toBe(false);
	});

	it('gives a file written before the unusual spending choice its default (#1739)', () => {
		const { unusualPercent: _percent, unusualFromCents: _from, ...older } = settings;
		const file = backupExportSchema.parse({ ...buildValidPayload(), alertSettings: [older] });
		expect(file.alertSettings[0]).toMatchObject({ unusualPercent: 30, unusualFromCents: null });
	});

	it('refuses two rows for one member', () => {
		expect(parse(settings, settings)).toBe(false);
	});
});

/**
 * What refusing a file costs, and how many rows restored one statement at a time it may hold
 * (#1436, ASVS v5.0.0-15.2.2).
 */
describe('parseBackupExport, the cost of a file', () => {
	it('stops at the first faults of a file that is wrong all the way down', () => {
		const rows = Array.from({ length: 5_000 }, () => ({}));
		const result = parseBackupExport({
			...buildValidPayload(),
			transactions: rows,
			netWorthSnapshots: rows
		});
		expect(result.success).toBe(false);
		// The last row read may bring all of its own faults.
		expect(result.error?.issues.length).toBeLessThan(MAX_REPORTED_ISSUES + 50);
		expect(result.error?.issues[0].path).toEqual(['transactions', 0, 'id']);
	});

	it('refuses an endless position name as fast as any other', () => {
		const started = performance.now();
		const result = parseBackupExport({
			...buildValidPayload(),
			netWorthAccounts: [
				{
					id: 'n1',
					name: 'Shares',
					type: 'investment',
					balanceCents: 100,
					deletedAt: null,
					cashCents: 0,
					positions: [
						{
							name: `a${'\u0301\u0316'.repeat(40_000)}`,
							quantity: '1',
							price: '1',
							pricedOn: '2026-12-30',
							paidCents: null
						}
					]
				}
			]
		});
		expect(result.error?.issues.map(({ path }) => path.join('.'))).toContain(
			'netWorthAccounts.0.positions.0.name'
		);
		expect(performance.now() - started).toBeLessThan(1000);
	});

	it('still reads every fault of a file with a few', () => {
		const payload = buildValidPayload();
		const result = parseBackupExport({
			...payload,
			transactions: [...payload.transactions, { ...payload.transactions[0], date: 'soon' }],
			tags: [{ id: 'x' }],
			userEmail: 1
		});
		expect(new Set(result.error?.issues.map((issue) => issue.path[0]))).toEqual(
			new Set(['transactions', 'tags', 'userEmail'])
		);
	});

	it.each([20, 1_500])('names every kind of record at fault when only dates are: %i', (length) => {
		const payload = buildValidPayload();
		const early = '0999-01-01T00:00:00.000Z';
		const result = parseBackupExport({
			...payload,
			transactions: Array.from({ length }, () => ({ ...payload.transactions[0], date: early })),
			importBatches: [{ ...payload.importBatches[0], periodStart: early }]
		});
		expect(restoreRefusal(result.error!)).toEqual({
			reason: 'date-out-of-range',
			kinds: expect.arrayContaining(['transactions', 'importBatches'])
		});
	});

	it('refuses an account id longer than a column can hold', () => {
		const payload = buildValidPayload();
		const file = (id: string) => ({ ...payload, accounts: [{ ...payload.accounts[0], id }] });
		expect(parseBackupExport(file('a'.repeat(191))).success).toBe(true);
		expect(parseBackupExport(file('a'.repeat(192))).success).toBe(false);
	});

	it('names a count only when it is the only fault', () => {
		const payload = buildValidPayload();
		const accounts = Array.from({ length: MAX_RESTORED.accounts + 1 }, () => payload.accounts[0]);
		const refused = parseBackupExport({ ...payload, accounts, userEmail: 1 }).error!;
		expect(restoreRefusal(refused)).toEqual({ reason: 'invalid' });
	});

	it('stops at the same number of faults in a list the file may leave out', () => {
		const payload = buildValidPayload();
		const netWorthSnapshots = Array.from({ length: 1_500 }, () => ({}));
		const refused = parseBackupExport({ ...payload, netWorthSnapshots }).error!;
		expect(refused.issues.length).toBeLessThan(MAX_REPORTED_ISSUES + 50);
	});

	it('counts the tags of a rule before reading them', () => {
		const payload = buildValidPayload();
		const result = parseBackupExport({
			...payload,
			categoryRules: [{ ...payload.categoryRules[0], tagIds: Array.from({ length: 500 }, () => 1) }]
		});
		expect(result.error?.issues).toHaveLength(1);
	});

	const one: Record<keyof typeof MAX_RESTORED, unknown> = {
		accounts: buildValidPayload().accounts[0],
		categories: buildValidPayload().categories[0],
		importBatches: buildValidPayload().importBatches[0],
		categoryRules: buildValidPayload().categoryRules[0],
		tags: buildValidPayload().tags[0],
		netWorthAccounts: {
			id: 'nw',
			name: 'House',
			type: NET_WORTH_ACCOUNT_TYPES[0],
			balanceCents: 1,
			deletedAt: null
		},
		bankConnections: {
			id: 'c',
			provider: 'enablebanking',
			status: 'active',
			consentExpiresAt: null,
			lastSyncAt: null
		},
		receipts: {
			id: 'r',
			transactionId: 'tx-1',
			fileName: 'ticket.pdf',
			format: 'pdf',
			sizeBytes: 1,
			sha256: '0'.repeat(64)
		}
	};

	it.each(Object.entries(MAX_RESTORED))('reads %s up to %i, and refuses one more', (key, max) => {
		const file = (count: number) => ({
			...buildValidPayload(),
			[key]: Array.from({ length: count }, () => one[key as keyof typeof MAX_RESTORED])
		});
		expect(parseBackupExport(file(max)).error?.issues).toBeUndefined();
		expect(parseBackupExport(file(max + 1)).error?.issues).toMatchObject([
			{ code: 'too_big', path: [key] }
		]);
		const refused = parseBackupExport(file(max + 1)).error!;
		expect(restoreRefusal(refused)).toEqual({ reason: 'too-many', kind: key });
	});
});

// #1722: a restored look is one the settings page could have saved.
describe('backupExportSchema pdfStyles', () => {
	const style = { style: DEFAULT_PDF_STYLE, logoPng: null, font: null };
	const styled = (over: object) => ({ style: { ...DEFAULT_PDF_STYLE, ...over } });
	const parse = (...pdfStyles: unknown[]) =>
		backupExportSchema.safeParse({ ...buildValidPayload(), pdfStyles }).success;

	it('accepts one look, with or without a logo, and a file without the key', () => {
		const file = backupExportSchema.parse(buildValidPayload());
		expect([parse(style), parse({ ...style, logoPng: 'iVBOR' }), file.pdfStyles]).toEqual([
			true,
			true,
			[]
		]);
	});

	it.each([
		['a face that is not offered', styled({ face: 'comic' })],
		['a colour that is a name', styled({ accent: 'red' })],
		['a title over the size limit', styled({ title: 'x'.repeat(61) })],
		['no look at all', { style: undefined }],
		['a logo over the size limit', { logoPng: 'A'.repeat(700_000) }],
		['a font over the size limit', { font: 'A'.repeat(1_100_000) }],
		['a key it does not know', { userId: 'someone-else' }]
	])('refuses %s', (_name, change) => {
		expect(parse({ ...style, ...change })).toBe(false);
	});

	it('refuses two looks for one member', () => {
		expect(parse(style, style)).toBe(false);
	});
});

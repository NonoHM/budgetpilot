import { isPriceSource } from '$lib/domain/priceSources';
import { storedUnusualPercent } from '$lib/domain/alerts';
import { LOAN_COLUMNS } from '$lib/server/net-worth/loan';
import { storedPdfStyle } from '$lib/pdf/style';
import { error } from '@sveltejs/kit';
import { isStoredRuleDirection, type RuleDirection } from '$lib/domain/ruleConditions';
import * as m from '$lib/paraglide/messages';
import {
	amountSignFields,
	storedAmountSign,
	storedLayers
} from '$lib/server/import/mapping/layers';
import { categorySetBy } from '$lib/domain/categorySetBy';
import { prisma } from '$lib/server/db';
import type { BackupExport } from './schema';
import type { FlowCadence } from '$lib/domain/forecast';
import { dashboardBlocks } from '$lib/domain/dashboardLayout';

type TransactionKind = BackupExport['transactions'][number]['type'];
type CategorizationRuleKind = BackupExport['categorizationRules'][number]['type'];
type NetWorthAccountTypeExport = BackupExport['netWorthAccounts'][number]['type'];
type BankConnectionStatusExport = BackupExport['bankConnections'][number]['status'];
// `direction` is a plain String column (FlowDirection lives in the domain, not in the DB), so
// the export narrows it to the two values the backup schema accepts. `kind` needs no such cast:
// it is a Prisma enum and already has the exact literal type.
type RecurringActionDirectionExport = BackupExport['recurringStreamActions'][number]['direction'];
type TagColorTokenExport = BackupExport['tags'][number]['colorToken'];

/**
 * Builds the full export of a user's data, strictly scoped by `userId`.
 * The returned ids are the DB's real cuids: this is fine because on import they are
 * regenerated anyway and never reinjected as-is (see import.ts).
 */
export async function buildBackupExport(userId: string): Promise<BackupExport> {
	const [
		user,
		accounts,
		categories,
		importBatches,
		columnMappings,
		transactions,
		deletedTransactions,
		monthlyBudgets,
		categoryRules,
		categorizationRules,
		categoryNatureMappings,
		netWorthAccounts,
		netWorthSnapshots,
		savingsGoals,
		bankConnections,
		recurringStreamActions,
		scheduledTransactions,
		tags,
		transactionTags,
		transactionSplits,
		memberRates,
		receipts,
		alertSettings,
		pdfStyles
	] = await Promise.all([
		prisma.user.findUniqueOrThrow({
			where: { id: userId },
			select: {
				email: true,
				baseCurrency: true,
				dashboardLayout: true,
				firstName: true,
				lastName: true,
				birthDate: true
			}
		}),
		prisma.account.findMany({
			where: { userId },
			select: {
				id: true,
				name: true,
				currency: true,
				exponent: true,
				source: true,
				netWorthAccountId: true,
				bankConnectionId: true,
				providerAccountId: true,
				providerCashAccountType: true,
				archivedAt: true,
				openingDate: true,
				openingBalanceCents: true,
				statementDate: true,
				statementBalanceCents: true
			}
		}),
		prisma.category.findMany({
			where: { userId },
			select: { id: true, name: true }
		}),
		prisma.importBatch.findMany({
			where: { userId },
			select: {
				id: true,
				source: true,
				fileName: true,
				profile: true,
				rowCount: true,
				importedRows: true,
				duplicateRows: true,
				invalidRows: true,
				periodStart: true,
				periodEnd: true
			}
		}),
		prisma.columnMapping.findMany({
			where: { userId },
			select: {
				fingerprint: true,
				matchBy: true,
				dateColumn: true,
				labelColumn: true,
				amountColumn: true,
				categoryColumn: true,
				dateIndex: true,
				labelIndex: true,
				amountIndex: true,
				categoryIndex: true,
				columnCount: true,
				useCount: true,
				dateLayer: true,
				labelLayer: true,
				amountLayer: true,
				categoryLayer: true,
				layersKey: true,
				amountSign: true,
				amountSignAccountId: true
			}
		}),
		prisma.transaction.findMany({
			where: { userId },
			select: {
				id: true,
				accountId: true,
				categoryId: true,
				importBatchId: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				source: true,
				notes: true,
				memberNote: true,
				bankOperationType: true,
				manualCategory: true,
				manualCategoryKey: true,
				manualCategorySource: true,
				manualCategorySourceKey: true,
				natureManual: true,
				dedupeKey: true,
				metadataJson: true,
				transferPairId: true
			}
		}),
		prisma.deletedTransaction.findMany({
			where: { userId },
			orderBy: { id: 'asc' },
			select: { accountId: true, keyHash: true, date: true }
		}),
		prisma.monthlyBudget.findMany({
			where: { userId },
			select: {
				id: true,
				categoryName: true,
				amountCents: true,
				carryFromMonth: true,
				currency: true,
				exponent: true
			}
		}),
		// In the matcher's own order (rules.ts), and with `createdAt`, because that order IS the rule
		// priority: a restore writing rows in read order, under one timestamp, let a different rule
		// win on every later import (#1173).
		prisma.categoryRule.findMany({
			where: { userId },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: {
				id: true,
				name: true,
				matchText: true,
				targetCategory: true,
				targetNature: true,
				isRegex: true,
				enabled: true,
				defaultRuleKey: true,
				createdAt: true,
				accountId: true,
				direction: true,
				amountMinMinor: true,
				amountMaxMinor: true,
				amountCurrency: true,
				amountExponent: true,
				tags: { select: { tagId: true } }
			}
		}),
		prisma.categorizationRule.findMany({
			where: { userId },
			select: { id: true, pattern: true, targetCategory: true, type: true, active: true }
		}),
		prisma.categoryNatureMapping.findMany({
			where: { userId },
			select: { id: true, categoryName: true, nature: true }
		}),
		// Includes soft-deleted accounts (deletedAt set) so their history round-trips through
		// a restore rather than being silently dropped.
		prisma.netWorthAccount.findMany({
			where: { userId },
			select: {
				id: true,
				name: true,
				type: true,
				balanceCents: true,
				currency: true,
				exponent: true,
				deletedAt: true,
				cashCents: true,
				positions: {
					where: { userId },
					orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
					select: {
						name: true,
						quantity: true,
						price: true,
						pricedOn: true,
						paidCents: true,
						quotedPrice: true,
						quotedCurrency: true,
						priceSource: true,
						priceCode: true
					}
				}
			}
		}),
		prisma.netWorthSnapshot.findMany({
			where: { userId },
			// The restore gives new ids in this order, and the id decides between two at one instant.
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
			select: {
				id: true,
				accountId: true,
				type: true,
				balanceCents: true,
				currency: true,
				exponent: true,
				capturedAt: true,
				...LOAN_COLUMNS
			}
		}),
		// Includes soft-deleted goals? No — deleted goals are intentionally dropped, consistent
		// with every other soft-deletable model except NetWorthAccount (whose deletion must
		// preserve snapshot history; a deleted goal has no such dependent history to preserve).
		prisma.savingsGoal.findMany({
			where: { userId, deletedAt: null },
			select: {
				id: true,
				name: true,
				targetAmountCents: true,
				netWorthAccountId: true,
				currentAmountCents: true,
				startingBalanceCents: true,
				currency: true,
				exponent: true,
				targetDate: true,
				reachedAt: true,
				reachedBannerDismissedAt: true
			}
		}),
		// Non-sensitive metadata ONLY: credentialsEncrypted and providerSessionId must
		// never leave the DB through an export (the backup schema also rejects them).
		prisma.bankConnection.findMany({
			where: { userId },
			select: {
				id: true,
				provider: true,
				status: true,
				aspspName: true,
				aspspCountry: true,
				consentExpiresAt: true,
				lastSyncAt: true,
				lastCompleteSyncAt: true
			}
		}),
		prisma.recurringStreamAction.findMany({
			where: { userId },
			select: {
				id: true,
				kind: true,
				direction: true,
				normalizedLabel: true,
				label: true,
				anchorTransactionIds: true,
				dueDate: true,
				createdAt: true,
				updatedAt: true
			}
		}),
		prisma.scheduledTransaction.findMany({
			where: { userId },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: {
				id: true,
				label: true,
				direction: true,
				amountCents: true,
				currency: true,
				exponent: true,
				cadence: true,
				firstDate: true,
				createdAt: true
			}
		}),
		prisma.tag.findMany({
			where: { userId },
			select: { id: true, name: true, colorToken: true }
		}),
		// Scoped through the transaction rather than a userId column, because TransactionTag has
		// none by design: a link's owner is its transaction's owner (see the model comment). This
		// is the only place the export reaches a row without a userId of its own.
		//
		// BOTH sides are scoped, not just the transaction, and that second conjunct is not
		// redundant. "A link's tag and its transaction have the same owner" is an invariant the
		// write path maintains and NO constraint enforces: the two foreign keys are independent,
		// and there is no composite key tying Tag.userId to Transaction.userId. Scoping only the
		// transaction would mean a single bad write anywhere ever emits a pair whose tagId is
		// absent from the `tags` array above, and assertReferentialIntegrity refuses exactly that
		// on the way back in. The user's own export would become permanently unrestorable. Both
		// columns are indexed, so agreeing by construction costs nothing.
		prisma.transactionTag.findMany({
			where: { transaction: { userId }, tag: { userId } },
			select: { transactionId: true, tagId: true }
		}),
		// Same shape and the same two conjuncts as transactionTags above, for the same reason:
		// TransactionSplit has no userId of its own, and "a part's category and its transaction
		// have the same owner" is an invariant the write path maintains and NO constraint
		// enforces. The two foreign keys are independent; nothing ties Category.userId to
		// Transaction.userId. Scoping only the transaction would let one bad write anywhere emit
		// a part whose categoryId is absent from the `categories` array, which
		// assertReferentialIntegrity refuses on the way back in — making the user's own export
		// permanently unrestorable. Both columns are indexed, so agreeing by construction is free.
		//
		// Ordered so the payload is stable across exports: a diff between two backups of an
		// unchanged database should be empty, and `position` is user-visible (it decides which
		// part carries the rounding cent).
		prisma.transactionSplit.findMany({
			where: { transaction: { userId }, category: { userId } },
			select: {
				id: true,
				transactionId: true,
				categoryId: true,
				amountCents: true,
				position: true,
				note: true
			},
			orderBy: [{ transactionId: 'asc' }, { position: 'asc' }]
		}),
		prisma.memberRate.findMany({
			where: { userId },
			select: { currency: true, date: true, rate: true }
		}),
		prisma.receipt.findMany({
			where: { userId },
			select: {
				id: true,
				createdAt: true,
				transactionId: true,
				fileName: true,
				format: true,
				sizeBytes: true,
				sha256: true
			},
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
		}),
		prisma.alertSettings.findMany({
			where: { userId },
			select: {
				consentExpiry: true,
				weeklyDigest: true,
				budgetLimit: true,
				largeChargeCents: true,
				lowBalanceCents: true,
				unusualPercent: true,
				unusualFromCents: true,
				currency: true,
				exponent: true
			}
		}),
		prisma.pdfStyle.findMany({
			where: { userId },
			select: { style: true, logoPng: true, font: true }
		})
	]);

	return {
		formatVersion: 1,
		exportedAt: new Date().toISOString(),
		userEmail: user.email,
		baseCurrency: user.baseCurrency,
		profile: {
			firstName: user.firstName,
			lastName: user.lastName,
			birthDate: user.birthDate?.toISOString() ?? null
		},
		dashboardLayout: user.dashboardLayout ? dashboardBlocks.stored(user.dashboardLayout) : null,
		accounts: accounts.map((account) => ({
			...account,
			archivedAt: account.archivedAt ? account.archivedAt.toISOString() : null,
			openingDate: account.openingDate?.toISOString() ?? null,
			statementDate: account.statementDate?.toISOString() ?? null
		})),
		// No `defaultKey`. The schema still ACCEPTS one so that a file written before #162
		// restores unchanged, but nothing emits one any more: the stored name is the name, so
		// there is no second identity for a backup to carry.
		categories,
		// No `id`: nothing references a mapping, so it restores as a fresh row keyed by its own
		// (userId, fingerprint). `lastUsedAt` is left out for the same reason `useCount` is kept:
		// the count is what the recap sentence reports, the timestamp is not portable state worth
		// carrying across a restore.
		//
		// `matchBy` is narrowed rather than cast. The column is a string in the database and the
		// only writer is the validated store, so a row carrying anything else is corruption; a cast
		// would put it in the payload and let the restore refuse it later, on the user's machine,
		// as a malformed backup. Refusing at export names the row instead.
		// The layers go out through their one reader (#1207): a layer whose key no longer matches its
		// columns is exported unknown rather than as a fact. The key itself is not carried; the
		// restore recomputes it from the columns it writes.
		// The kept sign answer the same way (#1294), through `storedAmountSign`: the raw columns never
		// leave by the spread, and an answer whose key no longer matches goes out as none.
		columnMappings: columnMappings.map(
			({ layersKey, amountSign, amountSignAccountId, ...mapping }) => {
				const kept = storedAmountSign({ ...mapping, amountSign, amountSignAccountId, layersKey });
				return {
					...mapping,
					matchBy: assertMatchBy(mapping.matchBy, mapping.fingerprint),
					...storedLayers({ ...mapping, amountSign, amountSignAccountId, layersKey }),
					...amountSignFields(kept)
				};
			}
		),
		// ALWAYS EMPTY since the memory was keyed on the file's account identifier (#599): a
		// remembered account is not carried by a backup at all. See `importSourceSignatures` in
		// ./schema.ts for why the key is still written.
		importSourceSignatures: [],
		importBatches: importBatches.map((batch) => ({
			...batch,
			periodStart: batch.periodStart ? batch.periodStart.toISOString() : null,
			periodEnd: batch.periodEnd ? batch.periodEnd.toISOString() : null
		})),
		transactions: transactions.map(
			({ manualCategoryKey, manualCategorySource, manualCategorySourceKey, ...transaction }) => {
				// The author as `categorySetBy` reads it, never the raw column (#1013): a stale author
				// leaves as unknown, so an export then a restore cannot turn it into a fresh one.
				const setBy = categorySetBy({
					manualCategoryKey,
					manualCategorySource,
					manualCategorySourceKey
				});
				return {
					...transaction,
					manualCategorySource: setBy === 'unknown' ? null : setBy,
					date: transaction.date.toISOString(),
					type: transaction.type as TransactionKind
				};
			}
		),
		monthlyBudgets,
		categoryRules: withKnownDirection(categoryRules).map(({ tags, ...rule }) => ({
			...rule,
			tagIds: tags.map((link) => link.tagId),
			createdAt: rule.createdAt.toISOString()
		})),
		categorizationRules: categorizationRules.map((rule) => ({
			...rule,
			type: rule.type as CategorizationRuleKind
		})),
		categoryNatureMappings,
		netWorthAccounts: netWorthAccounts.map(({ cashCents, positions, ...account }) => ({
			...account,
			...(positions.length > 0 && {
				cashCents: cashCents ?? 0,
				// A price in the account's currency has nothing beside it.
				positions: positions.map(
					({ quotedPrice, quotedCurrency, priceSource, priceCode, ...position }) => ({
						...position,
						...(quotedPrice && quotedCurrency && { quotedPrice, quotedCurrency }),
						...(isPriceSource(priceSource) && priceCode && { priceSource, priceCode })
					})
				)
			}),
			type: account.type as NetWorthAccountTypeExport,
			deletedAt: account.deletedAt ? account.deletedAt.toISOString() : null
		})),
		netWorthSnapshots: netWorthSnapshots.map((snapshot) => ({
			...snapshot,
			type: snapshot.type as NetWorthAccountTypeExport,
			capturedAt: snapshot.capturedAt.toISOString()
		})),
		savingsGoals: savingsGoals.map((goal) => ({
			...goal,
			targetDate: goal.targetDate ? goal.targetDate.toISOString() : null,
			reachedAt: goal.reachedAt ? goal.reachedAt.toISOString() : null,
			reachedBannerDismissedAt: goal.reachedBannerDismissedAt
				? goal.reachedBannerDismissedAt.toISOString()
				: null
		})),
		bankConnections: bankConnections.map((connection) => ({
			...connection,
			status: connection.status as BankConnectionStatusExport,
			consentExpiresAt: connection.consentExpiresAt
				? connection.consentExpiresAt.toISOString()
				: null,
			lastSyncAt: connection.lastSyncAt ? connection.lastSyncAt.toISOString() : null,
			lastCompleteSyncAt: connection.lastCompleteSyncAt
				? connection.lastCompleteSyncAt.toISOString()
				: null
		})),
		recurringStreamActions: recurringStreamActions.map((action) => ({
			...action,
			direction: action.direction as RecurringActionDirectionExport,
			dueDate: action.dueDate ? action.dueDate.toISOString() : null,
			createdAt: action.createdAt.toISOString(),
			updatedAt: action.updatedAt.toISOString()
		})),
		scheduledTransactions: scheduledTransactions.map((schedule) => ({
			...schedule,
			// The write path accepts only the closed lists and a magnitude in the manual range; a
			// row outside them was not written by this app, and the schema refuses it on restore.
			direction: schedule.direction as 'income' | 'expense',
			cadence: schedule.cadence as FlowCadence,
			amountCents: Number(schedule.amountCents),
			firstDate: schedule.firstDate.toISOString(),
			createdAt: schedule.createdAt.toISOString()
		})),
		tags: tags.map((tag) => ({
			...tag,
			// `colorToken` is a plain String column; the backup schema accepts only the closed
			// palette set. A row holding anything else cannot have been written by this app.
			colorToken: tag.colorToken as TagColorTokenExport
		})),
		transactionTags,
		transactionSplits,
		deletedTransactions: deletedTransactions.map((row) => ({
			...row,
			date: row.date.toISOString()
		})),
		memberRates: memberRates.map((rate) => ({ ...rate, date: rate.date.toISOString() })),
		receipts: receipts.map(({ createdAt, ...receipt }) =>
			receipt.transactionId ? receipt : { ...receipt, createdAt: createdAt.toISOString() }
		),
		alertSettings: alertSettings.map((row) => ({
			...row,
			unusualPercent: storedUnusualPercent(row.unusualPercent)
		})),
		pdfStyles: pdfStyles.map(({ style, logoPng, font }) => ({
			style: storedPdfStyle(style),
			logoPng: logoPng && Buffer.from(logoPng).toString('base64'),
			font: font && Buffer.from(font).toString('base64')
		}))
	};
}

/**
 * Narrows a stored `matchBy` to the union the payload declares, refusing anything else.
 *
 * The only writer is `saveColumnMapping`, which validates, so an unexpected value means the row
 * was written by something that bypassed it. Throwing here is the loud half of that discovery.
 */
/**
 * #1615: the restore refuses a whole file over one unknown direction, so none is written. The
 * message goes to the member who owns the rules.
 */
function withKnownDirection<T extends { name: string; direction: string | null }>(
	rules: T[]
): (T & { direction: RuleDirection | null })[] {
	const known = rules.filter((rule): rule is T & { direction: RuleDirection | null } =>
		isStoredRuleDirection(rule.direction)
	);
	if (known.length === rules.length) return known;
	const unknown = rules.filter((rule) => !isStoredRuleDirection(rule.direction));
	const names = unknown.map((rule) => rule.name).join(', ');
	error(
		409,
		unknown.length === 1
			? m.backup_export_error_rule_direction_one({ names })
			: m.backup_export_error_rule_direction_many({ names })
	);
}

function assertMatchBy(value: string, fingerprint: string): 'name' | 'position' {
	if (value === 'name' || value === 'position') return value;
	throw new Error(
		`column mapping ${fingerprint.slice(0, 12)} has an unknown matchBy (${JSON.stringify(value)}); it was not written through saveColumnMapping`
	);
}

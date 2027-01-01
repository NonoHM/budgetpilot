import { amountSignFields, layersKeyOf, producibleLayers } from '$lib/server/import/mapping/layers';
import { DEFAULT_CURRENCY, DEFAULT_EXPONENT } from '$lib/domain/money';
import { newMemberCurrency } from '$lib/server/money/newMemberCurrency';
import { randomBytes, randomUUID } from 'node:crypto';
import * as m from '$lib/paraglide/messages';
import { cleanPdfFiles } from '$lib/server/pdf/style';
import { prisma } from '$lib/server/db';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { dashboardBlocks } from '$lib/domain/dashboardLayout';
import { dashboardLayoutColumn } from '$lib/server/dashboard/layout';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { institutionForSource } from '$lib/server/import/accountBackfill';
import { isGenericallyNamed } from '$lib/server/accounts/projection';
import { hashFingerprint } from '$lib/server/import/utils/safety';
import { MAX_ACCOUNT_NAME_LENGTH } from '$lib/domain/account';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { dedupeKeyUpdate } from '$lib/server/import/dedupeKey';
import { accountlessKeyHash, assignDedupeKeys } from '$lib/server/import/dedupeRecompute';
import { normalizeTagName, MAX_TAGS_PER_TRANSACTION } from '$lib/domain/tags';
import { accountsToUnlinkForContest, type NetWorthLinkRow } from '$lib/domain/netWorthLink';
import {
	isValidSplitPartAmount,
	MIN_SPLITS_PER_TRANSACTION,
	MAX_SPLITS_PER_TRANSACTION,
	normalizeSplitNote
} from '$lib/domain/allocation';
import { MAX_ANCHOR_IDS, parseAnchorTransactionIds, type BackupExport } from './schema';
import { validateColumnMapping } from '$lib/server/import/mapping/model';
import { isCostlyRegexPattern } from '$lib/server/categorization/rules';
import { loadDefaultRuleCatalog } from '$lib/server/categorization/default-rules/catalog';
import { resolveColumnMappingsPerUser } from '$lib/server/import/mapping/store';
import type { BackupIntegrityReason } from '$lib/server/logging/data';
import { linkRefusal, type PairLeg } from '$lib/domain/transferPair';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import { heldConsents, type HeldConsent } from '$lib/server/banking/sync/consent';
import { restoreReceipts, takeHeldReceipts } from '$lib/server/receipts/backup';

/**
 * A file the integrity check refused. `reason` is the closed suffix of the message key, for the log
 * (L4b-2): the message names ids from the file, so it goes to the member's screen and never to the log.
 */
export class BackupImportError extends Error {
	constructor(
		readonly reason: BackupIntegrityReason,
		message: string
	) {
		super(message);
	}
}

/** Historical FR name of the sentinel, present in pre-i18n exports. */
const LEGACY_UNCLASSIFIED_NAME = 'Non catégorisé';

/**
 * Compatibility with pre-i18n exports: the "to classify" sentinel is stored there under its
 * old FR name. Normalized to the current slug everywhere a category is
 * referenced by name, otherwise the "to classify" pile would no longer recognize these rows.
 */
function normalizeCategoryName(name: string): string {
	return name === LEGACY_UNCLASSIFIED_NAME ? UNCLASSIFIED_CATEGORY : name;
}

/**
 * Restores a backup for a user: fully replaces their data
 * (Account, Category, Transaction, ImportBatch, MonthlyBudget, CategoryRule,
 * CategorizationRule, CategoryNatureMapping) with the file's content.
 *
 * First validates the file's internal referential consistency (before any write),
 * then executes purge + recreation in a single Prisma transaction.
 *
 * That transaction runs with LONG_TRANSACTION_OPTIONS rather than Prisma's defaults: the
 * recreation phase issues one statement per parent row to capture its regenerated id, so
 * the round trips add up on any database reached over a socket. See that module for why
 * the default budget only ever fitted a local SQLite file.
 */
/**
 * The denomination a restored row is written with: the file's own, or the application default when
 * the file predates the columns.
 *
 * This is the SECOND call site of the stamp the migration performs, and it exists for the same
 * reason: a backup taken before `currency` and `exponent` were columns is exponent-2 euros BY
 * CONSTRUCTION, because that is the only thing the schema of the day could express. So the `??` is
 * a fact rather than a guess, and writing it here means every restored row has a denomination
 * somebody wrote, exactly as every migrated row does. There is no database default to fall back on
 * (see prisma/schema.prisma), which is what makes the absence of this call a compile error rather
 * than a silent euro.
 *
 * It is NOT applied to `TransactionSplit`: a part is denominated by its parent, and giving a part
 * its own currency is what would let `sum(parts) === parent.amountCents` become false.
 */
function restoredDenomination(row: { currency?: string; exponent?: number }): {
	currency: string;
	exponent: number;
} {
	return {
		currency: row.currency ?? DEFAULT_CURRENCY,
		exponent: row.exponent ?? DEFAULT_EXPONENT
	};
}

/**
 * The same stamp for a transaction, whose missing pair is its ACCOUNT's and not euros (#1586):
 * accounts carried a currency before the columns existed, and migration 20260821120000 gave each
 * stored row its account's. The one definition for what is written, what the dedupe key names and
 * what the transfer check compares.
 *
 * A row that names a pair of its own keeps it, even against its account: earlier restores and the
 * account folding before #1090 stored such rows, so refusing them would refuse a member's own
 * export (the ruling of #1479).
 */
function transactionDenominations(
	accounts: BackupExport['accounts']
): (row: BackupExport['transactions'][number]) => { currency: string; exponent: number } {
	const accountById = new Map(accounts.map((account) => [account.id, account]));
	return (row) =>
		restoredDenomination(
			row.currency === undefined ? (accountById.get(row.accountId) ?? row) : row
		);
}

type TransactionClient = Parameters<Parameters<(typeof prisma)['$transaction']>[0]>[0];

/**
 * Runs the restore's one transaction. The route passes `commitWithRotatedToken`, so the restore and
 * the new session token commit together (#249); every other caller gets a plain transaction.
 */
export type RestoreCommit = <T>(
	change: (tx: TransactionClient) => Promise<T>,
	options: typeof LONG_TRANSACTION_OPTIONS
) => Promise<T>;

/** Rows in one statement of the restore. The transaction around them stays the same single one. */
const ROWS_PER_INSERT = 1_000;

const plainTransaction: RestoreCommit = (change, options) => prisma.$transaction(change, options);

/** How many transactions the purge removed and how many the restore wrote back (L4b-2). */
export interface RestoreCounts {
	deleted: number;
	restored: number;
	/** The bank consents of the connections it replaced, for the caller to withdraw (#832). */
	consents: HeldConsent[];
}

/**
 * The counts are returned FROM the commit callback, so they are the committed attempt's own answer:
 * a commit that retries runs the callback whole again.
 */
export async function restoreBackup(
	userId: string,
	payload: BackupExport,
	commit: RestoreCommit = plainTransaction
): Promise<RestoreCounts> {
	assertReferentialIntegrity(payload);

	return commit(async (tx) => {
		// Read before the purge that cascades over them: the archive may be on this same instance, whose
		// files need no second upload (#1459).
		const heldReceipts = await takeHeldReceipts(tx, userId);

		// a. Full purge for this user, in dependency order.
		const purged = await tx.transaction.deleteMany({ where: { userId } });
		// The ones that wait for a transaction (#1759): nothing above cascades to them.
		await tx.receipt.deleteMany({ where: { userId } });
		// Before the accounts it hangs off, and explicitly rather than through the cascade the
		// foreign key would give. Two reasons, and the second is the one that matters: every
		// remembered account carries an account identifier fragment, which the export does not
		// carry and the payload therefore cannot put back (#599). Leaning on a cascade would make
		// that erasure a side effect of a relation somebody could later change to SetNull, and the
		// fragment would then survive a restore attached to nothing.
		await tx.rememberedAccount.deleteMany({ where: { userId } });
		await tx.deletedTransaction.deleteMany({ where: { userId } });
		await tx.account.deleteMany({ where: { userId } });
		await tx.category.deleteMany({ where: { userId } });
		await tx.importBatch.deleteMany({ where: { userId } });
		await tx.monthlyBudget.deleteMany({ where: { userId } });
		await tx.categoryRule.deleteMany({ where: { userId } });
		await tx.categorizationRule.deleteMany({ where: { userId } });
		await tx.categoryNatureMapping.deleteMany({ where: { userId } });
		await tx.savingsGoal.deleteMany({ where: { userId } });
		await tx.netWorthSnapshot.deleteMany({ where: { userId } });
		await tx.netWorthAccount.deleteMany({ where: { userId } });
		const consents = await heldConsents(tx, userId);
		await tx.bankConnection.deleteMany({ where: { userId } });
		// No table references a RecurringStreamAction and it references none by foreign key (its
		// anchors are transaction ids inside a JSON cell), so its position here is free.
		await tx.recurringStreamAction.deleteMany({ where: { userId } });
		// Nothing references a declared schedule and it references only its owner (#189).
		await tx.scheduledTransaction.deleteMany({ where: { userId } });
		// Position is free, and stating why stops the next reader moving it "to be safe": nothing
		// references a ColumnMapping and it references nothing by foreign key except its owner,
		// exactly like RecurringStreamAction above.
		await tx.columnMapping.deleteMany({ where: { userId } });
		// Free position too: nothing references a MemberRate, and it references only its owner.
		await tx.memberRate.deleteMany({ where: { userId } });
		// The marks go with the alerts they were on: the restored rows get new ids (#1458).
		await tx.alertSettings.deleteMany({ where: { userId } });
		await tx.pdfStyle.deleteMany({ where: { userId } });
		await tx.alertRead.deleteMany({ where: { userId } });
		// What a token asked to delete is gone with the purge, and the restored rows get new ids (#1804).
		await tx.apiDeletion.deleteMany({ where: { userId } });
		// Same for the alerts already sent. Where they are sent is kept: it is a choice about this
		// server, not in the file. Unprimed, so the restored alerts are not sent again as new.
		await tx.alertPush.updateMany({ where: { userId }, data: { primed: false } });
		await tx.alertSent.deleteMany({ where: { userId } });
		// TransactionTag is deliberately absent from this list: it has no userId to scope a
		// deleteMany by, and it cascades from BOTH parents, the first of which (transaction) is
		// already deleted above. A test asserts no orphan link survives a restore.
		//
		// TransactionSplit is absent for the same reason but NOT by the same mechanism, and the
		// difference is worth stating because it constrains the order above. It cascades from
		// Transaction ONLY — Category deliberately does not cascade, since deleting a category
		// must never delete money. So a part dies with its transaction at the top of this block
		// and nothing else can remove it. That ordering is already correct: `transaction` is
		// purged first, so by the time `category` is purged no part remains to block it on the
		// foreign key. Moving the category purge above the transaction purge would break the
		// restore on every account that has ever used a répartition.
		await tx.tag.deleteMany({ where: { userId } });

		// b. Recreation: NetWorthAccount first (ids regenerated, one by one to build the id
		// map, INCLUDING soft-deleted ones — their history round-trips through a restore just
		// like active accounts), so that Account.netWorthAccountId can be remapped below.
		const netWorthAccountIdMap = new Map<string, string>();
		for (const account of payload.netWorthAccounts) {
			const created = await tx.netWorthAccount.create({
				data: {
					...restoredDenomination(account),
					userId,
					name: account.name,
					nameKey: computeNameKey(account.name),
					type: account.type,
					balanceCents: account.balanceCents,
					cashCents: account.cashCents ?? null,
					deletedAt: account.deletedAt ? new Date(account.deletedAt) : null
				},
				select: { id: true }
			});
			netWorthAccountIdMap.set(account.id, created.id);
			if (account.positions) {
				await tx.investmentPosition.createMany({
					data: account.positions.map((position) => ({
						...position,
						nameKey: computeNameKey(position.name),
						userId,
						accountId: created.id
					}))
				});
			}
		}

		// Savings goals: no table depends on their id, so createMany with the netWorthAccountId
		// remapped via the map built just above suffices (no dedicated id map needed).
		if (payload.savingsGoals.length > 0) {
			await tx.savingsGoal.createMany({
				data: payload.savingsGoals.map((goal) => ({
					...restoredDenomination(goal),
					userId,
					name: goal.name,
					targetAmountCents: goal.targetAmountCents,
					netWorthAccountId: goal.netWorthAccountId
						? (netWorthAccountIdMap.get(goal.netWorthAccountId) ?? null)
						: null,
					currentAmountCents: goal.currentAmountCents,
					startingBalanceCents: goal.startingBalanceCents,
					targetDate: goal.targetDate ? new Date(goal.targetDate) : null,
					reachedAt: goal.reachedAt ? new Date(goal.reachedAt) : null,
					reachedBannerDismissedAt: goal.reachedBannerDismissedAt
						? new Date(goal.reachedBannerDismissedAt)
						: null
				}))
			});
		}

		// Bank connections before Account (so Account.bankConnectionId can be remapped).
		// The backup only ever carries non-sensitive metadata (schema-enforced):
		// providerSessionId and credentialsEncrypted are recreated as NULL, and an
		// exported "active" status is demoted to "expired" — a restored connection is
		// always "to reconnect", never functional with imported secrets.
		const bankConnectionIdMap = new Map<string, string>();
		for (const connection of payload.bankConnections) {
			// The fetch cursor (#763), restored as written. A file written before the cursor existed
			// carries none, and its `lastSyncAt` is not one: a backup carries no sync status, so it
			// cannot say whether that sync completed, and before #763 a failure or a bare throttle
			// claim wrote the same column. No cursor then, so the first sync after reconnecting asks
			// for the whole lookback, bounded in `syncFetchRange`, and deduplication absorbs the rest.
			const syncCursor = connection.lastCompleteSyncAt ?? null;
			const created = await tx.bankConnection.create({
				data: {
					userId,
					provider: connection.provider,
					status: connection.status === 'active' ? 'expired' : connection.status,
					aspspName: connection.aspspName ?? null,
					aspspCountry: connection.aspspCountry ?? null,
					consentExpiresAt: connection.consentExpiresAt
						? new Date(connection.consentExpiresAt)
						: null,
					lastSyncAt: connection.lastSyncAt ? new Date(connection.lastSyncAt) : null,
					lastCompleteSyncAt: syncCursor ? new Date(syncCursor) : null
				},
				select: { id: true }
			});
			bankConnectionIdMap.set(connection.id, created.id);
		}

		// Account/Category/ImportBatch next (ids regenerated, one by one to know the new id
		// and build the Maps oldId(file) → newId).
		const accountIdMap = new Map<string, string>();
		// `source + nameKey` of every account restored so far, generated names included.
		const takenAccountKeys = new Set<string>();
		const providerAccountIdByBucket = new Map<string, string | null>();
		const restoredLinkRows: NetWorthLinkRow[] = [];
		for (const account of payload.accounts) {
			// NEVER FOLDED (#1090). This loop used to merge two file accounts whose names share a key,
			// so a « Livret » EUR and a « LIVRET » USD came back as one EUR account holding both
			// currencies' rows, and the second one's links were dropped. The file carries no key, so
			// it cannot tell a duplicate from before the keys from two real accounts the rename race
			// produced (#1089), and those are never merged (owner ruling on #1086). The second one
			// is restored under a suffixed name instead, so no two restored accounts share a key.
			const name = restoredAccountName(account, takenAccountKeys);
			const nameKey = computeNameKey(name);
			takenAccountKeys.add(`${account.source} ${nameKey}`);

			const created = await tx.account.create({
				data: {
					...restoredDenomination(account),
					userId,
					name,
					source: account.source,
					netWorthAccountId: account.netWorthAccountId
						? (netWorthAccountIdMap.get(account.netWorthAccountId) ?? null)
						: null,
					bankConnectionId: account.bankConnectionId
						? (bankConnectionIdMap.get(account.bankConnectionId) ?? null)
						: null,
					// Kept although the file is the member's to edit: a renewal finds the bucket by it. It
					// grants nothing, a sync checks it against the consent (#1438).
					providerAccountId: account.providerAccountId ?? null,
					providerCashAccountType: account.providerCashAccountType ?? null,
					// Derived, never read from the file: see `backupAccountSchema` for why (#1176). Left
					// null on a bucket still under the machine name, so the boot backfill names it as it
					// would have on the source install; an institution would stop it doing so for ever.
					institution: isGenericallyNamed({ name, nameKey, institution: null })
						? null
						: institutionForSource(account.source),
					archivedAt: account.archivedAt ? new Date(account.archivedAt) : null,
					openingDate: account.openingDate ? new Date(account.openingDate) : null,
					openingBalanceCents: account.openingBalanceCents ?? null,
					statementDate: account.statementDate ? new Date(account.statementDate) : null,
					statementBalanceCents: account.statementBalanceCents ?? null,
					nameKey
				},
				select: { id: true }
			});
			accountIdMap.set(account.id, created.id);
			providerAccountIdByBucket.set(created.id, account.providerAccountId ?? null);
			restoredLinkRows.push({
				accountId: created.id,
				netWorthAccountId: account.netWorthAccountId
					? (netWorthAccountIdMap.get(account.netWorthAccountId) ?? null)
					: null,
				synchronized: Boolean(
					account.bankConnectionId && bankConnectionIdMap.get(account.bankConnectionId)
				)
			});
		}

		// D4 ON THE RESTORE PATH, and it is here because an invariant enforced on "the" write path is
		// only enforced if every path is that one. A backup taken before #501 carries a line fed by
		// two synchronized buckets, and this loop would write it straight back: the code fix cannot
		// reach a file, and the boot repair runs before a restore rather than after it.
		//
		// WITHDRAWN, NEVER REFUSED. Rejecting the file would leave a user holding a backup the
		// application produced and will not read, which is worse than the defect. Their transactions,
		// snapshots and history all restore; the one claim dropped is that a live bank feeds that
		// line, which they set again in two clicks on a screen that now enforces the rule. The same
		// call the boot repair makes, so the two cannot disagree about what a contest is.
		const contestedRestoredAccounts = accountsToUnlinkForContest(restoredLinkRows);
		if (contestedRestoredAccounts.length > 0) {
			await tx.account.updateMany({
				where: { id: { in: contestedRestoredAccounts }, userId },
				data: { netWorthAccountId: null }
			});
		}

		const categoryIdMap = new Map<string, string>();
		const categoryKeyMap = new Map<string, string>();
		for (const category of payload.categories) {
			const name = normalizeCategoryName(category.name);
			// First wins on the folded name: Category.nameKey is unique, and a category carries no
			// currency or link that a merge could misstate. Accounts are never folded (#1090).
			const nameKey = computeNameKey(name);
			const alreadyRestored = categoryKeyMap.get(nameKey);
			if (alreadyRestored) {
				categoryIdMap.set(category.id, alreadyRestored);
				continue;
			}

			// A `defaultKey` in the payload is READ AND IGNORED, deliberately, and the schema goes
			// on accepting one so that every file written before #162 still restores. It used to
			// be sanitised here, because a hand-edited backup could pair a valid key with a
			// mismatched name (name="Compte piégé" + defaultKey="income" displayed as "Revenus")
			// and hand the restorer a category that showed a name nobody had written. That whole
			// class is gone rather than defended against: the stored name is the only name, so
			// there is nothing a forged key can make a row claim.
			const created = await tx.category.create({
				data: { userId, name, nameKey },
				select: { id: true }
			});
			categoryIdMap.set(category.id, created.id);
			categoryKeyMap.set(nameKey, created.id);
		}

		// Same shape as categories above: created one at a time to capture the regenerated id,
		// first-wins on a folded-name collision. Tag counts are small, so this costs nothing.
		const tagIdMap = new Map<string, string>();
		const tagKeyMap = new Map<string, string>();
		for (const tag of payload.tags) {
			const name = normalizeTagName(tag.name);
			// The one place a restore drops data the validator accepted: `z.string().min(1)` passes
			// a whitespace-only name, which normalizes to ''. Skipped rather than stored, and every
			// pair naming it is then dropped below, after assertReferentialIntegrity has already
			// approved those pairs. Deliberate: a tag whose name is invisible is worse than no tag.
			if (!name) continue;
			const nameKey = computeNameKey(name);
			const alreadyRestored = tagKeyMap.get(nameKey);
			if (alreadyRestored) {
				tagIdMap.set(tag.id, alreadyRestored);
				continue;
			}

			const created = await tx.tag.create({
				data: { userId, name, nameKey, colorToken: tag.colorToken },
				select: { id: true }
			});
			tagIdMap.set(tag.id, created.id);
			tagKeyMap.set(nameKey, created.id);
		}

		for (const mapping of payload.columnMappings) {
			// #1294: the kept sign answer names an account of the BACKUP; it is kept only when this
			// restore created that account (the map holds nothing else), under its new id. A reference
			// that maps to nothing drops the answer, never the mapping: it is a convenience, and an
			// unknown one is never trusted. The key is computed over exactly what is written (pass F1).
			const keptAccountId =
				mapping.amountSign && mapping.amountSignAccountId
					? accountIdMap.get(mapping.amountSignAccountId)
					: undefined;
			const sign = amountSignFields(
				mapping.amountSign && keptAccountId
					? { sign: mapping.amountSign, accountId: keptAccountId }
					: null
			);
			await tx.columnMapping.create({
				data: {
					userId,
					fingerprint: mapping.fingerprint,
					matchBy: mapping.matchBy,
					dateColumn: mapping.dateColumn,
					labelColumn: mapping.labelColumn,
					amountColumn: mapping.amountColumn,
					categoryColumn: mapping.categoryColumn,
					dateIndex: mapping.dateIndex,
					labelIndex: mapping.labelIndex,
					amountIndex: mapping.amountIndex,
					categoryIndex: mapping.categoryIndex,
					columnCount: mapping.columnCount,
					useCount: mapping.useCount,
					// A backup is an uploaded file: its layers are a claim (#1207). Only one the save
					// path could produce is kept, and the key is this server's own.
					...producibleLayers(mapping, mapping),
					...sign,
					layersKey: layersKeyOf({ ...mapping, ...sign })
				}
			});
		}

		// `importSourceSignatures` is NOT restored: the retired shape memory (#599). Validated by
		// the schema and discarded here; see `backupImportSourceSignatureSchema` in ./schema.ts.

		const importBatchIdMap = new Map<string, string>();
		for (const batch of payload.importBatches) {
			const created = await tx.importBatch.create({
				data: {
					userId,
					source: batch.source,
					fileName: batch.fileName,
					profile: batch.profile,
					rowCount: batch.rowCount,
					importedRows: batch.importedRows,
					duplicateRows: batch.duplicateRows,
					invalidRows: batch.invalidRows,
					periodStart: batch.periodStart ? new Date(batch.periodStart) : null,
					periodEnd: batch.periodEnd ? new Date(batch.periodEnd) : null
				},
				select: { id: true }
			});
			importBatchIdMap.set(batch.id, created.id);
		}

		// Every id is regenerated, so none in the file can name a row of somebody else's. They are given
		// here rather than by the database, which cannot return those of a `createMany`: tags, splits,
		// receipts, transfer links and recurring payments all name a transaction by its id, and rows
		// created one by one for them took a minute for 76,000 (#1738). In the order of the file, which
		// is what tells two rows of one day apart in a list. The length of a cuid, which the size of an
		// action's list of ids counts on (`MAX_ANCHOR_CELL_CHARS`).
		const restoreId = `c0${randomBytes(10).toString('hex').slice(1)}`;
		const newTransactionId = (position: number) =>
			restoreId + position.toString(36).padStart(4, '0');
		const transactionIdMap = new Map(
			payload.transactions.map(({ id }, position) => [id, newTransactionId(position)])
		);

		// RECOMPUTED, never taken from the file, and this is a correction rather than a tidy-up.
		//
		// `dedupeKey` is an exported format as well as a stored one, and the key names the account
		// a row lands on. A restore regenerates every id, so a key copied verbatim names an account
		// that does not exist on this instance: the row then deduplicates against nothing, and the
		// user's next import of the same statement doubles it with nothing to report it.
		//
		// The ordinal is assigned over the payload's rows in payload order, which is the same rule
		// the write path uses over a batch. Two identical rows therefore get 0 and 1 rather than
		// one key, which is what keeps the restore from failing on
		// `@@unique([userId, dedupeKeyHash])` or, worse, losing one of them.
		//
		// `keyed` comes from whether the FILE carried a key. A manual transaction has none, and
		// inventing one would let a row the user typed compete for identity with rows a file
		// produced. A row with no direction cannot be keyed at all and `assignDedupeKeys` returns
		// null for it, which leaves it invisible to deduplication rather than wrongly matched.
		//
		// Nor does a row take the ordinal of a deleted one (#1870): with the first of two identical
		// rows deleted, the second renumbered 0 would let the next import add one more.
		const deletedTransactions = payload.deletedTransactions.map(({ accountId, keyHash, date }) => ({
			userId,
			accountId: accountIdMap.get(accountId)!,
			keyHash,
			date: new Date(date)
		}));
		const deletedKeys = new Set(
			deletedTransactions.map((row) => `${row.accountId}|${row.keyHash}`)
		);
		const denominationOfRow = transactionDenominations(payload.accounts);
		const restoredDedupeKeys = assignDedupeKeys(
			payload.transactions.map((transaction) => ({
				id: transaction.id,
				source: transaction.source,
				accountId: accountIdMap.get(transaction.accountId)!,
				// The stored `DateTime` truncated, which is what the key carries. `transaction.date`
				// is validated as parseable and NOT as date-only, so a file may legitimately carry a
				// full instant here (`schema.ts`'s `isoDateString`).
				date: new Date(transaction.date).toISOString().slice(0, 10),
				label: transaction.label,
				amountCents: transaction.amountCents,
				type: transaction.type,
				...denominationOfRow(transaction),
				providerAccountId:
					providerAccountIdByBucket.get(accountIdMap.get(transaction.accountId)!) ?? null,
				entryReference: readEntryReference(transaction.metadataJson),
				keyed: transaction.dedupeKey !== null
			})),
			deletedKeys.size > 0
				? (key, { accountId }) => deletedKeys.has(`${accountId}|${accountlessKeyHash(key)}`)
				: undefined
		);

		const transactionData = payload.transactions.map((transaction, position) => ({
			id: newTransactionId(position),
			...denominationOfRow(transaction),
			userId,
			accountId: accountIdMap.get(transaction.accountId)!,
			categoryId: categoryIdMap.get(transaction.categoryId)!,
			importBatchId: transaction.importBatchId
				? (importBatchIdMap.get(transaction.importBatchId) ?? null)
				: null,
			date: new Date(transaction.date),
			label: transaction.label,
			amountCents: transaction.amountCents,
			type: transaction.type,
			source: transaction.source,
			notes: transaction.notes,
			memberNote: transaction.memberNote ?? null,
			bankOperationType: transaction.bankOperationType,
			// The author is the file's claim (#1013), absent on a file written before it existed,
			// which reads unknown. A member's own file: what it can claim is bounded by the schema.
			...manualCategoryUpdate(
				transaction.manualCategory ? normalizeCategoryName(transaction.manualCategory) : null,
				transaction.manualCategorySource ?? null
			),
			natureManual: transaction.natureManual,
			// Recomputed here, never read from the file: the key names an account this restore
			// has just regenerated, and the hash is the app's own answer to "is this the same
			// row", not something a backup gets to assert.
			...dedupeKeyUpdate(restoredDedupeKeys.get(transaction.id)),
			metadataJson: transaction.metadataJson
		}));

		let restored = 0;
		// In slices: one `createMany` of 80,000 rows took the server to 3.6 GB (#1738).
		for (let start = 0; start < transactionData.length; start += ROWS_PER_INSERT) {
			const { count } = await tx.transaction.createMany({
				data: transactionData.slice(start, start + ROWS_PER_INSERT)
			});
			restored += count;
		}
		for (let start = 0; start < deletedTransactions.length; start += ROWS_PER_INSERT) {
			await tx.deletedTransaction.createMany({
				data: deletedTransactions.slice(start, start + ROWS_PER_INSERT)
			});
		}

		for (const transaction of payload.transactions) {
			if (!transaction.transferPairId) continue;
			await tx.transaction.updateMany({
				where: { userId, id: transactionIdMap.get(transaction.id)! },
				data: { transferPairId: transactionIdMap.get(transaction.transferPairId)! }
			});
		}

		if (payload.scheduledTransactions.length > 0) {
			await tx.scheduledTransaction.createMany({
				data: payload.scheduledTransactions.map((schedule) => ({
					...restoredDenomination(schedule),
					userId,
					label: schedule.label,
					direction: schedule.direction,
					amountCents: schedule.amountCents,
					cadence: schedule.cadence,
					firstDate: new Date(schedule.firstDate),
					createdAt: new Date(schedule.createdAt)
				}))
			});
		}

		if (payload.memberRates.length > 0) {
			await tx.memberRate.createMany({
				data: payload.memberRates.map((rate) => ({
					userId,
					currency: rate.currency,
					date: new Date(rate.date),
					rate: rate.rate
				}))
			});
		}

		for (const settings of payload.alertSettings) {
			await tx.alertSettings.create({ data: { ...settings, userId } });
		}

		for (const { style, logoPng, font } of payload.pdfStyles) {
			// The same door as an upload: a file this app cannot draw is left out, the look stays.
			const files = cleanPdfFiles({
				logoPng: logoPng === null ? null : Buffer.from(logoPng, 'base64'),
				font: font === null ? null : Buffer.from(font, 'base64')
			});
			await tx.pdfStyle.create({
				data: { style: JSON.stringify(style), ...files, id: randomUUID(), userId }
			});
		}

		if (payload.recurringStreamActions.length > 0) {
			await tx.recurringStreamAction.createMany({
				data: payload.recurringStreamActions.map((action) => ({
					userId,
					kind: action.kind,
					direction: action.direction,
					normalizedLabel: action.normalizedLabel,
					label: action.label,
					// Remapped, and ids with no mapping are dropped rather than kept. Dropping one
					// only weakens this action to label-based matching; keeping one would let a
					// restore point an anchor at a transaction this user does not own.
					//
					// Truncated to the NEWEST MAX_ANCHOR_IDS because this is the one column a
					// restore rewrites: a 25-char cuid can be longer than the id it replaces, so
					// the cell written here can outgrow the cell the schema validated on the way
					// in. Without the cap an oversized cell leaves through an export — which does
					// not run the schema — and is refused on the way back in, telling the user
					// their own export is corrupt.
					anchorTransactionIds: JSON.stringify(
						parseAnchorTransactionIds(action.anchorTransactionIds)
							.map((id) => transactionIdMap.get(id))
							.filter((id): id is string => id !== undefined)
							.slice(-MAX_ANCHOR_IDS)
					),
					dueDate: action.dueDate ? new Date(action.dueDate) : null,
					createdAt: new Date(action.createdAt),
					updatedAt: new Date(action.updatedAt)
				}))
			});
		}

		await restoreReceipts(tx, userId, payload.receipts, transactionIdMap, heldReceipts);

		if (payload.transactionTags.length > 0) {
			// Bulk, unlike the transactions above: a pair carries no generated id anybody needs,
			// so nothing has to be read back. Pairs whose tag or transaction did not survive the
			// folded-name dedupe are dropped rather than kept. assertReferentialIntegrity has
			// already refused any pair naming a row absent from the FILE, so a miss here means the
			// row was merged into another, and the surviving link is already present.
			const links = payload.transactionTags
				.map((link) => ({
					transactionId: transactionIdMap.get(link.transactionId),
					tagId: tagIdMap.get(link.tagId)
				}))
				.filter(
					(link): link is { transactionId: string; tagId: string } =>
						link.transactionId !== undefined && link.tagId !== undefined
				);
			// De-duplicated: two file tags folding to one row would otherwise produce the same
			// pair twice and violate the composite primary key.
			const unique = new Map(links.map((link) => [`${link.transactionId}:${link.tagId}`, link]));
			if (unique.size > 0) {
				await tx.transactionTag.createMany({ data: [...unique.values()] });
			}
		}

		if (payload.transactionSplits.length > 0) {
			// Bulk, like the tag pairs: a part's own id is regenerated and nothing references it.
			//
			// A part whose transaction or category is missing from the id maps REFUSES the restore.
			// It does not get filtered out, and that is the one place this deliberately differs
			// from the tag pairs above.
			//
			// Dropping a tag link loses a label. Dropping a part loses MONEY: the surviving parts
			// would no longer sum to their parent, and the sum check that ran before any write
			// would already have certified a total that is no longer what got stored. Nothing
			// downstream could tell — allocationsOf would emit the shortfall as a phantom
			// remainder under the parent's category, indistinguishable from a legitimate one.
			//
			// Today this is unreachable: assertReferentialIntegrity has refused any part naming a
			// row absent from the file, and every payload category gets a map entry (folding
			// re-points both spellings at the survivor rather than losing either). But that is two
			// modules independently maintaining one invariant with nothing shared enforcing it.
			// Tags already show how it breaks — a whitespace-only name normalizes to '' and is
			// skipped, leaving no map entry — so the day a category acquires a normalization step
			// that can collapse the same way, this must fail loudly rather than quietly write a
			// répartition that no longer adds up.
			//
			// DO NOT REMOVE THIS ON THE GROUNDS THAT "THE SUM IS ALREADY CHECKED". That sentence is
			// true and is exactly the trap: the sum check runs over the PAYLOAD, before any write.
			// If a part is dropped between that check and this insert, the check has certified a
			// total that no longer matches what got stored — the guard passes while the write
			// diverges from it. A refusal here is what keeps the two describing the same thing.
			const parts = payload.transactionSplits.map((split) => ({
				transactionId: transactionIdMap.get(split.transactionId),
				categoryId: categoryIdMap.get(split.categoryId),
				amountCents: split.amountCents,
				position: split.position,
				// Normalized here too, not just in replaceSplits. A restore is a write path, and an
				// uploaded payload is the one place a note arrives without ever having passed
				// through the editor — so it is exactly where a bidi override would enter if this
				// were left to the service that this path bypasses.
				note: normalizeSplitNote(split.note) || null
			}));
			for (const [index, part] of parts.entries()) {
				if (part.transactionId === undefined) {
					throw new BackupImportError(
						'unknown_split_transaction',
						m.settings_backup_error_unknown_split_transaction({
							id: payload.transactionSplits[index].transactionId
						})
					);
				}
				if (part.categoryId === undefined) {
					throw new BackupImportError(
						'unknown_split_category',
						m.settings_backup_error_unknown_split_category({
							id: payload.transactionSplits[index].categoryId
						})
					);
				}
			}
			if (parts.length > 0) {
				await tx.transactionSplit.createMany({
					data: parts as Array<{
						transactionId: string;
						categoryId: string;
						amountCents: number;
						position: number;
						note: string | null;
					}>
				});
			}
		}

		if (payload.monthlyBudgets.length > 0) {
			await tx.monthlyBudget.createMany({
				data: dedupeByNameKey(
					payload.monthlyBudgets.map((budget) => ({
						...restoredDenomination(budget),
						userId,
						categoryName: normalizeCategoryName(budget.categoryName),
						categoryNameKey: computeNameKey(normalizeCategoryName(budget.categoryName)),
						amountCents: budget.amountCents,
						carryFromMonth: budget.carryFromMonth ?? null
					})),
					(row) => row.categoryNameKey
				)
			});
		}

		if (payload.categoryRules.length > 0) {
			// In file order, which the export writes in priority order: rows sharing a `createdAt`
			// then rank by the new ids, generated in array order (#1173).
			// One `create` per rule, in file order, because a rule's tags need its new id (#1457):
			// `createMany` returns none. A rule's account is the restored account (refused above when
			// the file does not define it, since a dropped account condition widens the rule). A tag
			// the restore skipped (whitespace-only name) drops that link: an action lost, never a
			// condition widened.
			for (const rule of payload.categoryRules) {
				await tx.categoryRule.create({
					data: {
						userId,
						name: rule.name,
						matchText: rule.matchText,
						targetCategory: normalizeCategoryName(rule.targetCategory),
						targetNature: rule.targetNature,
						isRegex: rule.isRegex,
						enabled: rule.enabled,
						defaultRuleKey: packKeyStillHeld(rule),
						createdAt: rule.createdAt === undefined ? undefined : new Date(rule.createdAt),
						accountId: rule.accountId === null ? null : accountIdMap.get(rule.accountId)!,
						direction: rule.direction,
						amountMinMinor: rule.amountMinMinor,
						amountMaxMinor: rule.amountMaxMinor,
						amountCurrency: rule.amountCurrency,
						amountExponent: rule.amountExponent,
						tags: {
							create: [
								...new Set(
									rule.tagIds
										.map((tagId) => tagIdMap.get(tagId))
										.filter((tagId): tagId is string => tagId !== undefined)
								)
							].map((tagId) => ({ tagId }))
						}
					}
				});
			}
		}

		if (payload.categorizationRules.length > 0) {
			await tx.categorizationRule.createMany({
				data: payload.categorizationRules.map((rule) => ({
					userId,
					pattern: rule.pattern,
					targetCategory: normalizeCategoryName(rule.targetCategory),
					type: rule.type,
					active: rule.active
				}))
			});
		}

		if (payload.categoryNatureMappings.length > 0) {
			await tx.categoryNatureMapping.createMany({
				data: dedupeByNameKey(
					payload.categoryNatureMappings.map((mapping) => ({
						userId,
						categoryName: normalizeCategoryName(mapping.categoryName),
						categoryNameKey: computeNameKey(normalizeCategoryName(mapping.categoryName)),
						nature: mapping.nature
					})),
					(row) => row.categoryNameKey
				)
			});
		}

		// Net worth snapshots: createMany with remapped accountId (netWorthAccountIdMap was
		// already built above, before Account recreation).
		if (payload.netWorthSnapshots.length > 0) {
			await tx.netWorthSnapshot.createMany({
				data: payload.netWorthSnapshots.map((snapshot) => ({
					...restoredDenomination(snapshot),
					userId,
					accountId: netWorthAccountIdMap.get(snapshot.accountId)!,
					type: snapshot.type,
					balanceCents: snapshot.balanceCents,
					capturedAt: new Date(snapshot.capturedAt),
					loanPaymentCents: snapshot.loanPaymentCents ?? null,
					loanRatePpm: snapshot.loanRatePpm ?? null,
					loanFirstDueDate: snapshot.loanFirstDueDate ?? null
				}))
			});
		}

		// c. Guarantee the "to classify" category exists for this user, even if absent from the file.
		// Keyed on the folded name, like every other category write: a file whose own
		// "non catégorisé" row differs only in case or accents already occupies this key, and
		// re-creating it under the raw name would now be refused by the constraint.
		//
		// Not wrapped in `withConcurrentWriteRetry` like the other empty-update upserts, and
		// deliberately so: it runs inside this restore's transaction, where PostgreSQL would
		// abort everything on the violation and leave the retry nothing to succeed at. Nothing
		// races it either. A restore replaces one user's entire dataset, and the rows it could
		// collide with are ones this same transaction just wrote.
		await tx.category.upsert({
			where: {
				userId_nameKey: { userId, nameKey: computeNameKey(UNCLASSIFIED_CATEGORY) }
			},
			update: {},
			create: {
				userId,
				name: UNCLASSIFIED_CATEGORY,
				nameKey: computeNameKey(UNCLASSIFIED_CATEGORY)
			}
		});

		// Absent from a file written before #1483: a base unlike the instance's was chosen, and stays.
		// Rows the file carries in another currency are converted or counted as left out, as after a
		// switch in the settings. A base that is only the instance's for a new member (#1738) gives
		// way to euros, the only one there was.
		if (payload.baseCurrency) {
			await tx.user.update({
				where: { id: userId },
				data: { baseCurrency: payload.baseCurrency }
			});
		} else {
			await tx.user.updateMany({
				where: { id: userId, baseCurrency: newMemberCurrency() },
				data: { baseCurrency: DEFAULT_CURRENCY }
			});
		}

		if (payload.profile) {
			const { firstName, lastName, birthDate } = payload.profile;
			await tx.user.update({
				where: { id: userId },
				data: { firstName, lastName, birthDate: birthDate ? new Date(birthDate) : null }
			});
		}

		// Absent from a file written before #1882: the layout stays as it was.
		if (payload.dashboardLayout !== undefined) {
			const layout = dashboardBlocks.read(payload.dashboardLayout);
			await tx.user.update({
				where: { id: userId },
				data: { dashboardLayout: layout && dashboardLayoutColumn(layout) }
			});
		}

		return { deleted: purged.count, restored, consents };
	}, LONG_TRANSACTION_OPTIONS);
}

/**
 * The pack key a restored rule may keep: only when the row still equals this version's catalog
 * entry for it, the test the 0819 migration uses for « ours and untouched ». A key is what badges a
 * rule as suggested and stops it being re-seeded, so one kept on a stale pattern (a file exported
 * before that migration) would hide an over-matching rule as untouched, for ever. Otherwise the rule
 * comes back custom, and « Restore suggested rules » can add the current one. Owner ruling,
 * 2026-10-30.
 */
function packKeyStillHeld(rule: BackupExport['categoryRules'][number]): string | null {
	if (rule.defaultRuleKey === null) return null;
	const entry = loadDefaultRuleCatalog().find((candidate) => candidate.key === rule.defaultRuleKey);
	return entry && entry.match === rule.matchText && entry.isRegex === rule.isRegex
		? rule.defaultRuleKey
		: null;
}

/** What the regex rules of one file may take to compile, together. 4,000 ordinary ones: about 1.5 s. */
const MAX_REGEX_COMPILE_MS = 3_000;

function assertReferentialIntegrity(payload: BackupExport): void {
	// REGEX RULES, refused on COST alone, and the narrowness is a ruling (owner, 2026-10-30). A rule
	// stored before RE2 may not compile: it matched nothing on the source and costs nothing here, so
	// it restores as it is. Neither is a length cap applied (see MAX_PORTABLE_STRING). What a
	// hand-edited file must not do is plant a pattern past F4's ceiling that no form would accept.
	//
	// The time covers what the ceiling does not see: a pattern of few instructions can still be slow
	// to compile. Read on the clock, because that cost depends on the engine's own tables.
	const start = performance.now();
	for (const rule of payload.categoryRules) {
		if (!rule.isRegex) continue;
		if (isCostlyRegexPattern(rule.matchText) || performance.now() - start > MAX_REGEX_COMPILE_MS) {
			throw new BackupImportError(
				'costly_category_rule',
				m.settings_backup_error_costly_category_rule({ name: rule.name })
			);
		}
	}

	const accountIds = new Set(payload.accounts.map((a) => a.id));
	const categoryIds = new Set(payload.categories.map((c) => c.id));
	const importBatchIds = new Set(payload.importBatches.map((b) => b.id));
	const netWorthAccountIds = new Set(payload.netWorthAccounts.map((a) => a.id));
	const bankConnectionIds = new Set(payload.bankConnections.map((c) => c.id));
	const tagIds = new Set(payload.tags.map((t) => t.id));
	const transactionIds = new Set(payload.transactions.map((t) => t.id));

	// COLUMN MAPPINGS, and the two checks below are not interchangeable with the zod schema.
	//
	// The schema bounds the SHAPE: a 64 character fingerprint, a matchBy from a two-value enum,
	// column names of at most 120 characters. It cannot express that the category column is not
	// also the label column, and that is the rule whose violation creates one category per
	// merchant on every later import of that shape, repairable only by hand.
	//
	// This repository has shipped the two-predicate version of exactly this once: `replaceSplits`
	// enforced the sum invariant while the restore inserted parts with `createMany`, so a
	// hand-edited backup could write a repartition summing to anything. `validateColumnMapping` is
	// the SAME function the form path runs, not a second predicate that agrees with it today.
	//
	// A mapping arriving through a restore is more dangerous than a split was: a bad split is one
	// wrong transaction, a bad mapping decides which column is money on every future import.
	for (const mapping of payload.columnMappings) {
		const verdict = validateColumnMapping(mapping);
		if (!verdict.ok) {
			throw new BackupImportError(
				'invalid_column_mapping',
				m.settings_backup_error_invalid_column_mapping({ reason: verdict.reason.code })
			);
		}
	}

	// The PER-ARRAY bound, and it is owed separately from the document-wide one. BACKUP_MAX_JSON_NODES
	// bounds this array incidentally, and an incidental bound is not the bound for this array: the
	// same argument that gave the split count its own MIN/MAX check rather than leaning on the node
	// count. An import saves at most one mapping per request and `saveColumnMapping` counts against
	// the cap first, so a restore is the one path that could plant thousands in a single request.
	// (The restore deletes the user's own mappings before writing these, which is why the cap is
	// compared with this array alone rather than with what the user held.)
	const mappingCap = resolveColumnMappingsPerUser();
	if (payload.columnMappings.length > mappingCap) {
		throw new BackupImportError(
			'too_many_column_mappings',
			m.settings_backup_error_too_many_column_mappings({ max: mappingCap })
		);
	}

	// Two mappings sharing a fingerprint would violate @@unique([userId, fingerprint]) mid-restore,
	// which aborts the enclosing transaction on PostgreSQL and takes the whole restore with it.
	// Refused by name instead, before any write.
	const fingerprints = new Set<string>();
	for (const mapping of payload.columnMappings) {
		if (fingerprints.has(mapping.fingerprint)) {
			throw new BackupImportError(
				'duplicate_column_mapping',
				m.settings_backup_error_duplicate_column_mapping({
					fingerprint: mapping.fingerprint.slice(0, 12)
				})
			);
		}
		fingerprints.add(mapping.fingerprint);
	}

	for (const account of payload.accounts) {
		if (account.netWorthAccountId && !netWorthAccountIds.has(account.netWorthAccountId)) {
			throw new BackupImportError(
				'unknown_net_worth_account_link',
				m.settings_backup_error_unknown_net_worth_account_link({ id: account.id })
			);
		}
		if (account.bankConnectionId && !bankConnectionIds.has(account.bankConnectionId)) {
			throw new BackupImportError(
				'unknown_bank_connection_link',
				m.settings_backup_error_unknown_bank_connection_link({ id: account.id })
			);
		}
	}

	for (const transaction of payload.transactions) {
		if (!accountIds.has(transaction.accountId)) {
			throw new BackupImportError(
				'unknown_account',
				m.settings_backup_error_unknown_account({ id: transaction.id })
			);
		}
		if (!categoryIds.has(transaction.categoryId)) {
			throw new BackupImportError(
				'unknown_category',
				m.settings_backup_error_unknown_category({ id: transaction.id })
			);
		}
		if (transaction.importBatchId && !importBatchIds.has(transaction.importBatchId)) {
			throw new BackupImportError(
				'unknown_import',
				m.settings_backup_error_unknown_import({ id: transaction.id })
			);
		}
	}

	for (const rule of payload.categoryRules) {
		if (rule.accountId !== null && !accountIds.has(rule.accountId)) {
			throw new BackupImportError(
				'unknown_rule_account',
				m.settings_backup_error_unknown_rule_account({ name: rule.name })
			);
		}
		for (const tagId of rule.tagIds) {
			if (!tagIds.has(tagId)) {
				throw new BackupImportError(
					'unknown_tag',
					m.settings_backup_error_unknown_tag({ id: tagId })
				);
			}
		}
	}

	// Both sides of a pair, matching how every other foreign key here is handled: a dangling
	// transactionId or tagId fails before any write rather than being silently dropped at insert
	// time, where the user would see a successful restore missing links they had.
	for (const link of payload.transactionTags) {
		if (!transactionIds.has(link.transactionId)) {
			throw new BackupImportError(
				'unknown_tag_transaction',
				m.settings_backup_error_unknown_tag_transaction({ id: link.transactionId })
			);
		}
		if (!tagIds.has(link.tagId)) {
			throw new BackupImportError(
				'unknown_tag',
				m.settings_backup_error_unknown_tag({ id: link.tagId })
			);
		}
	}

	// THE PER-TRANSACTION CAP, checked here for the same reason the split count bounds below are:
	// the restore does not go through `setTransactionTags`, so nothing else applies it to an
	// uploaded payload. It is the exact analogue of the MIN/MAX_SPLITS_PER_TRANSACTION check, and
	// its absence was the one thing a forged tag payload could still do — every other shape
	// (dangling transaction, dangling tag, tag with no owner, off-palette colour) is already
	// refused by name.
	//
	// `schema.ts` bounds the array RELATIVELY, at transactions x MAX_TAGS_PER_TRANSACTION. That is
	// a ceiling on the total and says nothing about the distribution: 11 tags on one transaction
	// and none on the other ten is well under it. MEASURED before this check existed — a payload
	// putting 11 on a single row was accepted and stored all 11, with two consequences neither of
	// which mentions tags:
	//
	//   - the user's own untampered export then becomes UN-IMPORTABLE the moment they delete the
	//     other transactions, because the relative ceiling finally catches what the distribution
	//     always violated: "transactionTags exceeds 10, the most 1 transactions can legally carry";
	//   - the tag editor on that row cannot save. Resubmitting its own 11 tags unchanged returns
	//     `too-many`, and the only way out is to drop one.
	//
	// COUNTED AS THE RESTORE WILL STORE IT, not as the file spells it. Below, two file tags whose
	// names fold to one key become one row and one link, a whitespace-only name is skipped along
	// with every link naming it, and identical pairs are de-duplicated before `createMany`. So the
	// count that matters is the number of distinct surviving NAME KEYS, and it is computed by
	// CALLING `normalizeTagName` and `computeNameKey` — the same two functions the restore calls —
	// rather than by restating what they do. Counting raw links instead would refuse a payload that
	// stores ten, which is a legal file.
	const tagKeyById = new Map<string, string>();
	for (const tag of payload.tags) {
		const name = normalizeTagName(tag.name);
		if (!name) continue;
		tagKeyById.set(tag.id, computeNameKey(name));
	}
	const receiptsByTransaction = new Map<string, number>();
	for (const { transactionId } of payload.receipts) {
		// Waiting for its transaction: none to check, and no limit per transaction.
		if (transactionId === null) continue;
		if (!transactionIds.has(transactionId)) {
			throw new BackupImportError(
				'unknown_receipt_transaction',
				m.settings_backup_error_unknown_receipt_transaction({ id: transactionId })
			);
		}
		const count = (receiptsByTransaction.get(transactionId) ?? 0) + 1;
		if (count > MAX_RECEIPTS_PER_TRANSACTION) {
			throw new BackupImportError(
				'receipt_count',
				m.settings_backup_error_receipt_count({
					id: transactionId,
					max: MAX_RECEIPTS_PER_TRANSACTION
				})
			);
		}
		receiptsByTransaction.set(transactionId, count);
	}

	const tagKeysByTransaction = new Map<string, Set<string>>();
	for (const link of payload.transactionTags) {
		const tagKey = tagKeyById.get(link.tagId);
		if (tagKey === undefined) continue;
		let keys = tagKeysByTransaction.get(link.transactionId);
		if (!keys) {
			keys = new Set();
			tagKeysByTransaction.set(link.transactionId, keys);
		}
		keys.add(tagKey);
	}
	for (const [transactionId, keys] of tagKeysByTransaction) {
		if (keys.size > MAX_TAGS_PER_TRANSACTION) {
			throw new BackupImportError(
				'tag_count',
				m.settings_backup_error_tag_count({
					id: transactionId,
					max: MAX_TAGS_PER_TRANSACTION
				})
			);
		}
	}

	// Both sides of a part, same treatment as a tag pair and for the same reason.
	for (const split of payload.transactionSplits) {
		if (!transactionIds.has(split.transactionId)) {
			throw new BackupImportError(
				'unknown_split_transaction',
				m.settings_backup_error_unknown_split_transaction({ id: split.transactionId })
			);
		}
		if (!categoryIds.has(split.categoryId)) {
			throw new BackupImportError(
				'unknown_split_category',
				m.settings_backup_error_unknown_split_category({ id: split.categoryId })
			);
		}
	}

	// THE SUM INVARIANT, checked here because the restore is the one write path that does not go
	// through replaceSplits.
	//
	// Everywhere else, "the parts sum to their parent" holds because a single service enforces it
	// against the parent row re-read inside the same transaction. A restore inserts parts with
	// createMany, bypassing that service entirely, so without this check a hand-edited file is a
	// way to write a répartition that sums to anything at all — and the resulting rows would look
	// exactly like legitimate ones. The consequence is not cosmetic: allocationsOf would emit the
	// difference as a phantom remainder under the parent's category, so a crafted backup could
	// silently invent or destroy money in every per-category total the app shows.
	//
	// The count bounds are checked in the same pass. A part count below MIN or above MAX cannot
	// come from this app's write path, so it can only come from a hand-edited file.
	const partsByTransaction = new Map<string, { sum: number; count: number }>();
	for (const split of payload.transactionSplits) {
		const entry = partsByTransaction.get(split.transactionId) ?? { sum: 0, count: 0 };
		entry.sum += split.amountCents;
		entry.count += 1;
		partsByTransaction.set(split.transactionId, entry);
	}
	const transactionAmountById = new Map(payload.transactions.map((t) => [t.id, t.amountCents]));

	// THE PER-PART RULE, checked here for the same reason the sum is: the restore does not go
	// through replaceSplits, so nothing else applies it to an uploaded payload.
	//
	// The sum is not enough on its own, and that is the whole point of this loop. Parts of
	// −130,00 € and +50,00 € under a −80,00 € parent SUM EXACTLY, count 2, both categories
	// present — so every check above passes. Measured on a real instance: the restore was accepted
	// and /reports expenseCents went 21450 → 31450, one hundred euros of expense invented by a
	// transaction that still reads −80,00 €, because every per-category and per-nature reader takes
	// Math.abs(allocation.amountCents) and Σ|parts| is 180,00 € where |parent| is 80,00 €.
	//
	// The predicate is CALLED, never restated: it is the same function replaceSplits refuses on,
	// so the two paths cannot drift.
	//
	// A MISSING PARENT IS REFUSED HERE, not asserted away with `!`. The loop above has already
	// refused any part naming a transaction absent from the file, so `get` cannot return undefined
	// today — but `!` erases at runtime, and the predicate compares signs, so an undefined parent
	// would make it answer TRUE for every negative part: `(-2000 > 0) === (undefined >= 0)` is
	// `false === false`. Negative parts are most of this app's parts, so that failure is open and
	// silent, in the common direction. The sum check below carries the same `!` and fails CLOSED
	// (`sum !== undefined` always holds), which is exactly why the two read as equally safe from
	// three lines away and are not.
	//
	// BREAK-CHECKED, and the result is worth carrying: removing this clause alone changes nothing,
	// because the dangling-transaction loop refuses first. Removing BOTH still refuses — by the sum
	// check, under « les parts ne totalisent pas son montant », which is a true refusal with a
	// false explanation. So what this clause buys is not the refusal; it is that the predicate's
	// contract is honoured where it is called, rather than resting on a neighbouring check whose
	// fail-closed behaviour is an accident of comparing against `undefined` with `!==`.
	for (const split of payload.transactionSplits) {
		const parentAmountCents = transactionAmountById.get(split.transactionId);
		if (
			parentAmountCents === undefined ||
			!isValidSplitPartAmount(split.amountCents, parentAmountCents)
		) {
			throw new BackupImportError(
				'split_amount',
				m.settings_backup_error_split_amount({ id: split.transactionId })
			);
		}
	}

	for (const [transactionId, { sum, count }] of partsByTransaction) {
		const parentAmountCents = transactionAmountById.get(transactionId)!;
		if (sum !== parentAmountCents) {
			throw new BackupImportError(
				'split_sum_mismatch',
				m.settings_backup_error_split_sum_mismatch({ id: transactionId })
			);
		}
		if (count < MIN_SPLITS_PER_TRANSACTION || count > MAX_SPLITS_PER_TRANSACTION) {
			throw new BackupImportError(
				'split_count',
				m.settings_backup_error_split_count({ id: transactionId })
			);
		}
	}

	// TRANSFER PAIRS (#1189): the file's link is a claim, refused unless it is mutual, joins two
	// rows of this file, and passes the same rule a click does. Read on the denomination the restore
	// will STORE, so a file without currency fields cannot validate one and write another.
	const transactionById = new Map(payload.transactions.map((t) => [t.id, t]));
	const denominationOfRow = transactionDenominations(payload.accounts);
	const asLeg = (t: (typeof payload.transactions)[number]): PairLeg => ({
		id: t.id,
		accountId: t.accountId,
		date: t.date.slice(0, 10),
		amountCents: t.amountCents,
		kind: resolveTransactionType(t),
		...denominationOfRow(t),
		transferPairId: t.transferPairId ?? null,
		splitCount: partsByTransaction.get(t.id)?.count ?? 0
	});
	for (const transaction of payload.transactions) {
		if (!transaction.transferPairId) continue;
		const partner = transactionById.get(transaction.transferPairId);
		if (
			!partner ||
			partner.transferPairId !== transaction.id ||
			linkRefusal(asLeg(transaction), asLeg(partner)) !== null
		) {
			throw new BackupImportError(
				'transfer_pair',
				m.settings_backup_error_transfer_pair({ id: transaction.id })
			);
		}
	}

	for (const snapshot of payload.netWorthSnapshots) {
		if (!netWorthAccountIds.has(snapshot.accountId)) {
			throw new BackupImportError(
				'unknown_net_worth_account',
				m.settings_backup_error_unknown_net_worth_account({ id: snapshot.id })
			);
		}
	}

	for (const goal of payload.savingsGoals) {
		if (goal.netWorthAccountId && !netWorthAccountIds.has(goal.netWorthAccountId)) {
			throw new BackupImportError(
				'unknown_savings_goal_account',
				m.settings_backup_error_unknown_savings_goal_account({ id: goal.id })
			);
		}
	}
}

/**
 * The file account's own name, or, when an account restored earlier already holds its key, the
 * name with an opaque suffix: the shape `resolveImportBucketAccount` gives a bank-sync bucket whose
 * name is taken. Derived from the file account's id alone, so restoring one file twice gives the
 * same names. The base is cut on code points, as `capBucketName` does: slicing UTF-16 units can
 * leave a lone surrogate that MySQL's utf8mb4 rejects.
 */
function restoredAccountName(
	account: { id: string; name: string; source: string },
	takenAccountKeys: ReadonlySet<string>
): string {
	let name = account.name;
	const fingerprint = hashFingerprint(`${account.id}#0`).slice(0, 6);
	for (
		let attempt = 0;
		takenAccountKeys.has(`${account.source} ${computeNameKey(name)}`);
		attempt++
	) {
		// Counted, so each attempt is a new name: this ends within as many attempts as names taken.
		const suffix = ` · ${fingerprint}${attempt === 0 ? '' : `-${attempt}`}`;
		const base = Array.from(account.name)
			.slice(0, MAX_ACCOUNT_NAME_LENGTH - Array.from(suffix).length)
			.join('');
		name = `${base}${suffix}`;
	}
	return name;
}

/**
 * Keeps the first row per folded name.
 *
 * A backup file written before names were folded can hold two rows that now mean one row.
 * Recreating both would rebuild, inside a fresh restore, exactly the duplicate the app no
 * longer accepts. First wins: a restore replays a snapshot with no history to weigh, so
 * there is nothing to prefer beyond the order the file already has.
 */
function dedupeByNameKey<T>(rows: T[], keyOf: (row: T) => string): T[] {
	const seen = new Set<string>();
	return rows.filter((row) => {
		const key = keyOf(row);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * The provider's per-account entry reference, read out of a restored row's `metadataJson`.
 *
 * Defensive on every step, because this is an UNTRUSTED boundary: the payload is a file the user
 * hands us, `metadataJson` is validated as a bounded string and never as a shape, and a hand-edited
 * one can hold anything parseable. A throw here would abort the whole restore over a cell the
 * restore does not otherwise read.
 *
 * Returning null on anything unexpected is the safe direction rather than the lenient one: the key
 * then falls back to the content branch, which is what a row with no provider reference gets
 * anyway. The opposite failure, trusting a non-string, would put an object's stringification into
 * a stored identifier.
 *
 * ASVS 5.0.0 1.5.2, on deserialization of untrusted data enforcing safe input handling.
 */
function readEntryReference(metadataJson: string | null): string | null {
	if (!metadataJson) return null;
	try {
		const parsed: unknown = JSON.parse(metadataJson);
		if (typeof parsed !== 'object' || parsed === null) return null;
		const reference = (parsed as Record<string, unknown>).reference;
		return typeof reference === 'string' && reference.trim() ? reference : null;
	} catch {
		return null;
	}
}

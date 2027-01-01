import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every bulk destruction of transactions writes `sensitive_delete` (#250 L4b-2). The writers are
 * few and the route logs, not the helper (the helper knows no actor for an admin's delete), so the
 * gate is a MIRROR: the set of files that destroy transactions, directly or through the two
 * relations that cascade into them (`User`, `Account`, schema.prisma), is pinned, and each door is
 * pinned to a `logSensitiveDelete` call carrying ITS operation, so a file holding two doors cannot
 * pass on one call (contradiction pass F4). A new writer fails the first test, which forces the
 * question « is this a bulk delete? » rather than letting it pass unread.
 *
 * WHAT IT READS: every tracked `.ts` under `src/` that is not a spec, a db-smoke or generated, with
 * comments removed so a comment naming a call cannot stand in for it. ITS PREMISE: a writer calls
 * a Prisma delegate by its model's name, then `.delete` or `.deleteMany` (the model list is REV 3c's).
 *
 * REV 3 (owner ruling 3, « everything gets traced »): every deletion of table A, one row included,
 * so the mirror also reads the models of the one-row deletes, and a HELPER is pinned by its own
 * module and every file importing it from there, whatever local name the import gives it: settings
 * imports `deleteTag` as `deleteTagService`, and a name-based caller search does not see that door.
 * A helper whose own body logs (`pruneOrphanTags`, the only place that knows it deleted) is its own
 * door, and its importers are pinned without being doors.
 *
 * REV 3b: the gate pins the NUMBER of writer call sites per file, so a new delete inside a file
 * already pinned fails too (a file-level mirror let three member deletions through, in files whose
 * other delete was a door). The regex reads every model table A deletes from, the restore's purge
 * included, and `session`, whose deletes are part of the two account deletes.
 *
 * REV 3c (contradiction pass F1, owner ruling 7, 2026-10-28): the regex reads EVERY model of
 * schema.prisma a delete can reach, the system ones and the two that cascade from Transaction
 * included, a nested `deleteMany:` inside an update, and a soft delete (`deletedAt: new Date(`),
 * because the member pressed Delete and has no undo. NOT READ, and none exists today: a soft
 * delete given a date through a variable (`deletedAt: now`), a nested `delete:` relation write, a
 * delegate held in a variable or reached by brackets (`prisma['transaction']`), raw SQL, a dynamic
 * `import()` of a helper's module, and anything outside `src/`: `scripts/normalize-names.mjs` runs
 * the boot backfill for an operator and prints its report instead of logging it.
 *
 * The writers that destroy no member data are named in NOT_A_DOOR with the reason, rather than
 * silently excluded.
 */

const ROOT = process.cwd();
const WRITER =
	/\b(?:transaction|user|account|session|importBatch|tag|category|categoryRule|categorizationRule|monthlyBudget|columnMapping|rememberedAccount|categoryNatureMapping|bankConnection|recurringStreamAction|scheduledTransaction|savingsGoal|netWorthSnapshot|netWorthAccount|transactionSplit|transactionTag|recoveryCode|pendingMfaChallenge|inferenceHalt|bankAuthorizationRequest|loginAttempt|invitation|receipt|receiptFileRemoval)\.delete(?:Many)?\(|\bdeletedAt:\s*new Date\(|\bdeleteMany:/g;

const files = execFileSync('git', ['ls-files', 'src'], { cwd: ROOT, encoding: 'utf8' })
	.split('\n')
	.filter((path) => path.endsWith('.ts'))
	.filter((path) => !/\.spec\.ts$|\.db-smoke\.ts$|\/paraglide\/|\/generated\//.test(path));

const code = (path: string) =>
	readFileSync(`${ROOT}/${path}`, 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\/\/.*$/gm, '');

const sitesIn = (path: string) => code(path).match(WRITER)?.length ?? 0;
const writerSites = Object.fromEntries(
	files.map((path) => [path, sitesIn(path)] as const).filter(([, sites]) => sites > 0)
);

/**
 * Every writer file and how many writer call sites it holds. A new site in any of them, or a new
 * file, fails, and forces the question « which operation of table A is this, or why is it not one? »
 */
const WRITER_SITES: Record<string, number> = {
	// adjustGap removing an adjustment that is no longer needed.
	'src/lib/server/accounts/reconciliation.ts': 1,
	// The purge: eighteen models, one restore.
	'src/lib/server/backup/import.ts': 18,
	'src/lib/server/ai/inferenceHalt.ts': 1,
	// The pending challenges a sign-in ends with the account's sessions, and the sessions a reset ends.
	'src/lib/server/auth/endAccess.ts': 3,
	'src/lib/server/auth/mfaChallenge.ts': 3,
	'src/lib/server/auth/rateLimit.ts': 4,
	// The recovery codes a new set replaces, and the ones two-factor turned off drops.
	'src/lib/server/auth/totpEnrolment.ts': 1,
	'src/lib/server/auth/twoFactorReset.ts': 1,
	// deleteBankConnection, and the expired authorization requests.
	'src/lib/server/banking/sync/service.ts': 2,
	'src/lib/server/budget/dashboard.ts': 1,
	// deleteCategoryWithin: nature mapping, budget, category.
	'src/lib/server/categories/service.ts': 3,
	'src/lib/server/categorization/deleteRule.ts': 1,
	// The overrule in rememberAnsweredAccount, and forgetRememberedAccount.
	'src/lib/server/import/accountMemory.ts': 2,
	// The batch's transactions, then the batch.
	'src/lib/server/import/deleteBatch.ts': 2,
	'src/lib/server/import/mapping/store.ts': 1,
	'src/lib/server/import/persist.ts': 1,
	'src/lib/server/naming/backfill.ts': 4,
	'src/lib/server/net-worth/service.ts': 1,
	// The orders carried out, once their files are gone.
	'src/lib/server/receipts/removals.ts': 1,
	// deleteReceipt, and an upload withdrawing the removal it wrote first in case it was cut short.
	'src/lib/server/receipts/service.ts': 2,
	'src/lib/server/savings-goals/service.ts': 1,
	'src/lib/server/scheduled/service.ts': 1,
	'src/lib/server/tags/bulk.ts': 1,
	// deleteTag, pruneOrphanTags, and the unlinking of setTransactionTags and replaceTagsWithin.
	'src/lib/server/tags/service.ts': 4,
	'src/lib/server/transactions/delete.ts': 1,
	// The nature taken off a category, from the page and by the API.
	'src/lib/server/transactions/nature.ts': 2,
	// replaceSplits and clearSplits.
	'src/lib/server/transactions/splits.ts': 2,
	// The prune in recordStreamAction, and undoStreamAction.
	'src/lib/server/upcoming-bills/service.ts': 2,
	// deleteUser: sessions, transactions, user.
	'src/routes/admin/+page.server.ts': 3,
	// deleteAccount: sessions, transactions, user.
	'src/routes/settings/+page.server.ts': 3
};

type Door = [door: string, operation: string];

const SETTINGS = 'src/routes/settings/+page.server.ts';
const CATEGORIES = 'src/routes/categories/+page.server.ts';
/** What the API deletes (#1804), at once or when the day has come: one entry per kind, each with its log. */
const API = 'src/lib/server/api/deletable.ts';

/** The routes that delete through Prisma themselves, and the operation each logs. */
const ROUTE_DOORS: Door[] = [
	[SETTINGS, 'delete_account'],
	['src/routes/admin/+page.server.ts', 'delete_user']
];

/**
 * Each helper by its module and export, every door into it with the operation that door logs, and
 * the files importing it when they are not the doors (a helper that logs itself).
 */
const HELPERS: { module: string; name: string; doors: Door[]; importers?: string[] }[] = [
	{
		module: 'src/lib/server/backup/import.ts',
		name: 'restoreBackup',
		doors: [[SETTINGS, 'restore']]
	},
	{
		module: 'src/lib/server/import/deleteBatch.ts',
		name: 'deleteImportBatch',
		doors: [
			['src/routes/imports/+page.server.ts', 'import_cancel'],
			['src/routes/import/columns/+page.server.ts', 'import_replace']
		]
	},
	{
		module: 'src/lib/server/transactions/delete.ts',
		name: 'deleteTransactionWithin',
		doors: [
			['src/routes/transactions/+page.server.ts', 'delete_transaction'],
			[API, 'delete_transaction']
		]
	},
	{
		module: 'src/lib/server/categories/service.ts',
		name: 'deleteCategoryWithin',
		doors: [
			[CATEGORIES, 'delete_category'],
			[API, 'delete_category']
		]
	},
	{
		module: 'src/lib/server/categorization/deleteRule.ts',
		name: 'deleteRuleWithin',
		doors: [
			['src/routes/rules/+page.server.ts', 'delete_rule'],
			[API, 'delete_rule']
		]
	},
	{
		module: 'src/lib/server/tags/service.ts',
		name: 'deleteTag',
		doors: [
			['src/routes/settings/tags/+page.server.ts', 'delete_tag'],
			[API, 'delete_tag']
		]
	},
	{
		module: 'src/lib/server/tags/service.ts',
		name: 'pruneOrphanTags',
		doors: [['src/lib/server/tags/service.ts', 'prune_tags']],
		importers: ['src/lib/server/tags/bulk.ts', 'src/routes/rules/+page.server.ts']
	},
	{
		module: 'src/lib/server/tags/service.ts',
		name: 'pruneOrphanTagsWithin',
		doors: [
			['src/lib/server/api/writers.ts', 'prune_tags'],
			['src/lib/server/api/ruleWriters.ts', 'prune_tags']
		],
		// Its two callers log what it returns: `prune_tags`, checked on both below.
		importers: [
			'src/lib/server/api/writers.ts',
			'src/lib/server/api/ruleWriters.ts',
			'src/lib/server/categorization/deleteRule.ts'
		]
	},
	{
		module: 'src/lib/server/budget/dashboard.ts',
		name: 'deleteBudget',
		doors: [
			['src/routes/budgets/+page.server.ts', 'delete_budget'],
			[API, 'delete_budget']
		]
	},
	{
		module: 'src/lib/server/import/mapping/store.ts',
		name: 'deleteColumnMapping',
		doors: [['src/routes/settings/remembered-columns/+page.server.ts', 'delete_column_mapping']]
	},
	{
		module: 'src/lib/server/import/accountMemory.ts',
		name: 'forgetRememberedAccount',
		doors: [
			['src/routes/settings/remembered-accounts/+page.server.ts', 'forget_remembered_account']
		]
	},
	{
		module: 'src/lib/server/transactions/nature.ts',
		name: 'deleteCategoryNatureMapping',
		doors: [[CATEGORIES, 'delete_nature_mapping']]
	},
	{
		module: 'src/lib/server/transactions/nature.ts',
		name: 'clearCategoryNatureWithin',
		doors: [['src/lib/server/api/writers.ts', 'delete_nature_mapping']]
	},
	{
		module: 'src/lib/server/banking/sync/service.ts',
		name: 'deleteBankConnection',
		doors: [['src/routes/imports/bank-connections/+page.server.ts', 'delete_bank_connection']]
	},
	{
		module: 'src/lib/server/upcoming-bills/service.ts',
		name: 'undoStreamAction',
		doors: [['src/routes/upcoming-bills/+page.server.ts', 'undo_bill_action']]
	},
	// Owner ruling 7: the two soft deletes.
	{
		module: 'src/lib/server/net-worth/service.ts',
		name: 'deleteNetWorthAccount',
		doors: [['src/routes/net-worth/+page.server.ts', 'delete_net_worth_account']]
	},
	{
		module: 'src/lib/server/net-worth/service.ts',
		name: 'deleteNetWorthAccountWithin',
		doors: [[API, 'delete_net_worth_account']]
	},
	{
		module: 'src/lib/server/savings-goals/service.ts',
		name: 'deleteSavingsGoal',
		doors: [
			['src/routes/net-worth/+page.server.ts', 'delete_savings_goal'],
			[API, 'delete_savings_goal']
		]
	},
	{
		module: 'src/lib/server/scheduled/service.ts',
		name: 'deleteScheduledTransaction',
		doors: [
			['src/routes/upcoming-bills/+page.server.ts', 'delete_scheduled_transaction'],
			[API, 'delete_scheduled_transaction']
		]
	},
	{
		module: 'src/lib/server/receipts/service.ts',
		name: 'deleteReceipt',
		doors: [
			['src/routes/transactions/+page.server.ts', 'delete_receipt'],
			['src/routes/receipts/+page.server.ts', 'delete_receipt']
		]
	},
	{
		module: 'src/lib/server/receipts/service.ts',
		name: 'deleteReceiptWithin',
		doors: [[API, 'delete_receipt']]
	},
	// Deleted within `deleteRuleWithin`, which says how many: each caller logs them.
	{
		module: 'src/lib/server/categorization/deleteRule.ts',
		name: 'deleteRuleWithin',
		doors: [
			['src/routes/rules/+page.server.ts', 'prune_tags'],
			[API, 'prune_tags']
		]
	},
	// Rev 3b: the helpers that log themselves, each the only place that knows it deleted.
	{
		module: 'src/lib/server/accounts/reconciliation.ts',
		name: 'adjustGap',
		doors: [['src/lib/server/accounts/reconciliation.ts', 'delete_transaction']],
		importers: ['src/routes/settings/accounts/[accountId]/+page.server.ts']
	},
	{
		module: 'src/lib/server/import/accountMemory.ts',
		name: 'rememberAnsweredAccount',
		doors: [['src/lib/server/import/accountMemory.ts', 'overrule_remembered_account']],
		importers: ['src/routes/import/+page.server.ts', 'src/routes/import/columns/+page.server.ts']
	},
	{
		module: 'src/lib/server/upcoming-bills/service.ts',
		name: 'recordStreamAction',
		doors: [['src/lib/server/upcoming-bills/service.ts', 'prune_bill_actions']],
		importers: ['src/routes/upcoming-bills/+page.server.ts']
	},
	{
		module: 'src/lib/server/upcoming-bills/service.ts',
		name: 'recordStreamActionWithin',
		doors: [['src/lib/server/api/planWriters.ts', 'prune_bill_actions']]
	}
];

/** Writer sites that destroy no member data, each with why. */
const NOT_A_DOOR: [path: string, reason: string][] = [
	[
		'src/lib/server/import/persist.ts',
		'deleteEmptyImportBatch: its own where clause requires the batch to hold no transactions'
	],
	[
		'src/lib/server/naming/backfill.ts',
		'the boot merge of duplicate names: no actor, logs its rowsMerged; it repoints every relation onto a loser before deleting it (mergeRepointsEveryRelation.spec.ts, #1086)'
	],
	[
		'src/lib/server/auth/totpEnrolment.ts',
		'recovery codes replaced by a new set: sign-in material, the re-authentication events'
	],
	[
		'src/lib/server/auth/twoFactorReset.ts',
		'recovery codes dropped with two-factor: sign-in material, the re-authentication events or budgetpilot.authn.two_factor_reset_on_server'
	],
	[
		'src/lib/server/ai/inferenceHalt.ts',
		'the admin AI kill switch lifted: budgetpilot.ai.inference_resumed'
	],
	[
		'src/lib/server/auth/endAccess.ts',
		"pending second-factor challenges: sign-in material, the L3 sign-in events; and the sessions a reset, a suspension or an administrator ends, recorded by authz_admin or the server's reset event"
	],
	[
		'src/lib/server/auth/mfaChallenge.ts',
		'pending second-factor challenges, expired or spent: the L3 sign-in events'
	],
	[
		'src/lib/server/auth/rateLimit.ts',
		'expired sign-in attempts purged (system retention, no actor), and a sign-in attempt withdrawing ' +
			'its own row written by the same request when it is refused, its credential was right, or ' +
			'it failed before its credential was judged (logged as the sign-in or refusal it was, or as ' +
			'the request error)'
	],
	[
		'src/lib/server/receipts/removals.ts',
		'orders to remove a file, dropped once carried out: the deletion that wrote them logged it'
	],
	[
		'src/lib/server/tags/bulk.ts',
		'undoBulkTag unlinks tags from transactions: an edit, owner ruling 4, #1080'
	],
	[
		'src/lib/server/transactions/splits.ts',
		"replaceSplits and clearSplits replace a transaction's splits: an edit, owner ruling 4, #1080"
	]
];

/** The repository path an import specifier names, without its extension; null for a package. */
function resolveSpecifier(from: string, specifier: string): string | null {
	const path = specifier.startsWith('$lib/')
		? `src/lib/${specifier.slice('$lib/'.length)}`
		: specifier.startsWith('.')
			? posix.join(posix.dirname(from), specifier)
			: null;
	return path?.replace(/\.(ts|js)$/, '') ?? null;
}

/**
 * The files importing `name` from `module`, read from the import statements, so an alias
 * (`deleteTag as deleteTagService`) and a namespace import both count. A type-only import cannot
 * call, so it does not.
 */
function importersOf(module: string, name: string): string[] {
	const target = module.replace(/\.ts$/, '');
	const statement =
		/\b(?:import|export)\s+(type\s+)?(?:\w+\s*,\s*)?(?:\{([^}]*)\}|\*\s+as\s+\w+)\s+from\s+['"]([^'"]+)['"]/g;
	const named = new RegExp(`^${name}(?:\\s+as\\s+\\w+)?$`);
	return files
		.filter((path) =>
			[...code(path).matchAll(statement)].some(
				([, typeOnly, names, specifier]) =>
					!typeOnly &&
					resolveSpecifier(path, specifier) === target &&
					(names === undefined ||
						names
							.split(',')
							.map((part) => part.trim())
							.some((part) => named.test(part)))
			)
		)
		.sort();
}

const doors = [...ROUTE_DOORS, ...HELPERS.flatMap((helper) => helper.doors)];

describe('every deletion a member or admin triggers logs sensitive_delete', () => {
	// The first figures calibrate: the files were read, and the sites found are the ones pinned.
	it('reads the files and finds exactly the known writer sites, file by file', () => {
		expect([
			files.length > 100,
			Object.values(writerSites).reduce((total, sites) => total + sites, 0),
			writerSites
		]).toEqual([true, 73, WRITER_SITES]);
	});

	// Every writer file is a door, a helper's module or a named non-door, and nothing else.
	it('classifies every writer file', () => {
		expect(Object.keys(WRITER_SITES).sort()).toEqual(
			[
				...new Set([
					...ROUTE_DOORS.map(([path]) => path),
					...HELPERS.map((helper) => helper.module),
					...NOT_A_DOOR.map(([path]) => path)
				])
			].sort()
		);
	});

	// The operation literal is matched inside a `logSensitiveDelete(` or `logApiDelete(` call, so a file with several
	// doors needs every call. The first two figures calibrate: every door was read, and
	// `delete_transaction` is the one operation with two of them.
	it('each door logs sensitive_delete with its own operation', () => {
		const call = (operation: string) =>
			new RegExp(`log(?:SensitiveDelete|ApiDelete)\\([^;]*'${operation}'`, 's');
		expect([
			doors.length,
			new Set(doors.map(([, operation]) => operation)).size,
			doors.filter(([path, operation]) => !call(operation).test(code(path))).map(String)
		]).toEqual([39, 22, []]);
	});

	// #187: a member's deletion of some transactions asks before it takes rows a checked statement
	// covers. A door that reads no lock is listed here on purpose: a new one fails this test first.
	it('each door reads the statement lock, or is listed as free of it', () => {
		const reads = ([path]: Door) =>
			/'unlock_reconciled'/.test(code(path)) &&
			/\blocked(?:By|RowsOf)\(/.test(code(path)) &&
			/'unlock'\) !== '1'/.test(code(path));
		const operations = (list: Door[]) => list.map(([, operation]) => operation).sort();
		expect([
			operations(doors.filter(reads)),
			operations(doors.filter((door) => !reads(door)))
		]).toEqual([
			// `delete_receipt` moves no balance and asks nothing: read by file, it shares its page's lock.
			['delete_receipt', 'delete_transaction', 'import_cancel', 'import_replace'],
			[
				// Every transaction of the member goes, the accounts with them.
				'delete_account',
				'delete_user',
				'restore',
				// `adjustGap` removes the adjustment only when that closes the difference it names.
				'delete_transaction',
				// The API refuses every row a statement covers, whatever is sent (`lockedBy`, api.db-smoke.ts).
				'delete_transaction',
				// These delete no transaction.
				'delete_receipt',
				'delete_bank_connection',
				'delete_budget',
				'delete_budget',
				'delete_category',
				'delete_category',
				'delete_column_mapping',
				'delete_nature_mapping',
				'delete_nature_mapping',
				'delete_net_worth_account',
				'delete_net_worth_account',
				'delete_receipt',
				'delete_rule',
				'delete_rule',
				'delete_savings_goal',
				'delete_savings_goal',
				'delete_scheduled_transaction',
				'delete_scheduled_transaction',
				'delete_tag',
				'delete_tag',
				'forget_remembered_account',
				'overrule_remembered_account',
				'prune_bill_actions',
				'prune_bill_actions',
				'prune_tags',
				'prune_tags',
				'prune_tags',
				'prune_tags',
				'prune_tags',
				'undo_bill_action'
			].sort()
		]);
	});

	// By module, not by local name. The settings door imports `deleteTag` as `deleteTagService`: a
	// detector that cannot see the alias reports no importer for it and fails this row.
	it('each helper is imported only by its listed files', () => {
		expect(HELPERS.map((helper) => [helper.name, importersOf(helper.module, helper.name)])).toEqual(
			HELPERS.map((helper) => [
				helper.name,
				[...new Set(helper.importers ?? helper.doors.map(([path]) => path))].sort()
			])
		);
	});

	it('each bulk helper is called only from its listed doors', () => {
		const callers = (name: string) =>
			files.filter((path) => new RegExp(`\\b${name}\\(`).test(code(path))).sort();
		expect([callers('restoreBackup'), callers('deleteImportBatch')]).toEqual([
			['src/lib/server/backup/import.ts', 'src/routes/settings/+page.server.ts'],
			[
				'src/lib/server/import/deleteBatch.ts',
				'src/routes/import/columns/+page.server.ts',
				'src/routes/imports/+page.server.ts'
			]
		]);
	});
});

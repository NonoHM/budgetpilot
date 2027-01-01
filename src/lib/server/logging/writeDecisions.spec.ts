import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { REGISTRY } from './events';

/**
 * Every write to the database has a logging decision (#1088). A file holding a Prisma write is
 * pinned with its number of write sites and with why its writes are or are not logged, so a new
 * write, in a new file or beside the pinned ones, fails here until someone answers « does this
 * change need a log line? ». Before this gate only deletes were pinned
 * (`sensitiveDeleteDoors.spec.ts`, which keeps its per-door map), and 23 create and update paths
 * shipped with no line and no decision (#1087).
 *
 * WHAT IT READS: every tracked `.ts`, `.js`, `.mjs` and `.svelte` under `src/` that is not a spec,
 * a db-smoke or generated, with comments removed so a comment naming a call cannot count. A script's
 * comments are removed by the TypeScript printer, which knows a string from a comment, so `'*\/*'`
 * or a URL cannot swallow the code after it (contradiction pass 1088-note-1, F3). A SITE is
 * `<model>.<write method>(`, the model list read from `prisma/schema.prisma` so a new model is read
 * without editing this file, with whitespace, `?.` and a type argument allowed between the parts so
 * a reflowed or generic call still counts; or a raw SQL call, which can write whatever its text says,
 * so its file is pinned and exempted rather than left out.
 *
 * WHEN IT FIRES: a site added, a site removed, a new file. NOT on an edit inside an existing site,
 * such as a nested `create:` added to an update's data, which is the issue's own scope. NOT on a
 * write SWAPPED for another in the same file, which keeps the count (F1); and a `logged:` decision
 * is checked to name a real event, not to be written by a call (F2), because the issue rules out a
 * per-door map for non-delete writes. The diff of a swap still shows both lines to a reviewer.
 * NOT READ, and none exists today: a delegate held in a variable or reached by brackets, a
 * `$extends` query override. NOT READ by design: anything outside `src/`, so the migrations' SQL run
 * at boot and the scripts under `scripts/`; and the driver adapter's own `executeRaw`
 * (`serializedSqliteAdapter.ts`), which forwards the statements Prisma sends.
 */

const ROOT = process.cwd();

const MODELS = [
	...readFileSync(`${ROOT}/prisma/schema.prisma`, 'utf8').matchAll(/^model (\w+) \{/gm)
].map(([, name]) => name[0].toLowerCase() + name.slice(1));

const METHODS = [
	'create',
	'createMany',
	'createManyAndReturn',
	'update',
	'updateMany',
	'updateManyAndReturn',
	'upsert',
	'delete',
	'deleteMany'
];

const SITE = new RegExp(
	`\\b(?:${MODELS.join('|')})\\s*\\??\\.\\s*(?:${METHODS.join('|')})\\s*(?:<[^<>()]*>\\s*)?\\(|\\$(?:execute|query)Raw(?:Unsafe)?\\s*[\`(]`,
	'g'
);

const printer = ts.createPrinter({ removeComments: true });

// A `.svelte` file is not a script, so its comments go by pattern; it cannot import the server
// client anyway, so a string holding `/*` there could only hide a write that cannot exist. Comments
// and sites are matched as tokens of one pass and only the sites counted: removing a comment first
// could join the text around it into a site that is not there (CodeQL, PR #1137).
const SVELTE_TOKEN = new RegExp(`<!--[\\s\\S]*?-->|/\\*[\\s\\S]*?\\*/|//.*$|${SITE.source}`, 'gm');

const sitesIn = (text: string, svelte = false) =>
	svelte
		? [...text.matchAll(SVELTE_TOKEN)].filter(([token]) => !/^(?:<!--|\/\*|\/\/)/.test(token))
				.length
		: (printer
				.printFile(
					ts.createSourceFile('file.ts', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
				)
				.match(SITE)?.length ?? 0);

const files = execFileSync('git', ['ls-files', 'src'], { cwd: ROOT, encoding: 'utf8' })
	.split('\n')
	.filter((path) => /\.(ts|js|mjs|svelte)$/.test(path))
	.filter((path) => !/\.spec\.[jt]s$|\.db-smoke\.ts$|\/paraglide\/|\/generated\//.test(path));

const measured = Object.fromEntries(
	files
		.map(
			(path) =>
				[path, sitesIn(readFileSync(`${ROOT}/${path}`, 'utf8'), path.endsWith('.svelte'))] as const
		)
		.filter(([, sites]) => sites > 0)
);

type Decision = `logged: ${string}` | `covered: #${number}${string}` | `exempt: ${string}`;

/**
 * Each file holding a write, its number of sites, and its decisions: `logged: <event>` names an
 * event of REGISTRY written for those writes, wherever the line is written (often the route that
 * calls the helper); `covered: #<n>` an open issue that decides them; `exempt: <reason>` why no
 * line is owed. A file whose writes differ lists one decision per kind.
 */
const DECISIONS: Record<string, { sites: number; decisions: Decision[] }> = {
	'src/lib/server/accounts/reconciliation.ts': {
		sites: 6,
		decisions: ['logged: sensitive_update', 'logged: sensitive_create', 'logged: sensitive_delete']
	},
	'src/lib/server/accounts/service.ts': {
		sites: 3,
		decisions: [
			'logged: sensitive_create',
			'covered: #1080, renaming and archiving a statement account are edits'
		]
	},
	'src/lib/server/ai/inferenceHalt.ts': {
		sites: 2,
		decisions: [
			'logged: budgetpilot.ai.inference_halted',
			'logged: budgetpilot.ai.inference_resumed'
		]
	},
	// #1802: the rest is written by the pages' own functions, and logged here all the same.
	'src/lib/server/api/deletions.ts': {
		sites: 7,
		decisions: [
			'logged: sensitive_delete',
			'logged: sensitive_update',
			'exempt: a request seen, gone, or dropped with its token or the API: nothing of the member changes'
		]
	},
	'src/lib/server/api/detailWriters.ts': {
		sites: 2,
		decisions: ['logged: sensitive_update']
	},
	'src/lib/server/api/planWriters.ts': {
		sites: 6,
		decisions: ['logged: sensitive_create', 'logged: sensitive_update']
	},
	'src/lib/server/api/ruleWriters.ts': {
		sites: 5,
		decisions: ['logged: sensitive_create', 'logged: sensitive_update']
	},
	'src/lib/server/api/writers.ts': {
		sites: 8,
		decisions: ['logged: sensitive_create', 'logged: sensitive_update']
	},
	'src/lib/server/auth.ts': {
		sites: 13,
		decisions: [
			'logged: authn_login_success',
			'logged: user_created',
			'logged: session_logout',
			'logged: budgetpilot.session.settings_applied',
			'logged: budgetpilot.authn.reauth_success',
			'logged: budgetpilot.session.revoked',
			'exempt: a session end moved forward or its token rotated grants nothing new, and a cookie that stopped working writes budgetpilot.session.invalid',
			'exempt: the boot step that caps an access confirmation only ever shortens it',
			'exempt: signInFactorsStillCurrent writes back the hash it read, a guard that changes nothing',
			'exempt: commitWithLiveSession writes back the revokedAt it matched, a lock that changes nothing',
			'exempt: a temporary password signing in again ends the session its first use opened, and that sign-in is logged'
		]
	},
	'src/lib/server/auth/accessTokens.ts': {
		sites: 6,
		decisions: [
			'logged: authn_token_created',
			'logged: authn_token_revoked',
			'logged: budgetpilot.authn.token_used',
			'exempt: a token ended for 30 days, deleted when the member next creates one, and the write that only locks the member row'
		]
	},
	'src/lib/server/auth/emailChange.ts': {
		sites: 1,
		decisions: ['logged: budgetpilot.authn.email_change']
	},
	'src/lib/server/auth/alertAddresses.ts': {
		sites: 9,
		decisions: [
			'logged: budgetpilot.authn.email_change',
			'logged: authz_admin',
			'logged: budgetpilot.authn.password_reset_on_server',
			'logged: authn_password_change',
			'logged: budgetpilot.authn.second_factor_change'
		]
	},
	'src/lib/server/auth/endAccess.ts': {
		sites: 5,
		decisions: [
			'logged: authn_token_revoked',
			'exempt: pending second-factor challenges, ended with the change its door logs',
			"exempt: the sessions a reset ends, logged by the reset: authz_admin or the server's own event"
		]
	},
	'src/lib/server/auth/invitations.ts': {
		sites: 2,
		decisions: ['logged: authz_admin']
	},
	'src/lib/server/auth/mfaChallenge.ts': {
		sites: 4,
		decisions: [
			'logged: budgetpilot.authn.second_factor_required',
			'exempt: expired or spent second-factor challenges, sign-in material recorded by the sign-in events'
		]
	},
	'src/lib/server/auth/passwordReset.ts': {
		sites: 1,
		decisions: ['logged: authn_password_change']
	},
	'src/lib/server/auth/rateLimit.ts': {
		sites: 6,
		decisions: [
			"exempt: the limiter's own record of an attempt and its expiry; a refused attempt writes excess_rate_limit_exceeded",
			'exempt: a sign-in attempt claims its row before the credential is checked and withdraws it when refused or settled right; the request is logged as the sign-in or the refusal it was',
			'exempt: the wrong passwords typed before a reset by mail, forgotten with the change, which is logged'
		]
	},
	'src/lib/server/auth/recoveryCodes.ts': {
		sites: 1,
		decisions: [
			'logged: authn_login_success',
			'logged: budgetpilot.authn.reauth_success',
			'logged: budgetpilot.authn.second_factor_change'
		]
	},
	'src/lib/server/auth/securityEvents.ts': {
		sites: 7,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_update',
			"exempt: the member's own security activity, written beside the event of the door that changed (#1192); a row past retention deleted by age; an unknown address runs the same queries on no row, so its timing matches"
		]
	},
	'src/lib/server/auth/serverResets.ts': {
		sites: 1,
		decisions: [
			'logged: budgetpilot.authn.password_reset_on_server',
			'logged: budgetpilot.authn.two_factor_reset_on_server'
		]
	},
	'src/lib/server/auth/suspension.ts': {
		sites: 3,
		decisions: [
			'logged: authz_admin',
			'exempt: the invitations and the alert state that end with the suspension its door logs'
		]
	},
	'src/lib/server/auth/temporaryPassword.ts': {
		sites: 6,
		decisions: [
			'logged: authz_admin',
			'logged: budgetpilot.authn.password_reset_on_server',
			'exempt: useTemporaryPassword only ever shortens its life, and the sign-in using it is logged'
		]
	},
	'src/lib/server/auth/totpAcceptance.ts': {
		sites: 1,
		decisions: [
			'exempt: the last accepted code step, a replay guard; the sign-in or re-authentication it completes is logged'
		]
	},
	'src/lib/server/auth/totpEnrolment.ts': {
		sites: 3,
		decisions: ['logged: budgetpilot.authn.second_factor_change']
	},
	'src/lib/server/auth/twoFactorReset.ts': {
		sites: 4,
		decisions: [
			'logged: budgetpilot.authn.two_factor_reset_on_server',
			'logged: budgetpilot.authn.second_factor_change'
		]
	},
	'src/lib/server/auth/profile.ts': {
		sites: 1,
		decisions: [
			'exempt: the name and date of birth a member gives of themselves; they open nothing (#1905)'
		]
	},
	'src/lib/server/backup/import.ts': {
		sites: 56,
		decisions: [
			'logged: sensitive_delete',
			'covered: #1080, the base currency a restore puts back (#1483)',
			'exempt: the name and date of birth a restore puts back; they open nothing (#1905)'
		]
	},
	'src/lib/server/banking/sync/accountIdentity.ts': {
		sites: 1,
		decisions: ['exempt: the id a bank account is matched by, changed for the same account (#1996)']
	},
	'src/lib/server/banking/sync/service.ts': {
		sites: 16,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_update',
			'logged: sensitive_delete',
			'exempt: the balance the bank last sent, kept to prefill a form and cleared with the connection (#187)',
			'exempt: a bank authorization that has not completed grants no access (docs/logging.md, « What is not logged »)',
			'exempt: the bookkeeping of a sync: its start time, the expired or error status and the point the next sync fetches from'
		]
	},
	'src/lib/server/budget/dashboard.ts': {
		sites: 6,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'covered: #1080, a budget edited in place'
		]
	},
	'src/lib/server/categories/defaults.ts': {
		sites: 3,
		decisions: [
			'logged: sensitive_create',
			'exempt: the default categories an account starts with, chosen by the application at registration or first sign-in'
		]
	},
	'src/lib/server/categories/references.ts': {
		sites: 7,
		decisions: ['covered: #1080, a category rename carried to what names it']
	},
	'src/lib/server/categories/resolve.ts': {
		sites: 1,
		decisions: ['logged: sensitive_create', 'covered: #1080, the category a budget edit names']
	},
	'src/lib/server/categories/service.ts': {
		sites: 6,
		decisions: [
			'logged: sensitive_update',
			'logged: sensitive_delete',
			'covered: #1080, a category renamed or given its default name on the page'
		]
	},
	'src/lib/server/categorization/deleteRule.ts': {
		sites: 1,
		decisions: ['logged: sensitive_delete']
	},
	'src/lib/server/categorization/defaultRules.ts': {
		sites: 2,
		decisions: [
			'logged: sensitive_create',
			'exempt: the default rules an account starts with, chosen by the application at registration or first sign-in'
		]
	},
	'src/lib/server/categorization/proposals.ts': {
		sites: 2,
		decisions: ['covered: #1080, a category, nature or suggestion set on transactions']
	},
	'src/lib/server/categorization/rules.ts': {
		sites: 2,
		decisions: [
			'logged: sensitive_create',
			'covered: #1080, rules applied to existing transactions recategorise them and add their tags'
		]
	},
	'src/lib/server/categorization/ruleFromCorrection.ts': {
		sites: 1,
		decisions: ['logged: sensitive_create']
	},
	'src/lib/server/categorization/ruleSuggestions.ts': {
		sites: 2,
		decisions: [
			'logged: sensitive_create',
			'exempt: a text the member asked /rules to stop suggesting; it hides a suggestion and changes no figure'
		]
	},
	'src/lib/server/database/idempotency.ts': {
		sites: 2,
		decisions: [
			'exempt: the key of what a request or a form added, written with it, deleted with the member or, a month old, once that is gone'
		]
	},
	'src/lib/server/database/advisoryLock.ts': {
		sites: 6,
		decisions: [
			'exempt: raw SELECTs that take, keep alive or release an advisory lock and read the database name; no row is written'
		]
	},
	'src/lib/server/database/plannerStats.ts': {
		sites: 1,
		decisions: [
			"exempt: SQLite's own row counts, no member's row; budgetpilot.database.planner_stats_failed reports a failure"
		]
	},
	'src/lib/server/database/privileges.ts': {
		sites: 1,
		decisions: [
			'exempt: a raw SELECT reading the role privileges; budgetpilot.database.overprivileged reports them'
		]
	},
	'src/lib/server/database/lockMember.ts': {
		sites: 1,
		decisions: ["exempt: a lock on the member's row, which changes nothing"]
	},
	'src/lib/server/import/accountBackfill.ts': {
		sites: 2,
		decisions: ['logged: budgetpilot.backfill.completed']
	},
	'src/lib/server/import/accountMemory.ts': {
		sites: 4,
		decisions: ['logged: sensitive_delete', 'logged: sensitive_create']
	},
	'src/lib/server/import/autoAccount.ts': {
		sites: 1,
		decisions: [
			'exempt: the account this import just created takes the file fragment (#1578), part of the create persist.ts logs'
		]
	},
	'src/lib/server/import/bringBackDeleted.ts': {
		sites: 1,
		decisions: ['logged: sensitive_update']
	},
	'src/lib/server/import/dedupeBackfill.ts': {
		sites: 1,
		decisions: ['logged: budgetpilot.backfill.completed']
	},
	'src/lib/server/import/dedupeRecomputeBackfill.ts': {
		sites: 1,
		decisions: ['logged: budgetpilot.backfill.completed']
	},
	'src/lib/server/import/deletedTransactions.ts': {
		sites: 1,
		decisions: ['logged: sensitive_delete']
	},
	'src/lib/server/import/deleteBatch.ts': {
		sites: 2,
		decisions: ['logged: sensitive_delete']
	},
	'src/lib/server/import/mapping/store.ts': {
		sites: 3,
		// sensitive_update: a kept sign answer replaced or cleared by the save (#1294), written by its
		// caller on `/import/columns`, which alone knows the answer it replaced.
		decisions: ['logged: sensitive_create', 'logged: sensitive_delete', 'logged: sensitive_update']
	},
	'src/lib/server/import/persist.ts': {
		sites: 6,
		decisions: [
			'logged: sensitive_create',
			'exempt: deleteEmptyImportBatch removes a batch that its own where clause requires to hold no transaction'
		]
	},
	'src/lib/server/money/totalsCurrency.ts': {
		sites: 2,
		decisions: [
			'covered: #1080, the base currency set in place (#1451)',
			'covered: #1080, the empty manual bucket follows the base in the same action (#1478)'
		]
	},
	'src/lib/server/naming/backfill.ts': {
		sites: 21,
		decisions: ['logged: budgetpilot.backfill.completed']
	},
	'src/lib/server/import/providerKeys.ts': {
		sites: 1,
		decisions: [
			'exempt: the duplicate check keys that follow that id, never what a row says (#1996)'
		]
	},
	'src/lib/server/instance/settings.ts': {
		sites: 3,
		decisions: ['logged: budgetpilot.config.setting_changed']
	},
	'src/lib/server/net-worth/contestedRepair.ts': {
		sites: 1,
		decisions: ['logged: budgetpilot.net_worth.links_withdrawn']
	},
	'src/lib/server/net-worth/link.ts': {
		sites: 1,
		decisions: ['covered: #1080, an account linked to a net worth line']
	},
	'src/lib/server/net-worth/loan.ts': {
		sites: 2,
		decisions: [
			"exempt: product data, the member's own balance kept as shown when its loan stops being followed (#191)"
		]
	},
	'src/lib/server/net-worth/positions.ts': {
		sites: 4,
		decisions: [
			'covered: #1080, the positions of a net worth line edited (#1460)',
			'logged: budgetpilot.prices.fetch'
		]
	},
	'src/lib/server/net-worth/service.ts': {
		sites: 13,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'covered: #1080, a net worth line edited or relinked'
		]
	},
	'src/lib/server/receipts/backup.ts': {
		sites: 1,
		decisions: ['logged: sensitive_delete']
	},
	'src/lib/server/receipts/removals.ts': {
		sites: 2,
		decisions: ['exempt: the queue of files to remove: bookkeeping of a deletion its door logs']
	},
	'src/lib/server/receipts/service.ts': {
		sites: 10,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'logged: sensitive_update',
			"exempt: a restored receipt takes its file back, part of the restore's own line",
			'exempt: the removal an upload writes first, so that a file cut short is cleaned up'
		]
	},
	'src/lib/server/savings-goals/service.ts': {
		sites: 5,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'covered: #1080, a savings goal edited',
			'exempt: the balance and the date a goal was first seen reached, refreshed while the page is read, written by no member action',
			'exempt: a dismissed banner, display state'
		]
	},
	'src/lib/server/scheduled/service.ts': {
		sites: 2,
		decisions: ['logged: sensitive_create', 'logged: sensitive_delete']
	},
	'src/lib/server/tags/bulk.ts': {
		sites: 2,
		decisions: ['covered: #1080, tags applied to or removed from transactions are edits']
	},
	// #1452: typed exchange rates. A save is the member's own setting, like a tag recoloured; a
	// removal is logged where the action calls it.
	'src/lib/server/money/memberRates.ts': {
		sites: 2,
		decisions: [
			'logged: sensitive_delete',
			'covered: #1080, a typed exchange rate set in place (#1452)'
		]
	},
	// #1458: which alerts the member wants and which ones were seen. Neither holds a figure of a
	// movement, and losing one changes what is shown as new, never a record.
	'src/lib/server/alerts/settings.ts': {
		sites: 1,
		decisions: ['covered: #1080, the alerts a member chose (#1458)']
	},
	'src/lib/server/assistant/access.ts': {
		sites: 1,
		decisions: ['covered: #1080, whether a member uses the assistant (#1995)']
	},
	'src/lib/server/dashboard/layout.ts': {
		sites: 1,
		decisions: ['covered: #1080, the dashboard layout a member chose (#1882)']
	},
	// #1722: how a PDF looks. The administrator's one, everybody's start, is an admin action.
	'src/lib/server/pdf/style.ts': {
		sites: 2,
		decisions: [
			'logged: authz_admin',
			'covered: #1080, the look a member chose for their PDFs (#1722)'
		]
	},
	'src/lib/server/alerts/inbox.ts': {
		sites: 2,
		decisions: ['exempt: marks on seen alerts, written by opening the page (#1458)']
	},
	'src/lib/server/alerts/devices.ts': {
		sites: 7,
		decisions: [
			'covered: #1080, a browser a member has their alerts shown in (#1734); turning it on is in their security activity',
			'exempt: a browser follows its member to a new session or goes with a revoked one, and both write their own line'
		]
	},
	'src/lib/server/alerts/mail.ts': {
		sites: 8,
		decisions: [
			'logged: budgetpilot.mail.send',
			'covered: #1080, where a member has their alerts mailed (#1735); turning it on is in their security activity',
			'exempt: a code waiting for its member, counted or cleared'
		]
	},
	'src/lib/server/alerts/push.ts': {
		sites: 20,
		decisions: [
			'logged: budgetpilot.alerts.push',
			'covered: #1080, where a member has their alerts sent (#1458); turning it on is in their security activity'
		]
	},
	// The ECB's public rates, install-wide and no member's data: each request is logged as
	// budgetpilot.rates.fetch with what it stored.
	'src/lib/server/money/referenceRates.ts': {
		sites: 2,
		decisions: ['logged: budgetpilot.rates.fetch']
	},
	// When a code was asked, and nothing else: the prices go through `positions.ts`.
	'src/lib/server/prices/refresh.ts': {
		sites: 2,
		decisions: ['logged: budgetpilot.prices.fetch']
	},
	'src/lib/server/tags/service.ts': {
		sites: 11,
		decisions: [
			'logged: sensitive_delete',
			'covered: #1080, a tag created by tagging, renamed, recoloured or relinked'
		]
	},
	'src/lib/server/transactions/categoryAuthorsReset.ts': {
		sites: 1,
		decisions: [
			'exempt: an operator command after a rollback (#1013), run from a terminal that prints its count; it changes no category and no figure, only marks every author unknown'
		]
	},
	'src/lib/server/transactions/nature.ts': {
		sites: 3,
		decisions: ['logged: sensitive_delete', 'covered: #1080, the nature a category is given']
	},
	'src/lib/server/transactions/selection.ts': {
		sites: 2,
		decisions: [
			'covered: #1080, the category of the ticked transactions, filed together or put back'
		]
	},
	'src/lib/server/transactions/note.ts': {
		sites: 1,
		decisions: ["covered: #1080, the member's note on their own transaction (#1939)"]
	},
	'src/lib/server/transactions/searchTextBackfill.ts': {
		sites: 4,
		decisions: ['logged: budgetpilot.backfill.completed']
	},
	'src/lib/server/transactions/splits.ts': {
		sites: 6,
		decisions: [
			"covered: #1080, a transaction's splits replaced or cleared, and the transfer pair a split unlinks"
		]
	},
	'src/lib/server/transactions/transferPairs.ts': {
		sites: 3,
		decisions: [
			'covered: #1080, a transfer pair confirmed or undone is an edit to two transactions'
		]
	},
	'src/lib/server/upcoming-bills/service.ts': {
		sites: 4,
		decisions: ['logged: sensitive_create', 'logged: sensitive_delete']
	},
	'src/lib/server/auth/administrators.ts': {
		sites: 3,
		decisions: [
			'exempt: the writes of the lock give a role to an account that has it',
			'exempt: the open invitations end with the only account, whose deletion writes sensitive_delete'
		]
	},
	'src/routes/admin/+page.server.ts': {
		sites: 4,
		decisions: ['logged: sensitive_delete', 'logged: authz_admin']
	},
	'src/routes/categories/+page.server.ts': {
		sites: 2,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'covered: #1080, a category renamed or given its default name',
			'exempt: dismissRenamePrompt stores that a prompt was dismissed, display state'
		]
	},
	'src/routes/force-password-change/+page.server.ts': {
		sites: 1,
		decisions: ['logged: authn_password_change']
	},
	'src/routes/register/+page.server.ts': {
		sites: 5,
		decisions: ['logged: user_created', 'logged: authz_admin']
	},
	'src/routes/rules/+page.server.ts': {
		sites: 5,
		decisions: [
			'logged: sensitive_create',
			'logged: sensitive_delete',
			'covered: #1080, a rule edited (its tag set replaced) or switched on or off'
		]
	},
	'src/lib/server/auth/sessionActions.ts': {
		sites: 1,
		decisions: ['logged: budgetpilot.session.revoked']
	},
	'src/routes/settings/alerts/+page.server.ts': {
		sites: 1,
		decisions: ['exempt: the same address written back, to hold its row (#2030)']
	},
	'src/routes/settings/+page.server.ts': {
		sites: 4,
		decisions: [
			'logged: sensitive_delete',
			'logged: budgetpilot.authn.reauth_success',
			'logged: authn_password_change'
		]
	},
	'src/lib/server/transactions/delete.ts': {
		sites: 1,
		decisions: ['logged: sensitive_delete']
	},
	'src/routes/transactions/+page.server.ts': {
		sites: 5,
		decisions: [
			'logged: sensitive_delete',
			'logged: sensitive_create',
			'covered: #1080, a category, nature or suggestion set on transactions'
		]
	}
};

function wellFormed(decision: string): boolean {
	const logged = /^logged: (\S+)/.exec(decision);
	// Own keys only: `in` would accept `constructor` (contradiction pass 1088-code-1).
	if (logged) return Object.hasOwn(REGISTRY, logged[1]);
	return /^covered: #\d+\b|^exempt: .{20,}/.test(decision);
}

const QUESTION =
	'A Prisma write was added, removed or moved. Does this change need a log line? Name the event, ' +
	'the issue, or the exemption, in DECISIONS with the new site count (#1088). A file listed here ' +
	'that holds no Prisma write is an artefact: a variable named like a model (`session.delete(` on ' +
	'a Map) counts as one; rename the variable rather than pinning it.';

describe('every database write has a logging decision', () => {
	// The detector against shapes it must and must not count, so the figures below cannot come from
	// a pattern that matches nothing or everything.
	it('counts a write site, a reflowed one and raw SQL, and nothing else', () => {
		expect([
			sitesIn('await tx.transaction.create({ data })'),
			sitesIn('await prisma.netWorthAccount\n\t\t.updateMany({ where })'),
			sitesIn('await client.$executeRawUnsafe(sql); await client.$queryRaw`SELECT 1`'),
			sitesIn("createHash('sha256').update(token); cookies.delete(NAME); running.delete(c)"),
			sitesIn('$queryRaw: (template: TemplateStringsArray) => Promise<unknown>;'),
			sitesIn('// await prisma.user.delete({ where })\n/* tx.tag.create( */'),
			sitesIn('await tx.tag?.create({}); await tx.tag.upsert<Args>({})'),
			sitesIn("const glob = 'src/**/*.ts'; await prisma.tag.create({}); const end = '*/';"),
			sitesIn("fetch('https://example.test'); await prisma.tag.delete({})"),
			sitesIn('<!-- prisma.tag.create( -->\n<p>{label}</p>', true),
			sitesIn('<p>prisma.tag<!-- x -->.create(</p>', true),
			sitesIn('<script>\n\tprisma.tag.create({}); // note\n</script>', true)
		]).toEqual([1, 1, 2, 0, 0, 0, 2, 1, 1, 0, 0, 1]);
	});

	it('reads the tree and every model of the schema', () => {
		expect([files.length > 300, MODELS.length, MODELS.includes('transaction')]).toEqual([
			true,
			47,
			true
		]);
	});

	it('finds the pinned total of write sites', () => {
		expect(
			Object.values(measured).reduce((total, sites) => total + sites, 0),
			QUESTION
		).toBe(437);
	});

	it('pins every file holding a write, with its number of sites', () => {
		const pinned = Object.fromEntries(
			Object.entries(DECISIONS).map(([path, { sites }]) => [path, sites])
		);
		expect(measured, QUESTION).toEqual(pinned);
	});

	// The form check against decisions it must refuse, so the sweep below cannot pass by accepting
	// everything.
	it('refuses an invented event, an inherited key, a bare exemption and an unnumbered issue', () => {
		expect(
			[
				'logged: sensitive_create',
				'logged: sensitive_creat',
				'logged: constructor',
				'exempt: none',
				'covered: the forced change'
			].map(wellFormed)
		).toEqual([true, false, false, false, false]);
	});

	it('gives every pinned file a decision in one of the three forms, naming a real event', () => {
		const malformed = Object.entries(DECISIONS).flatMap(([path, { decisions }]) =>
			(decisions.length === 0 ? ['(none)'] : decisions)
				.filter((decision) => !wellFormed(decision))
				.map((decision) => `${path}: ${decision}`)
		);
		expect([Object.keys(DECISIONS).length, malformed]).toEqual([101, []]);
	});
});

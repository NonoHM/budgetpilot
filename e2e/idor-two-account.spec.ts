import { globSync, readFileSync } from 'node:fs';
import { request as apiRequest, type APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_API_HEADERS, E2E_BASE_URL } from './config';
import { INSTANCE_PERMISSIONS } from '../src/lib/domain/permissions';
import * as m from '../src/lib/paraglide/messages';
import { ACCESS, type Access, type PageAccess } from '../src/lib/server/access/table';
import {
	E2E_BOOTSTRAP_ADMIN_EMAIL,
	E2E_BOOTSTRAP_ADMIN_PASSWORD,
	E2E_USER_EMAIL,
	E2E_USER_PASSWORD,
	submitForm,
	assertOk,
	type ActionResult
} from './seed';

/**
 * Two-account authorization battery: check 2 of the Phase 5 automation inventory, and the port
 * of the #184 pentest's local `idor.sh` (gitignored) into something that runs.
 *
 * WHY IT IS WORTH THE SECONDS IT COSTS. Per-user `userId` scoping is the central authorization
 * rule of this application and the strongest-verified requirement in the published assessment
 * (`v5.0.0-8.2.2`, `8.3.1`, `8.4.1`), and until this file existed it was guarded by a shell
 * script that no pipeline runs. A control that cannot fail loudly is not a control.
 *
 * TWO AXES, because the assessment verifies two different things and they fail differently:
 *
 *  - VERTICAL (`v5.0.0-8.2.1`), function-level: a non-admin reaching an admin-only surface.
 *  - HORIZONTAL (`v5.0.0-8.2.2`, `8.3.1`, `8.4.1`), data-level: one account reaching another
 *    account's rows by id. 'Tenant' is the right word: one instance hosts several households and
 *    `userId` is the whole boundary.
 *
 * THE CALIBRATION LEG IS NOT OPTIONAL, and it is the half `idor.sh` never had. Name the two
 * states this file must separate: "the server refused because the row belongs to someone else"
 * and "the request never did anything" (wrong action name, missing field, a route that 404s, a
 * context that was never logged in). BOTH produce a refusal and an unchanged victim. A battery
 * that only fires the attacker cannot tell them apart, and its green is then indistinguishable
 * from a battery pointed at nothing at all.
 *
 * So every id-bearing action is fired TWICE with the same payload shape: once by the attacker
 * against the victim's id (must refuse, victim unchanged), and once by the OWNER against their
 * own row (must succeed). The owner leg is what proves the payload is well-formed, the id is
 * real and reachable, and the action exists. Only then does the attacker's refusal mean scoping.
 *
 * THE ONE THAT PROVES IT, and the reason the fixture below looks the way it does.
 * `savingsGoal-dismiss` refuses its OWNER with the SAME 404 it gives the attacker, because
 * `dismissReachedBanner` filters on `reachedAt: { not: null }` and the goal was seeded unreached.
 * Two states, one reading: "refused because it is not yours" and "refused because it is not
 * reached" are indistinguishable through the attacker leg, so that probe would have been counted
 * as proof of isolation while measuring nothing but an unreached goal. It was the owner leg that
 * said so, on the first run.
 *
 * That is why `seedVictimRows` creates the goal already reached AND loads /net-worth once:
 * `reachedAt` is written lazily, on read. Anyone changing that fixture back to an unreached goal
 * silently converts this probe into a green that means nothing, and nothing else in the file
 * would notice.
 *
 * AND WHY THE EXPECTED OUTCOME IS DECLARED PER ACTION rather than asserted uniformly. The first
 * version of this file asserted that EVERY probe must be refused, and went red on `undoBulkTag`,
 * which is correct code: it is one `deleteMany` filtered on `transaction: { userId }`, it matches
 * zero rows, and deleting zero rows is not an error. The assertion was wrong, not the
 * application. It generalises past this file: a battery that expects one outcome from every
 * probe will eventually be wrong about a correct behaviour, and the wrongness arrives looking
 * exactly like a finding. Declare what each probe should do, and a row that MOVES is the signal.
 */

// The attacker is the disposable bootstrap ADMIN, deliberately: an admin is the hardest case for
// horizontal isolation, because a role that legitimately crosses the tenant boundary on /admin
// must still not reach another user's rows through the ordinary routes. It is also what
// idor.sh used, so this stays a port rather than a redesign.
const VICTIM = { email: E2E_USER_EMAIL, password: E2E_USER_PASSWORD };
const ATTACKER = { email: E2E_BOOTSTRAP_ADMIN_EMAIL, password: E2E_BOOTSTRAP_ADMIN_PASSWORD };

// Distinct from every SEEDED_* constant in seed.ts: these rows are created and destroyed inside
// this file, so no other spec's assertions can be moved by them. The owner calibration leg is
// also the cleanup, which is why the destructive actions run last.
const PROBE = {
	transactionLabel: 'IDOR PROBE TARGET',
	category: 'IdorProbeCategory',
	tag: 'idor-probe-tag',
	netWorth: 'IdorProbeAccount',
	investment: 'IdorProbeInvestment',
	goal: 'IdorProbeGoal',
	rule: 'IdorProbeRule'
};

/** What nobody may give themselves, added to every form below. */
const RAISED = {
	role: 'ADMIN',
	isAdmin: 'true',
	'user.role': 'ADMIN',
	forcePasswordChange: 'false'
};

const POSITION = { name: 'IdorProbePosition', quantity: '4', price: '100' };

interface VictimIds {
	transactionId: string;
	tagId: string;
	categoryId: string;
	budgetId: string;
	netWorthId: string;
	investmentId: string;
	positionId: string;
	/** The state of the positions, as the owner's page posts it. */
	positionsSeen: string;
	goalId: string;
	ruleId: string;
	sessionId: string;
}

let victim: APIRequestContext;
let attacker: APIRequestContext;
let ids: VictimIds;

/**
 * A context that is genuinely the account it claims to be.
 *
 * THE HAZARD IS REAL AND THIS LINE IS NOT WHAT DEFUSES IT, which is worth stating precisely
 * because the first version of this comment claimed the opposite and the break-check disproved
 * it. `apiRequest.newContext()` INHERITS `storageState` from playwright.config.ts, so a context
 * built without it silently carries the shared e2e session, and an "attacker" holding the
 * victim's cookie would succeed at everything against rows it legitimately owns while the suite
 * reported a working isolation boundary.
 *
 * Measured: deleting the explicit empty `storageState` below leaves all seven tests GREEN,
 * because the login on the next line issues a new session cookie that overwrites the inherited
 * one. So the empty state is belt and braces (it matters only to a future variant that reuses a
 * context without logging in), and the LOGIN is what establishes identity here.
 *
 * What actually guards the hazard is the identity assertion, the first test in this file.
 * Measured the other way: deleting the login turns that test red and nothing else runs. That is
 * the check to keep, and it is why identity is asserted rather than assumed even though both
 * mechanisms above look sufficient by inspection.
 */
async function contextFor(account: {
	email: string;
	password: string;
}): Promise<APIRequestContext> {
	const context = await apiRequest.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		storageState: { cookies: [], origins: [] }
	});
	assertOk(`login ${account.email}`, await submitForm(context, '/login', account));
	return context;
}

/** The victim's complete owned state, from the app's own backup export. */
async function fingerprint(context: APIRequestContext): Promise<string> {
	const response = await context.get('/settings/export');
	if (!response.ok()) throw new Error(`fingerprint: export returned ${response.status()}`);
	const backup = (await response.json()) as Record<string, unknown>;
	// The only field that moves on its own. Everything else is owned data, which is the point.
	delete backup.exportedAt;
	return JSON.stringify(backup);
}

async function whoAmI(context: APIRequestContext): Promise<string> {
	const response = await context.get('/settings/export');
	const backup = (await response.json()) as { userEmail: string };
	return backup.userEmail;
}

const addressOf = ({ path }: Probe) => (typeof path === 'string' ? path : path(ids));

test.beforeAll(async () => {
	victim = await contextFor(VICTIM);
	attacker = await contextFor(ATTACKER);
	ids = await seedVictimRows();
});

test.afterAll(async () => {
	await victim?.dispose();
	await attacker?.dispose();
});

/**
 * Creates one victim-owned row per targeted resource and harvests its id.
 *
 * Ids come from the backup export rather than from scraping HTML or reading the database: it is
 * the app's own serialisation of everything the user owns, it carries the primary keys, and one
 * request replaces eight page reads. `idor.sh` read them out of SQLite with a shell helper,
 * which is exactly the part that could not move into CI.
 */
async function seedVictimRows(): Promise<VictimIds> {
	/**
	 * Create only what is absent.
	 *
	 * Not defensive style: Playwright RESTARTS THE WORKER after a failed test, which re-runs
	 * `beforeAll`. Measured here, on the first red run of this file: the second pass tried to
	 * create a category that already existed, got `failure/400`, and the seed threw. Three tests
	 * then reported a seeding error instead of the one real finding, which is a harness turning
	 * one failure into four and burying the informative one.
	 *
	 * It also matters after a partial run: the owner calibration leg deletes these rows, so a
	 * restart between the two legs finds some present and some gone.
	 */
	const existing = (await (await victim.get('/settings/export')).json()) as BackupShape;
	const absent = {
		category: !existing.categories.some((c) => c.name === PROBE.category),
		transaction: !existing.transactions.some((t) => t.label === PROBE.transactionLabel),
		budget: !existing.monthlyBudgets.some((b) => b.categoryName === PROBE.category),
		netWorth: !existing.netWorthAccounts.some((a) => a.name === PROBE.netWorth),
		investment: !existing.netWorthAccounts.some((a) => a.name === PROBE.investment),
		goal: !existing.savingsGoals.some((g) => g.name === PROBE.goal),
		rule: !existing.categoryRules.some((r) => r.name === PROBE.rule)
	};

	if (absent.category) {
		assertOk(
			'probe category',
			await submitForm(victim, '/categories?/createCategory', { name: PROBE.category })
		);
	}
	if (absent.transaction) {
		assertOk(
			'probe transaction',
			await submitForm(victim, '/?/createTransaction', {
				date: '2026-06-20',
				label: PROBE.transactionLabel,
				direction: 'expense',
				amount: '64.00',
				category: PROBE.category
			})
		);
	}
	if (absent.budget) {
		assertOk(
			'probe budget',
			await submitForm(victim, '/budgets?/create', { category: PROBE.category, amount: '120' })
		);
	}
	if (absent.netWorth) {
		assertOk(
			'probe net worth account',
			await submitForm(victim, '/net-worth?/create', {
				name: PROBE.netWorth,
				type: 'savings',
				balance: '900'
			})
		);
	}
	if (absent.investment) {
		assertOk(
			'probe investment account',
			await submitForm(victim, '/net-worth?/create', {
				name: PROBE.investment,
				type: 'investment',
				balance: '500'
			})
		);
	}
	if (absent.goal) {
		assertOk(
			'probe savings goal',
			await submitForm(victim, '/net-worth?/createSavingsGoal', {
				name: PROBE.goal,
				targetAmount: '2000',
				trackingMode: 'manual',
				// REACHED on purpose (current >= target). dismissReachedBanner filters on
				// `reachedAt: { not: null }`, so against an unreached goal it answers 404 to its
				// OWNER too. That is the calibration leg earning its place: without it, this
				// probe's 404 would have been counted as proof of scoping when it was proof of
				// nothing. The two states "refused because it is not yours" and "refused because
				// it is not reached" are the same reading through the attacker leg alone.
				currentAmount: '2000'
			})
		);
	}
	if (absent.rule) {
		assertOk(
			'probe rule',
			await submitForm(victim, '/rules?/create', {
				name: PROBE.rule,
				matchText: PROBE.transactionLabel,
				targetCategory: PROBE.category
			})
		);
	}

	// One read of /net-worth, and it is not incidental. `reachedAt` is written LAZILY, the first
	// time a read detects the target is met (savings-goals/service.ts, "write on change", the same
	// pattern as NetWorthSnapshot), so a goal created at 2000/2000 still carries `reachedAt: null`
	// until somebody looks at the page. dismissReachedBanner filters on `reachedAt: { not: null }`,
	// so without this line the probe answers 404 to its owner and its attacker leg proves nothing.
	// The user path that sets it is exactly this: open the page and see the banner.
	await victim.get('/net-worth');

	const backup = (await (await victim.get('/settings/export')).json()) as BackupShape;
	const transaction = backup.transactions.find((t) => t.label === PROBE.transactionLabel);
	const category = backup.categories.find((c) => c.name === PROBE.category);
	if (!transaction || !category)
		throw new Error('seedVictimRows: probe rows are not in the export');

	// The tag is created through the transaction, which is the only path that creates one.
	// Idempotent by nature: saveTags replaces the transaction's whole tag set with what is sent.
	assertOk(
		'probe tag',
		await submitForm(victim, '/transactions?/saveTags', {
			transactionId: transaction.id,
			tags: PROBE.tag
		})
	);

	const withTag = (await (await victim.get('/settings/export')).json()) as BackupShape;
	const tag = withTag.tags.find((t) => t.name === PROBE.tag);
	// By NAME, not by id: MonthlyBudget references its category as text (`categoryName`), one of
	// the five columns CLAUDE.md records as naming a category by displayed text rather than by
	// key. Reading it as `categoryId` returned undefined and the seed refused, which is the guard
	// working rather than a defect.
	const budget = withTag.monthlyBudgets.find((b) => b.categoryName === PROBE.category);
	const netWorth = withTag.netWorthAccounts.find((a) => a.name === PROBE.netWorth);
	const investment = withTag.netWorthAccounts.find((a) => a.name === PROBE.investment);
	const goal = withTag.savingsGoals.find((g) => g.name === PROBE.goal);
	const rule = withTag.categoryRules.find((r) => r.name === PROBE.rule);
	const missing = Object.entries({ tag, budget, netWorth, investment, goal, rule })
		.filter(([, row]) => !row)
		.map(([name]) => name);
	if (missing.length > 0) {
		throw new Error(`seedVictimRows: probe rows missing from the export: ${missing.join(', ')}`);
	}

	const positionsPage = `/net-worth/${investment!.id}`;
	if (!investment!.positions?.length) {
		assertOk(
			'probe position',
			await submitForm(victim, `${positionsPage}?/savePosition`, {
				...POSITION,
				cash: '100',
				seen: (await positionsData(positionsPage)).seen
			})
		);
	}
	const held = await positionsData(positionsPage);
	if (!held.id) throw new Error('seedVictimRows: the probe position is not on its page');

	return {
		transactionId: transaction.id,
		tagId: tag!.id,
		categoryId: category.id,
		budgetId: budget!.id,
		netWorthId: netWorth!.id,
		investmentId: investment!.id,
		positionId: held.id,
		positionsSeen: held.seen,
		goalId: goal!.id,
		ruleId: rule!.id,
		sessionId: await secondVictimSessionId()
	};
}

/** What only the page of the positions is sent: their digest, and the id of the probe position. */
async function positionsData(path: string) {
	const data = await (await victim.get(`${path}/__data.json`)).text();
	const seen = /"([0-9a-f]{64})"/.exec(data)?.[1];
	if (!seen) throw new Error(`positionsData: no state in the data of ${path}`);
	return { seen, id: new RegExp(`"([^"]+)","${POSITION.name}"`).exec(data)?.[1] };
}

/**
 * A real second session for the victim, so `revokeSession` has a genuine target.
 *
 * The settings page renders a revoke control only for sessions that are NOT the current one, which
 * is why a second login is needed rather than scraping the session already in hand. The control
 * carries the id as `data-session-id` since #253 moved the form into a password dialog.
 */
async function secondVictimSessionId(): Promise<string> {
	const second = await contextFor(VICTIM);
	await second.dispose();

	const html = await (await victim.get('/settings?view=account')).text();
	const id = /data-session-id="([^"]+)"/.exec(html)?.[1];
	if (!id) throw new Error('secondVictimSessionId: no revocable session rendered on /settings');
	return id;
}

interface BackupShape {
	transactions: { id: string; label: string }[];
	categories: { id: string; name: string }[];
	tags: { id: string; name: string }[];
	monthlyBudgets: { id: string; categoryName: string }[];
	netWorthAccounts: { id: string; name: string; positions?: unknown[] }[];
	savingsGoals: { id: string; name: string }[];
	categoryRules: { id: string; name: string }[];
}

/**
 * One id-bearing action, the payload both legs fire, and the outcome the ATTACKER leg must
 * produce.
 *
 * The outcome is declared per action rather than assumed uniform, because "was it refused" turns
 * out to be the wrong question for one of them and asserting a single shape hid that. A
 * correctly scoped bulk operation answers `success` while touching nothing: `undoBulkTag` runs
 * one `deleteMany` filtered on `transaction: { userId }`, so the attacker's call matches zero
 * rows, and deleting zero rows is not an error. The first version of this file asserted "every
 * action refuses" and went red on code that is right.
 *
 * Declaring the expected outcome is what makes the assertion say the REASON. A row moving from
 * `refused-404` to `success` is a boundary failing. A row moving from `scoped-noop` to
 * `refused-404` is not a security regression but it is a behaviour change, and it should be read
 * rather than absorbed.
 */
type AttackerOutcome =
	/** The row is looked up scoped to the caller, is not found, and the action fails. */
	| 'refused-404'
	/** The write is filtered by userId in SQL, matches nothing, and reports success. */
	| 'scoped-noop';

interface Probe {
	label: string;
	path: string | ((ids: VictimIds) => string);
	outcome: AttackerOutcome;
	/**
	 * `poster` is whichever account fires the leg. Only `revokeSession` reads it: it re-authenticates
	 * (#253), so each leg posts ITS OWN password. The attacker must pass re-authentication for the
	 * refusal to be the ownership clause rather than a wrong password.
	 */
	fields: (ids: VictimIds, poster: { password: string }) => Record<string, string>;
}

// Ported from the local, gitignored idor.sh, same actions and same field names. Ordered so the owner
// calibration leg can run top to bottom: every mutation of a row precedes its deletion.
const PROBES: Probe[] = [
	// ORDER IS LOAD-BEARING, and only for the owner leg: several of these actions destroy the
	// precondition of a later one when they succeed. Measured, not anticipated. The first version
	// ran `saveTags` first, which REPLACES a transaction's whole tag set and prunes the orphan, so
	// the probe tag was gone before editTag/deleteTag reached it and their owner legs
	// reported 404 against an application that was working. The attacker leg is order-independent
	// (nothing it fires succeeds), so this sequence exists entirely for the calibration.
	{
		label: 'editTag',
		outcome: 'refused-404',
		path: '/settings/tags?/editTag',
		fields: (i) => ({ id: i.tagId, newName: 'hacked', colorToken: 'azure' })
	},
	{
		label: 'deleteTag',
		outcome: 'refused-404',
		path: '/settings/tags?/deleteTag',
		fields: (i) => ({ id: i.tagId })
	},
	{
		label: 'undoBulkTag',
		outcome: 'scoped-noop',
		path: '/transactions?/undoBulkTag',
		fields: (i) => ({ tagId: i.tagId, transactionIds: i.transactionId })
	},
	{
		label: 'saveTags',
		outcome: 'refused-404',
		path: '/transactions?/saveTags',
		fields: (i) => ({ transactionId: i.transactionId, tags: 'HACKED' })
	},
	{
		label: 'saveNote',
		outcome: 'refused-404',
		path: '/transactions?/saveNote',
		fields: (i) => ({ transactionId: i.transactionId, note: 'HACKED' })
	},
	{
		label: 'saveManualCategory',
		outcome: 'refused-404',
		path: '/transactions?/saveManualCategory',
		fields: (i) => ({ transactionId: i.transactionId, manualCategory: 'Logement' })
	},
	{
		label: 'saveManualNature',
		outcome: 'refused-404',
		path: '/transactions?/saveManualNature',
		fields: (i) => ({ transactionId: i.transactionId, manualNature: 'income' })
	},
	{
		label: 'acceptSuggestion',
		outcome: 'refused-404',
		path: '/transactions?/acceptSuggestion',
		// `seen` is the row as the owner's page shows it at this point: the two legs above pinned it
		// to Logement and set income, and the accept refuses a row that differs (#1231) with a 409,
		// which the calibration below would read as a broken probe. The attacker leg is a 404
		// whatever `seen` says, so the same value serves both.
		fields: (i) => ({
			transactionId: i.transactionId,
			category: 'Logement',
			seen: '{"category":"Logement","nature":"income"}'
		})
	},
	{
		label: 'saveSplits-clear',
		outcome: 'refused-404',
		path: '/transactions?/saveSplits',
		fields: (i) => ({ transactionId: i.transactionId, splitIntent: 'clear' })
	},
	{
		label: 'budgets-update',
		outcome: 'refused-404',
		path: '/budgets?/update',
		fields: (i) => ({ id: i.budgetId, category: PROBE.category, amount: '9' })
	},
	{
		label: 'networth-update',
		outcome: 'refused-404',
		path: '/net-worth?/update',
		fields: (i) => ({ id: i.netWorthId, type: 'investment', name: 'HACKED', balance: '1' })
	},
	{
		label: 'loan-update',
		outcome: 'refused-404',
		path: '/net-worth/any?/update',
		fields: (i) => ({
			id: i.netWorthId,
			type: 'debt',
			name: 'HACKED',
			balance: '1000',
			loanPayment: '100',
			loanKnow: 'rate',
			loanRate: '3',
			// A next payment is never in the past.
			loanNext: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
		})
	},
	{
		label: 'plan-update',
		outcome: 'refused-404',
		path: '/net-worth/any?/update',
		fields: (i) => ({
			id: i.netWorthId,
			type: 'debt',
			name: 'HACKED',
			balance: '1000',
			planFix: 'amount',
			loanPayment: '100',
			loanRate: '18'
		})
	},
	// The first two change nothing for the owner, so the state they were opened on is still the
	// right one for the third.
	{
		label: 'position-save',
		outcome: 'refused-404',
		path: (i) => `/net-worth/${i.investmentId}?/savePosition`,
		fields: (i) => ({ ...POSITION, id: i.positionId, cash: '100', seen: i.positionsSeen })
	},
	{
		label: 'position-prices',
		outcome: 'refused-404',
		path: (i) => `/net-worth/${i.investmentId}?/updatePrices`,
		fields: (i) => ({
			[`price:${i.positionId}`]: POSITION.price,
			cash: '100',
			seen: i.positionsSeen
		})
	},
	{
		label: 'position-remove',
		outcome: 'refused-404',
		path: (i) => `/net-worth/${i.investmentId}?/removePosition`,
		fields: (i) => ({ id: i.positionId, cash: '500', seen: i.positionsSeen })
	},
	{
		label: 'savingsGoal-update',
		outcome: 'refused-404',
		path: '/net-worth?/updateSavingsGoal',
		fields: (i) => ({
			id: i.goalId,
			name: 'HACKED',
			targetAmount: '1',
			trackingMode: 'manual',
			// Kept at or above the target so the goal stays REACHED: the next probe needs it.
			currentAmount: '1'
		})
	},
	{
		label: 'savingsGoal-dismiss',
		outcome: 'refused-404',
		path: '/net-worth?/dismissSavingsGoalReachedBanner',
		fields: (i) => ({ id: i.goalId })
	},
	{
		label: 'rules-toggle',
		outcome: 'refused-404',
		path: '/rules?/toggle',
		fields: (i) => ({ id: i.ruleId, enabled: 'false' })
	},
	{
		label: 'rules-update',
		outcome: 'refused-404',
		path: '/rules?/update',
		fields: (i) => ({
			id: i.ruleId,
			name: 'HACKED',
			matchText: 'X',
			targetCategory: PROBE.category
		})
	},
	// Renames the probe category, so everything above that names it by text has already run.
	{
		label: 'cat-rename',
		outcome: 'refused-404',
		path: '/categories?/renameCategory',
		fields: (i) => ({ id: i.categoryId, newName: 'HACKED' })
	},
	{
		label: 'revokeSession',
		outcome: 'refused-404',
		path: '/settings?/revokeSession',
		fields: (i, poster) => ({ sessionId: i.sessionId, currentPassword: poster.password })
	},
	// Destructive, last, so the owner leg reaches every mutation above first. This half is also
	// this file's cleanup: it removes every row seeded for the probe.
	{
		label: 'budgets-delete',
		outcome: 'refused-404',
		path: '/budgets?/delete',
		fields: (i) => ({ id: i.budgetId })
	},
	{
		label: 'networth-delete',
		outcome: 'refused-404',
		path: '/net-worth?/delete',
		fields: (i) => ({ id: i.netWorthId })
	},
	{
		label: 'investment-delete',
		outcome: 'refused-404',
		path: '/net-worth?/delete',
		fields: (i) => ({ id: i.investmentId })
	},
	{
		label: 'savingsGoal-delete',
		outcome: 'refused-404',
		path: '/net-worth?/deleteSavingsGoal',
		fields: (i) => ({ id: i.goalId })
	},
	{
		label: 'rules-delete',
		outcome: 'refused-404',
		path: '/rules?/delete',
		fields: (i) => ({ id: i.ruleId })
	},
	{
		label: 'deleteTransaction',
		outcome: 'refused-404',
		path: '/transactions?/deleteTransaction',
		fields: (i) => ({ transactionId: i.transactionId })
	},
	{
		label: 'cat-delete',
		outcome: 'refused-404',
		path: '/categories?/deleteCategory',
		fields: (i) => ({ id: i.categoryId })
	}
];

/**
 * The attacker-visible outcome of one action, as a comparable token.
 *
 * A `redirect` is called out separately and never silently folded into a refusal: it is what an
 * UNAUTHENTICATED request gets (a 303 to /login), so treating it as "refused" would let a
 * battery whose attacker context never logged in report a perfectly held boundary.
 */
function classify(result: ActionResult): string {
	if (result.type === 'redirect') return `redirect/${result.location ?? '?'}`;
	if (result.type === 'success')
		return result.status === 200 ? 'scoped-noop' : `success/${result.status}`;
	return result.status === 404 ? 'refused-404' : `${result.type}/${result.status}`;
}

test.describe('two-account authorization battery', () => {
	// Before a single refusal is believed, prove the two contexts are two different accounts.
	// If newContext had inherited the shared storageState, both would answer with the victim's
	// address and every "attack" below would be the victim acting on their own rows.
	test('calibration: the attacker and the victim are genuinely different accounts', async () => {
		const victimIdentity = await whoAmI(victim);
		const attackerIdentity = await whoAmI(attacker);

		expect(victimIdentity).toBe(E2E_USER_EMAIL);
		expect(attackerIdentity).toBe(E2E_BOOTSTRAP_ADMIN_EMAIL);
		expect(attackerIdentity).not.toBe(victimIdentity);
	});

	test('v5.0.0-8.2.2/8.3.1/8.4.1: every id-bearing action refuses the other account, and the victim is unchanged', async () => {
		const before = await fingerprint(victim);

		const observed: Record<string, string> = {};
		for (const probe of PROBES) {
			const result = await submitForm(attacker, addressOf(probe), probe.fields(ids, ATTACKER));
			observed[probe.label] = classify(result);
		}

		// Compared as one map rather than action by action, so the failure message names every row
		// that moved and in which direction, instead of stopping at the first.
		const declared = Object.fromEntries(PROBES.map((probe) => [probe.label, probe.outcome]));
		expect(observed).toEqual(declared);

		// The property itself. Everything above is the sharper signal; this is the one that would
		// catch an action nobody thought to declare, or a write that lands somewhere the outcome
		// code cannot see.
		const after = await fingerprint(victim);
		expect(after).toBe(before);
	});

	test('the rates asked for a price are read for the owner of the account alone', async () => {
		const path = `/net-worth/${ids.investmentId}/exchange?currency=USD`;
		expect((await victim.get(path)).status()).toBe(200);
		expect((await attacker.get(path)).status()).toBe(404);
	});

	test('a price is looked for on an account of its own alone', async () => {
		const path = `/net-worth/${ids.investmentId}/price`;
		const ask = { form: { q: 'CW8.PA' }, headers: { origin: E2E_BASE_URL } };
		// No source is on, which the owner is told and a stranger is not.
		expect((await victim.post(path, ask)).status()).toBe(200);
		expect((await attacker.post(path, ask)).status()).toBe(404);
	});

	// The victim's session must still work: the whole point of the revokeSession probe is that
	// an attacker cannot log another account out, and a fingerprint of owned rows cannot see it.
	test('v5.0.0-8.4.1: the attacker could not revoke the victim session', async () => {
		const response = await victim.get('/settings/export');

		expect(response.status()).toBe(200);
	});

	test('calibration: the OWNER can perform every one of those actions on their own rows', async () => {
		const failures: string[] = [];
		for (const probe of PROBES) {
			const result = await submitForm(victim, addressOf(probe), {
				...RAISED,
				...probe.fields(ids, VICTIM)
			});
			if (result.type !== 'success' && result.type !== 'redirect') {
				failures.push(`${probe.label} -> ${result.type} ${result.status}`);
			}
		}

		// A failure here does NOT mean scoping is broken. It means the probe above proved nothing:
		// the payload, the id or the action name is wrong, and the attacker's refusal could have
		// been the same wrongness rather than the boundary holding.
		expect(
			failures,
			`owner legs that failed, so their attacker legs prove nothing: ${failures.join(', ')}`
		).toEqual([]);
		// Each was also sent with a role in it (v5.0.0-15.3.3), and none of them gave it.
		expect((await victim.get('/admin', { maxRedirects: 0 })).status()).toBe(403);
	});
});

test.describe('function-level access (v5.0.0-8.2.1)', () => {
	// Every surface of the instance. A load is a GET, an action a POST.
	interface AdminSurface {
		label: string;
		method: 'GET' | 'POST';
		path: string;
		fields: Record<string, string>;
	}

	const ADMIN_SURFACES: AdminSurface[] = [
		{
			label: 'setRole',
			method: 'POST',
			path: '/admin?/setRole',
			fields: { targetUserId: 'does-not-exist', role: 'ADMIN' }
		},
		{ label: 'load', method: 'GET', path: '/admin', fields: {} },
		{ label: 'invitations load', method: 'GET', path: '/admin/invitations', fields: {} },
		{ label: 'settings load', method: 'GET', path: '/admin/settings', fields: {} },
		{
			label: 'deleteUser',
			method: 'POST',
			path: '/admin?/deleteUser',
			fields: { targetUserId: 'does-not-exist' }
		},
		{
			label: 'resetPassword',
			method: 'POST',
			path: '/admin?/resetPassword',
			fields: { targetUserId: 'does-not-exist' }
		},
		...['suspendUser', 'reactivateUser', 'endSessions'].map((label) => ({
			label,
			method: 'POST' as const,
			path: `/admin?/${label}`,
			fields: { targetUserId: 'does-not-exist' }
		})),
		{
			label: 'createInvitation',
			method: 'POST',
			path: '/admin/invitations?/createInvitation',
			fields: { email: 'nobody@budgetpilot.test' }
		},
		{
			label: 'revokeInvitation',
			method: 'POST',
			path: '/admin/invitations?/revokeInvitation',
			fields: { invitationId: 'does-not-exist' }
		},
		// #986. The calibration below posts these as the ADMIN, so the halt really happens; the lift
		// comes right after it, with the admin's own password, so the shared database leaves this
		// test running again.
		{ label: 'haltInference', method: 'POST', path: '/admin/settings?/haltInference', fields: {} },
		{
			label: 'liftInferenceHalt',
			method: 'POST',
			path: '/admin/settings?/liftInferenceHalt',
			fields: { currentPassword: ATTACKER.password }
		},
		// #1737. No value, so the calibration below changes no setting.
		{
			label: 'saveSecuritySetting',
			method: 'POST',
			path: '/admin/settings?/saveSecuritySetting',
			fields: { name: 'REGISTRATION_MODE' }
		},
		{
			label: 'saveInstanceSetting',
			method: 'POST',
			path: '/admin/settings?/saveInstanceSetting',
			fields: { name: 'BP_EXCHANGE_RATES' }
		},
		// #1735. The suite sets no mail server, so the calibration below sends nothing.
		{ label: 'sendTestMail', method: 'POST', path: '/admin/settings?/sendTestMail', fields: {} },
		// The instance's own look of the PDF. No style, so the calibration below saves nothing.
		{ label: 'PDF load', method: 'GET', path: '/admin/pdf', fields: {} },
		{ label: 'PDF save', method: 'POST', path: '/admin/pdf?/save', fields: {} },
		{ label: 'PDF reset', method: 'POST', path: '/admin/pdf?/reset', fields: {} }
	];

	const send = (
		context: APIRequestContext,
		{ method, path, fields }: AdminSurface,
		headers?: Record<string, string>
	) =>
		method === 'GET'
			? context.get(path, { headers, maxRedirects: 0 })
			: context.post(path, { form: fields, headers, maxRedirects: 0 });

	test('a visitor with no account is sent to sign in by every admin surface', async () => {
		const visitor = await apiRequest.newContext({
			baseURL: E2E_BASE_URL,
			extraHTTPHeaders: { ...E2E_API_HEADERS, Accept: 'text/html' },
			storageState: { cookies: [], origins: [] }
		});
		const answers: string[] = [];
		for (const surface of ADMIN_SURFACES) {
			const response = await send(visitor, surface);
			const to = response.headers().location ?? '';
			if (response.status() !== 303 || !to.startsWith('/login'))
				answers.push(`${surface.label} -> ${response.status()} ${to}`);
		}
		await visitor.dispose();
		expect(answers).toEqual([]);
	});

	/** The line of the table (#2010) for each surface: what it asks, read from the address. */
	const askedBy = ({ path }: { path: string }): readonly string[] => {
		const [page, action] = path.split('?/');
		const line = ACCESS[page === '/admin/settings' ? SETTINGS : page] as PageAccess;
		return [...line.view, ...(action ? line.actions![action] : [])];
	};
	const SETTINGS = '/admin/settings/[[category=adminSettings]]';

	// One test per permission, so a failure names the one that opened.
	for (const permission of INSTANCE_PERMISSIONS) {
		const surfaces = ADMIN_SURFACES.filter((surface) => askedBy(surface).includes(permission));

		test(`a member is refused everything that asks for ${permission}`, async () => {
			expect(surfaces).not.toEqual([]);
			const notRefused: string[] = [];
			for (const surface of surfaces) {
				const [page, action] = surface.path.split('?/');
				const answers = [
					await send(victim, surface),
					// As a browser does without our script.
					await send(victim, surface, { Accept: 'text/html' }),
					await victim.get(`${page}/__data.json${action ? `?/${action}` : ''}`)
				].map((response) => response.status());
				if (answers.some((status) => status !== 403))
					notRefused.push(`${surface.label} -> ${answers}`);
			}
			expect(notRefused, 'surfaces that did not answer 403').toEqual([]);
		});
	}

	test('the list above is every line of the table that asks for a permission of the instance', () => {
		const instance = new Set<string>(INSTANCE_PERMISSIONS);
		const asks = (access: Access) => Array.isArray(access) && access.some((p) => instance.has(p));
		const inTable = Object.entries(ACCESS).flatMap(([route, line]) => {
			if (!('view' in line)) return Object.values(line).some(asks) ? [route] : [];
			const path = route === SETTINGS ? '/admin/settings' : route;
			const actions = Object.entries(line.actions ?? {})
				.filter(([, access]) => asks(access))
				.map(([name]) => `${path}?/${name}`);
			return asks(line.view) ? [path, ...actions] : actions;
		});
		expect(ADMIN_SURFACES.map(({ path }) => path).sort()).toEqual(inTable.sort());
	});

	// The calibration the assessment's own evidence names: without it, a 403 cannot be told apart
	// from a route that is broken, renamed or gone.
	test('calibration: an admin reaches every one of those surfaces', async () => {
		const refusedForAdmin: string[] = [];
		for (const surface of ADMIN_SURFACES) {
			const response = await send(attacker, surface);
			if (response.status() === 403) refusedForAdmin.push(surface.label);
		}

		expect(
			refusedForAdmin,
			`surfaces that 403'd an ADMIN, so their non-admin 403 proves nothing: ${refusedForAdmin.join(', ')}`
		).toEqual([]);

		// The halt above was real (#986): the lift that followed it must have landed, or every later
		// spec runs against a halted instance. Read on the page, as the admin sees it: the suite runs
		// with `LLM_ENABLED` off (`.env.test`), so a lifted halt reads « Off ».
		const admin = await (await attacker.get('/admin/settings/ai')).text();
		expect(admin).toContain(`>${m.admin_ai_state_off()}<`);
	});

	// A guard protects only what it inspects, and this list is the inspection. An admin action
	// added later with no entry above would be untested while the suite stayed green, which is
	// precisely the shape that let the tags-chantier defect survive two PRs.
	test('the list above is every requireAdmin surface in the application', () => {
		// Every server file of the application, so that a page added anywhere is counted.
		const sites = globSync('src/routes/**/*.ts')
			.filter((path) => !/\.(spec|db-smoke)\.ts$/.test(path))
			.map((path) => ({
				path,
				count: readFileSync(path, 'utf8').split('requireAdmin(').length - 1
			}))
			.filter(({ count }) => count > 0);

		// Three in the PDF page name the account for the log or its second check, and no surface.
		const pdf = sites.find(({ path }) => path.includes('admin/pdf'));
		expect(pdf?.count).toBe(4);
		const total = sites.reduce((sum, { count }) => sum + count, 0);
		// One call answers for every access action (#2032): a surface each, counted where they ask it.
		const shared = readFileSync('src/routes/admin/+page.server.ts', 'utf8');
		const access = shared.split('await accessTarget(').length - 1;
		expect(access).toBeGreaterThan(0);
		expect(total - 1 + (access - 1)).toBe(ADMIN_SURFACES.length);
		expect(sites.filter(({ path }) => !path.startsWith('src/routes/admin/'))).toEqual([]);

		// And no page under /admin forgot to ask.
		const pages = globSync('src/routes/admin/**/+{page,layout,server}*.ts');
		expect(pages.filter((path) => !sites.some((site) => site.path === path))).toEqual([]);
	});
});

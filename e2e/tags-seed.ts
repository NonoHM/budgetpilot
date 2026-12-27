// Fixture transactions for e2e/tags.spec.ts, created through the app's real HTTP actions
// (`/?/createTransaction`, `/transactions?/saveTags`) — never a direct Prisma insert, same rule
// as e2e/seed.ts and e2e/bills-seed.ts. Two different mechanisms are used on purpose:
//
//  - the ROUND TRIP and AUTO-GC transactions are left UNTAGGED here, because the assignment and
//    removal themselves are exactly what the spec exercises through the real TagPicker UI;
//  - the FILTER and BULK fixtures are pre-tagged here via the `saveTags` action, called directly
//    over HTTP, because the tag they carry is a precondition for those tests rather than the
//    thing under test.
//
// Dates are fixed, not derived from "today" the way bills-seed's are: nothing here depends on the
// recurrence detector's staleness window, so there is no reason to couple this fixture to the
// clock. 2026-01-10..2026-01-17 is chosen to sit outside every other seeded date range in this
// suite (e2e/seed.ts's June 2026 rows, bills-seed's window around the run date) so the bulk
// fixture's date-range filter can assert an EXACT count without another spec's data leaking in.
import { request, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E_API_HEADERS, E2E_BASE_URL, E2E_LOCALE } from './config';
import {
	E2E_BOOTSTRAP_ADMIN_EMAIL,
	E2E_BOOTSTRAP_ADMIN_PASSWORD,
	SEEDED_BUDGET_CATEGORY,
	assertOk,
	createTransaction,
	loginE2eUser,
	submitForm
} from './seed';
import * as m from '../src/lib/paraglide/messages';

export const ROUNDTRIP_LABEL = 'Tag Seed Roundtrip';
export const GC_LABEL = 'Tag Seed Auto GC';
/** The reflow guard's own untagged row, kept separate from ROUNDTRIP_LABEL so the two tests cannot
 *  leave each other a row whose chips have already changed the panel's height. */
export const REFLOW_LABEL = 'Tag Seed Reflow Guard';
/** Carries REFLOW_EXISTING_TAG so that tag exists on the account without being on REFLOW_LABEL.
 *  The guard needs to pick an EXISTING option: that row stays mounted through the selection, so the
 *  panel stays open and Save is clicked with it open, which is the exact situation that used to
 *  swallow the click. Clicking the "Créer" row instead would close the panel and settle the layout
 *  before Save is ever reached, and the test would pass against the defect. */
export const REFLOW_SEED_LABEL = 'Tag Seed Reflow Source';
export const REFLOW_EXISTING_TAG = 'Reflow Existing E2E';

export const FILTER_TAG_NAME = 'Voyage E2E';
export const FILTER_TAGGED_LABELS = [
	'Tag Seed Filter Alpha',
	'Tag Seed Filter Bravo',
	'Tag Seed Filter Charlie'
] as const;
export const FILTER_UNTAGGED_LABELS = ['Tag Seed Filter Delta', 'Tag Seed Filter Echo'] as const;

export const BULK_TAG_NAME = 'Bulk E2E';
export const BULK_FROM = '2026-01-10';
export const BULK_TO = '2026-01-12';
/** Already carries BULK_TAG_NAME before the spec's bulk-apply test runs, so that test can prove a
 *  row tagged some other day survives the undo — the requirement a bulk apply on an untouched set
 *  cannot exercise. */
export const BULK_PRETAGGED_LABEL = 'Tag Seed Bulk Alpha';
export const BULK_UNTAGGED_LABELS = ['Tag Seed Bulk Bravo', 'Tag Seed Bulk Charlie'] as const;

/**
 * One transaction carrying MORE tags than a list row is allowed to draw, so the 2-chip cap and the
 * "+N" overflow control have something to cap. Every other fixture here has one tag, which is why
 * the cap went unverified until it was asked for directly: a row with one tag renders identically
 * whether the cap exists or not.
 */
export const CAP_LABEL = 'Tag Seed Chip Cap';
export const CAP_TAG_NAMES = [
	'Cap Alpha E2E',
	'Cap Bravo E2E',
	'Cap Charlie E2E',
	'Cap Delta E2E',
	'Cap Echo E2E'
] as const;
/** What a row must draw: the first two, then a control naming the other three. */
export const CAP_VISIBLE_CHIPS = 2;

/** Every label this file creates, in creation order — used by the idempotency probe. */
const ALL_LABELS = [
	ROUNDTRIP_LABEL,
	GC_LABEL,
	REFLOW_LABEL,
	REFLOW_SEED_LABEL,
	...FILTER_TAGGED_LABELS,
	...FILTER_UNTAGGED_LABELS,
	BULK_PRETAGGED_LABEL,
	...BULK_UNTAGGED_LABELS,
	CAP_LABEL
];

async function saveTagsViaApi(
	context: APIRequestContext,
	transactionId: string,
	names: string[]
): Promise<void> {
	assertOk(
		'saveTags',
		await submitForm(context, '/transactions?/saveTags', {
			transactionId,
			tags: names.join('\n')
		})
	);
}

/**
 * Resolves a seeded transaction's id by searching for its (unique) label.
 *
 * `?q=` narrows the list to exactly one row, so the id is read straight off that row's own
 * "select this transaction" link rather than off a direct Prisma read — the whole point of
 * exercising the app's real routes for this fixture. `selected=` is `buildSelectedHref`'s param
 * name (routes/transactions/hrefs.ts).
 */
async function resolveTransactionIdByLabel(
	context: APIRequestContext,
	label: string
): Promise<string> {
	const response = await context.get(`/transactions?q=${encodeURIComponent(label)}`);
	const html = await response.text();
	// `&` inside an href attribute is served HTML-entity-encoded (`&amp;`) by SvelteKit's SSR
	// renderer, not literal — matching only `&` found nothing on a rendered page and made this
	// throw on every call.
	const match = html.match(/[?&](?:amp;)?selected=([A-Za-z0-9_-]+)/);
	if (!match) {
		throw new Error(`tags-seed: could not resolve a transaction id for label "${label}"`);
	}
	return match[1];
}

/**
 * Idempotent by probe, not by flag, same reasoning as bills-seed's seedBillStreams: Playwright
 * restarts the worker on a retry, re-running `beforeAll`. Re-creating every row a second time
 * would double the filter/bulk counts this suite asserts exactly.
 */
export async function seedTagFixture(): Promise<void> {
	const context = await request.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		// EMPTY, explicitly: `request.newContext` inherits the suite's shared session from
		// playwright.config.ts, and signing in over a live session revokes it (#249), which would
		// sign every later spec out.
		storageState: { cookies: [], origins: [] }
	});

	try {
		await loginE2eUser(context);

		// NOT `probe.text().includes(BULK_PRETAGGED_LABEL)`: the transactions page always echoes
		// `?q=` back into the search input's own `value` attribute, whether or not any row
		// matches it, so that check was true on the very first (empty-database) run and the seed
		// never created anything. The "no results" copy is only absent when a matching row
		// genuinely exists.
		const probe = await context.get(`/transactions?q=${encodeURIComponent(BULK_PRETAGGED_LABEL)}`);
		if (!(await probe.text()).includes(m.transactions_no_transactions_criteria())) return;

		for (const label of ALL_LABELS) {
			await createTransaction(context, {
				date: dateFor(label),
				label,
				amount: '-9.90',
				category: SEEDED_BUDGET_CATEGORY
			});
		}

		for (const label of FILTER_TAGGED_LABELS) {
			const id = await resolveTransactionIdByLabel(context, label);
			await saveTagsViaApi(context, id, [FILTER_TAG_NAME]);
		}

		const bulkPretaggedId = await resolveTransactionIdByLabel(context, BULK_PRETAGGED_LABEL);
		await saveTagsViaApi(context, bulkPretaggedId, [BULK_TAG_NAME]);

		// Deliberately on REFLOW_SEED_LABEL and not on REFLOW_LABEL: the guard picks this tag from
		// the panel, which only offers it as a selectable option while REFLOW_LABEL does not have it.
		const reflowSeedId = await resolveTransactionIdByLabel(context, REFLOW_SEED_LABEL);
		await saveTagsViaApi(context, reflowSeedId, [REFLOW_EXISTING_TAG]);

		const capId = await resolveTransactionIdByLabel(context, CAP_LABEL);
		await saveTagsViaApi(context, capId, [...CAP_TAG_NAMES]);
	} finally {
		await context.dispose();
	}
}

function dateFor(label: string): string {
	if (label === BULK_PRETAGGED_LABEL) return BULK_FROM;
	if (label === BULK_UNTAGGED_LABELS[0]) return '2026-01-11';
	if (label === BULK_UNTAGGED_LABELS[1]) return BULK_TO;
	// Outside the bulk window, like the filter rows: the bulk test asserts an EXACT count over
	// BULK_FROM..BULK_TO and a fifth row inside it would break that count rather than this one.
	if (label === CAP_LABEL) return '2026-02-02';
	// Round trip, GC and filter rows: any date outside the bulk window and outside e2e/seed.ts's
	// June 2026 rows is fine, since nothing filters this suite's other tests by date.
	return '2026-02-01';
}

const UNTAGGED_USER_LABEL = 'E2E compte sans étiquette';

/**
 * A second, genuinely different account's session (the disposable bootstrap admin from
 * e2e/seed.ts), as a real browser page rather than an APIRequestContext. Used for the one claim
 * only a rendered page can prove: that the tag filter control is entirely ABSENT from the DOM for
 * a user who owns no tags — this account never visits /transactions anywhere else in the suite,
 * so it never accumulates one. It gets one untagged row first: with no transaction at all the page
 * has no filter bar to look in.
 */
export async function withOtherUserPage<T>(
	browser: Browser,
	run: (page: Page) => Promise<T>
): Promise<T> {
	const apiContext = await request.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		// EMPTY, explicitly: see seedTagFixture. Signing in over the inherited shared session would
		// revoke it (#249).
		storageState: { cookies: [], origins: [] }
	});
	try {
		assertOk(
			'other-user login',
			await submitForm(apiContext, '/login', {
				email: E2E_BOOTSTRAP_ADMIN_EMAIL,
				password: E2E_BOOTSTRAP_ADMIN_PASSWORD
			})
		);
		const probe = await apiContext.get(
			`/transactions?q=${encodeURIComponent(UNTAGGED_USER_LABEL)}`
		);
		if (!/[?&](?:amp;)?selected=/.test(await probe.text())) {
			await createTransaction(apiContext, {
				date: '2026-02-01',
				label: UNTAGGED_USER_LABEL,
				amount: '-9.90',
				category: SEEDED_BUDGET_CATEGORY
			});
		}
		const storageState = await apiContext.storageState();

		const browserContext = await browser.newContext({ storageState });
		await browserContext.addCookies([
			{ name: 'PARAGLIDE_LOCALE', value: E2E_LOCALE, url: E2E_BASE_URL }
		]);
		try {
			const page = await browserContext.newPage();
			return await run(page);
		} finally {
			await browserContext.close();
		}
	} finally {
		await apiContext.dispose();
	}
}

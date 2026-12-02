// Captures the screenshots embedded in docs/using/, docs/reference/ and the logging guides, against an instance
// you are already running. Unlike scripts/demo-screenshots.mjs, which owns its whole lifecycle
// to produce the three README images, this one attaches to a server someone else started, so a
// session can explore a page by hand and then capture exactly the state it just verified.
//
// Usage:
//   BASE_URL=http://localhost:4175 \
//   DOC_EMAIL=demo@example.invalid DOC_PASSWORD=DemoBudgetPilot123! \
//   node scripts/doc-screenshots.mjs [group ...]
//
// THE BROWSER LOCALE IS SET, NOT ONLY THE APP LOCALE, and they are two different things. The
// app's language comes from the PARAGLIDE_LOCALE cookie; the presentation of a native control
// comes from the browser. A capture taken with a French browser of an English page renders
// `<input type="date">` as 31/07/2026 while every word around it is English — measured, not
// assumed: the page reported lang="en" with navigator.language = "fr-FR". So `locale` is
// pinned here and `Accept-Language` with it, or the images disagree with the prose beside them.
import { chromium, request } from 'playwright';
import path from 'node:path';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:4175';
const EMAIL = process.env.DOC_EMAIL ?? 'demo@example.invalid';
const PASSWORD = process.env.DOC_PASSWORD ?? 'DemoBudgetPilot123!';
const TOTP_SECRET = process.env.DOC_TOTP_SECRET ?? null;
// The `admin` group's account. The defaults are the bootstrap admin `scripts/demo-screenshots.mjs`
// registers: the demo user is a member, and `/admin` is not its page.
const ADMIN_EMAIL = process.env.DOC_ADMIN_EMAIL ?? 'demo-bootstrap-admin@example.invalid';
const ADMIN_PASSWORD = process.env.DOC_ADMIN_PASSWORD ?? 'DemoBootstrapAdmin123!';
const SHOTS = path.resolve('docs/screenshots');

/**
 * A statement no profile recognises, uploaded through the real form.
 *
 * `Jour`, `Intitule operation` and `Somme` are real spellings a French bank uses and the alias
 * table does not carry, which is what makes the designation screen open at all. If a later change
 * teaches the alias table these names, THESE CAPTURES FAIL rather than quietly photographing a
 * recognised import: the offer button will not appear and the shot times out. That is the correct
 * failure, and it is why the file is uploaded rather than seeded.
 */
async function uploadUnrecognisedStatement(page) {
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles({
		name: 'releve.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			[
				'Jour;Intitule operation;Somme',
				'24/06/2026;CARREFOUR MARKET;-24,90',
				'21/06/2026;VIR RECU SALAIRE;1850,00',
				'03/06/2026;SNCF;-58,00'
			].join('\n'),
			'utf-8'
		)
	});
	await form.getByRole('button', { name: 'Import' }).click();
	await page.waitForTimeout(600);
}

/**
 * The same unrecognised statement, WIDE, for the desktop preview table.
 *
 * Thirteen columns because the preview's whole desktop behaviour is what it does with a file
 * wider than the region: it draws five and a fragment, and says `5 of 13 columns visible`. A
 * three-column file photographs a table with nothing to scroll and documents nothing.
 *
 * The cast is `scripts/synthetic/`'s: holder Paul Mercier, invented merchants, invented amounts.
 * Only the SHAPE is taken from a real statement — opaque column names, the money far from the
 * date — and that identifies nobody. Nothing here comes from anyone's bank.
 */
async function uploadWideUnrecognisedStatement(page) {
	const rows = [
		['01/06/2026', 'MERCERIE LAFAYETTE', '-45.20'],
		['02/06/2026', 'PHARMACIE DU PONT', '-18.90'],
		['03/06/2026', 'SALAIRE', '2450.00'],
		['05/06/2026', 'TRANSPORTS URBAINS', '-62.00'],
		['09/06/2026', 'LIBRAIRIE DU MARCHE', '-23.45']
	];
	const header = Array.from({ length: 13 }, (_, index) => `zone_${index + 1}`).join(',');
	const body = rows.map(([date, label, amount], index) => {
		const cells = new Array(13).fill('');
		cells[0] = date;
		cells[1] = label;
		cells[2] = `REF${100 + index}`;
		cells[3] = 'CARTE 4512';
		cells[4] = 'Carte';
		cells[5] = 'Alimentation';
		cells[6] = 'Courses';
		cells[7] = date;
		// The amount sits at index 8 on purpose: designated, it stays where the file puts it, and
		// the shot shows that the preview does not pull designated columns to the left.
		cells[8] = amount;
		cells[10] = date;
		cells[11] = 'O';
		return cells.join(',');
	});
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles({
		name: 'releve.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from([header, ...body].join('\n'), 'utf-8')
	});
	await form.getByRole('button', { name: 'Import' }).click();
	await page.waitForTimeout(600);
}

/**
 * A statement the GENERIC profile recognises, so it imports straight through and the summary
 * panel renders. The other two uploaders above deliberately use headers no profile knows, because
 * their subject is the designation screen; this one's subject is what an import REPORTS, which
 * only exists on the path where nothing had to be designated.
 *
 * The rows are `scripts/synthetic/make-synthetic.mjs`'s ledger, byte for byte, so the image and
 * the generator cannot drift into disagreeing about what a statement looks like. Holder Paul
 * Mercier, who does not exist; every merchant and every amount invented; nothing here comes from
 * anyone's bank. It is inlined rather than read from `scr/synthetic/` for the same reason the two
 * uploaders above are: a capture must not depend on somebody having run the generator first.
 *
 * Eight movements: six debits totalling 367,35 and two credits totalling 2 524,30, over
 * 2026-06-01 to 2026-06-24. Those are the figures `assertDepictsImportSummary` pins.
 *
 * No `category` column, though the generic profile accepts one. The summary names no category, so
 * carrying one would put French category names into an English instance's database to document a
 * panel that never shows them.
 */
/**
 * A statement the GENERIC profile recognises, so it imports straight through and the summary
 * panel renders. The other two uploaders above deliberately use headers no profile knows, because
 * their subject is the designation screen; this one's subject is what an import REPORTS, which
 * only exists on the path where nothing had to be designated.
 *
 * The rows are `scripts/synthetic/make-synthetic.mjs`'s ledger, byte for byte, so the image and
 * the generator cannot drift into disagreeing about what a statement looks like. Holder Paul
 * Mercier, who does not exist; every merchant and every amount invented; nothing here comes from
 * anyone's bank. It is inlined rather than read from `scr/synthetic/` for the same reason the two
 * uploaders above are: a capture must not depend on somebody having run the generator first.
 *
 * Eight movements: six debits totalling 367,35 and two credits totalling 2 524,30, over
 * 2026-06-01 to 2026-06-24. Those are the figures `assertDepictsImportSummary` pins.
 *
 * No `category` column, though the generic profile accepts one. The summary names no category, so
 * carrying one would put French category names into an English instance's database to document a
 * panel that never shows them.
 */
/**
 * Answers the designation screen's ACCOUNT row, which sits above the four column roles.
 *
 * Not optional dressing on these captures. The row is the first thing on that screen, the primary
 * refuses while it is unanswered, and a shot taken with it in its `todo` state photographs a screen
 * mid-question rather than a screen doing its job, which is the same reason the columns below are
 * designated rather than left empty.
 *
 * **Chooses an existing account when there is one and creates one otherwise**, because the capture
 * has to work on both arrangements: a fresh instance whose demo user has never imported holds no
 * statement account at all, and a run made after the `imports` group has left two behind holds
 * several. Branching on what the panel offers rather than on which group ran first keeps the two
 * from having to be captured in a fixed order.
 *
 * The created name is a plain label a person would type, never anything read out of a file.
 */
/**
 * Answers the date reading question when the file's date column leaves it open, and does nothing
 * when it does not.
 *
 * THE FIXTURE IS AMBIGUOUS, which is a fact about ITS DATA rather than a change in the flow, and
 * that distinction is the whole comment. The wide fixture's dates are 01/06 to 09/06: every
 * component sits at or below 12, so nothing in the column proves an order and the screen is right
 * to ask. The narrow fixture's `24/06/2026` proves day first and is never asked.
 *
 * So the desktop capture did not break because designating a date column started behaving
 * differently. It broke because THIS file has always been one a user must be asked about, and the
 * screen only recently gained the ability to ask: the question is now open when the loop clicks the
 * next row, and Playwright reports « How should these dates be read? ... intercepts pointer
 * events ». A capture of a file that answers its own order needs none of this.
 *
 * Conditional rather than unconditional, because the narrow fixture's `24/06/2026` PROVES day first
 * and never asks: a helper that waited for the question there would time out on a file behaving
 * correctly.
 *
 * It answers rather than dismissing. Dismissing leaves the row reading « Confirm », which is a
 * screen mid-question, and the images this script produces are of screens doing their job.
 */
async function answerDateReadingIfAsked(page) {
	const cards = page.getByRole('option', { name: /^Day then month/ });
	if ((await cards.count()) === 0) return false;
	await cards.first().click();
	await page.waitForTimeout(300);
	return true;
}

async function answerAccountRow(page, name) {
	// `:visible`, and it is the same trap the summary assertion below records: `/import/columns`
	// renders BOTH breakpoint chromes into the DOM, so the row exists twice and an unscoped
	// `.first()` is whichever one the markup happens to put first rather than the one on screen.
	// NAMED, not « the first listbox trigger »: the account row stopped being one when it became a
	// step of its own, and the positional locator then opened the Date row and designated it (#1392).
	const row = page
		.getByRole('button', { name: 'Account', exact: true })
		.locator('visible=true')
		.first();
	await row.click();
	// Waited for rather than slept through: the panel opening is the precondition for everything
	// below, and a timeout here says « the row did not open », where a sleep says « New account is
	// missing », which sends the next reader to the wrong place. That is exactly what happened on
	// the first run of this helper.
	await page.getByRole('listbox').first().waitFor({ state: 'visible', timeout: 5000 });
	const options = page.getByRole('option');
	if ((await options.count()) > 0) {
		await options.first().click();
	} else {
		await page.getByRole('button', { name: 'New account' }).click();
		await page.getByLabel('Account name').fill(name);
		await page.getByRole('button', { name: 'Create and select' }).click();
	}
	await page.waitForTimeout(500);
}

async function uploadSyntheticStatement(page) {
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles({
		name: 'releve-juin-2026.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			[
				'date,label,amount',
				'2026-06-01,Mercerie Lafayette,-45.20',
				'2026-06-02,Pharmacie du Pont,-18.90',
				'2026-06-03,Salaire,2450.00',
				'2026-06-05,Transports Urbains,-62.00',
				'2026-06-09,Librairie du Marche,-23.45',
				'2026-06-12,Remboursement mutuelle,74.30',
				'2026-06-17,Garage Saint Pierre,-210.00',
				'2026-06-24,Boulangerie Mercier,-7.80'
			].join('\n'),
			'utf-8'
		)
	});
	await form.getByRole('button', { name: 'Import' }).click();
	await page.waitForTimeout(800);
}

/**
 * WHAT THE IMAGE IS SUPPOSED TO SHOW, asserted before the file is written.
 *
 * This shot is the reason the `assert` hook exists. `summary-desktop.png` was captured by hand,
 * had no step in this harness, and went stale when #386 took the rows read out of the grid: the
 * manual showed six tiles for two days and nothing could notice (#387). A capture that cannot
 * fail always succeeds at producing something, and « something » is what shipped.
 *
 * Each line below names the state it protects rather than the pixels it expects:
 * five tiles, because the sixth is what #386 removed; the rows read as a SENTENCE above them,
 * because that is where it went; and the two totals, because a summary whose figures are wrong is
 * the class this whole chantier existed to remove.
 */
async function assertDepictsImportSummary(page) {
	// `:visible`, and it is not defensive. `/import` renders BOTH chromes into the DOM — one
	// `hidden lg:block`, one `lg:hidden` — so every figure on this panel exists twice and an
	// unscoped count returns 10 tiles for a five-tile grid. The first run of this assertion found
	// exactly that, which is the calibration: it reported a number nobody expected rather than
	// passing quietly. (The doubled mount itself is #357 and #209; this only has to photograph the
	// half the reader sees.)
	const grid = page.locator('[data-testid="import-summary-figures"]:visible').first();
	const tiles = await grid.locator('> div').count();
	if (tiles !== 5) {
		throw new Error(`[docs] summary-desktop: expected 5 stat tiles, found ${tiles}`);
	}
	for (const expected of [
		'8 rows read from this file.',
		'Imported file: releve-juin-2026.csv',
		'Period: 2026-06-01 - 2026-06-24'
	]) {
		if ((await page.getByText(expected, { exact: false }).locator('visible=true').count()) === 0) {
			throw new Error(`[docs] summary-desktop: "${expected}" is not on the page`);
		}
	}
	// The grid reads left to right: imported, duplicates, invalid, spending, income.
	const figures = await grid.locator('> div p:nth-child(2)').allInnerTexts();
	const normalised = figures.map((f) => f.replace(/\u00a0|\u202f/g, ' ').trim());
	const expected = ['8', '0', '0', '€367.35', '€2,524.30'];
	if (normalised.join(' | ') !== expected.join(' | ')) {
		throw new Error(
			`[docs] summary-desktop: figures are ${normalised.join(' | ')}, expected ${expected.join(' | ')}`
		);
	}
}

const DESKTOP = { width: 1920, height: 1080 };
const MOBILE = { width: 393, height: 852 };

/**
 * One entry per image. `clip` names an element by a predicate over the page rather than by a
 * CSS selector, because the pages this documents are styled with utility classes that carry no
 * stable hook — resolving through the visible heading is what survives a restyle.
 */
const GROUPS = {
	dashboard: [
		{
			file: 'dashboard/overview-desktop.png',
			url: '/',
			fullPage: true
		},
		{
			file: 'dashboard/overview-mobile.png',
			url: '/',
			viewport: MOBILE
		},
		{
			file: 'dashboard/insights-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: /^Insights/ }).click();
				await page.waitForTimeout(250);
			},
			clipAround: 'Insights'
		},
		{
			file: 'dashboard/nature-analysis-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: /^Real analysis/ }).click();
				await page.waitForTimeout(250);
			},
			clipAround: 'Real analysis'
		},
		{
			file: 'dashboard/custom-period-desktop.png',
			// The two full months before this one, where the demo seed has data. A fixed range went
			// out of the seed's window and photographed a whole empty dashboard (#1392).
			url: () => {
				const today = new Date();
				const day = (y, m, d) => {
					const date = new Date(Date.UTC(y, m, d));
					return date.toISOString().slice(0, 10);
				};
				const y = today.getFullYear();
				const m = today.getMonth();
				return `/?period=custom&from=${day(y, m - 2, 1)}&to=${day(y, m, 0)}`;
			},
			// The header strip, title, range line and period control: the heading walk climbs past
			// it to the whole page, since the strip is shorter than any useful minimum.
			element: 'main > div:first-child',
			assert: async (page) => {
				const line = await page.locator('main h1 + p').innerText();
				if (!/^From \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2} · [1-9]\d* transactions?$/.test(line)) {
					throw new Error(`[docs] custom-period-desktop: the range line reads "${line}"`);
				}
			}
		}
	],
	// Expects the three-budget arrangement described in docs/screenshots/budgets/README.md:
	// one category comfortably under, one past 80% of its limit, one over. Anything else
	// captures a page that cannot teach what the three states look like.
	budgets: [
		{ file: 'budgets/overview-desktop.png', url: '/budgets', contentClip: true },
		{ file: 'budgets/overview-mobile.png', url: '/budgets', viewport: MOBILE },
		{
			file: 'budgets/new-budget-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await page.getByRole('button', { name: '+ New budget' }).click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'budgets/edit-budget-desktop.png',
			url: '/budgets',
			before: async (page) => {
				// Two copies of every row action are in the DOM at once, one per breakpoint, so
				// the label alone is ambiguous — `.last()` is the one a 1920-wide viewport shows.
				await page.getByLabel('Edit Transport').last().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'budgets/delete-confirm-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await page.getByLabel('Delete Dining out').last().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"], [role="alertdialog"]'
		}
	],
	reports: [
		{ file: 'reports/overview-desktop.png', url: '/reports', fullPage: true },
		{ file: 'reports/overview-mobile.png', url: '/reports', viewport: MOBILE },
		{ file: 'reports/takeaways-desktop.png', url: '/reports', clipAround: 'Key takeaways' },
		{
			file: 'reports/category-breakdown-desktop.png',
			url: '/reports',
			clipAround: 'Spending by category'
		},
		{
			file: 'reports/detected-flows-desktop.png',
			// The forecast is its own tab of the page since the reports split into views.
			url: '/reports?view=forecast',
			clipAround: 'Detected flows',
			clipMinHeight: 200
		},
		{
			file: 'reports/largest-expenses-desktop.png',
			url: '/reports',
			clipAround: 'Largest expenses',
			clipMinHeight: 200
		}
	],
	// Expects one user-made rule alongside the shipped catalogue — see
	// docs/screenshots/rules/README.md. Without it the list is 156 identical PREDEFINED rows
	// and the image cannot show what a rule of your own looks like.
	rules: [
		{ file: 'rules/overview-desktop.png', url: '/rules', contentClip: true },
		{ file: 'rules/overview-mobile.png', url: '/rules', viewport: MOBILE },
		{
			file: 'rules/preview-desktop.png',
			url: '/rules?preview=1',
			clipAround: 'Current',
			clipMinHeight: 240
		},
		{
			file: 'rules/own-rules-only-desktop.png',
			url: '/rules',
			before: async (page) => {
				await page.getByRole('switch', { name: /predefined/i }).click();
				await page.waitForTimeout(400);
			},
			contentClip: true
		}
	],
	'net-worth': [
		{ file: 'net-worth/overview-desktop.png', url: '/net-worth', contentClip: true },
		{ file: 'net-worth/overview-mobile.png', url: '/net-worth', viewport: MOBILE },
		{
			file: 'net-worth/breakdown-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByLabel('Breakdown view').first().click();
				await page.waitForTimeout(400);
			},
			clipAround: 'Asset breakdown',
			clipMinHeight: 200
		},
		{
			file: 'net-worth/new-account-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: '+ New account' }).first().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'net-worth/new-goal-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: '+ New goal' }).first().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		}
	],
	categories: [
		{ file: 'categories/overview-desktop.png', url: '/categories', contentClip: true },
		{ file: 'categories/overview-mobile.png', url: '/categories', viewport: MOBILE },
		{
			file: 'categories/new-category-desktop.png',
			url: '/categories',
			before: async (page) => {
				await page.getByRole('button', { name: '+ New category' }).first().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'categories/delete-with-transactions-desktop.png',
			url: '/categories',
			before: async (page) => {
				// Groceries, which holds transactions — the dialog says how many and where they go.
				// A category with none says something shorter and teaches less.
				await page
					.getByRole('row', { name: /Groceries/ })
					.first()
					.getByRole('button', { name: 'Delete' })
					.click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"], [role="alertdialog"]'
		}
	],
	'upcoming-bills': [
		{ file: 'upcoming-bills/overview-desktop.png', url: '/upcoming-bills', contentClip: true },
		{ file: 'upcoming-bills/overview-mobile.png', url: '/upcoming-bills', viewport: MOBILE },
		{
			file: 'upcoming-bills/row-actions-desktop.png',
			url: '/upcoming-bills',
			before: async (page) => {
				await page
					.getByLabel(/^Actions for Rent/)
					.first()
					.click();
				await page.waitForTimeout(400);
			},
			element: '[role="menu"]'
		}
	],
	// Expects at least one import in the history — see docs/screenshots/imports/README.md.
	imports: [
		{ file: 'imports/history-desktop.png', url: '/imports', contentClip: true },
		{ file: 'imports/history-mobile.png', url: '/imports', viewport: MOBILE },
		{
			file: 'imports/cancel-import-desktop.png',
			url: '/imports',
			before: async (page) => {
				// NAMED, not positional, since wave 5 gave the control a unique accessible name built
				// from the import's timestamp: « Delete the import from ... ». It used to be a row index
				// plus the bare verb, which is what the product itself had to stop doing, because two
				// imports of one statement share every other attribute.
				await page
					.getByRole('button', { name: /^Delete the import from/ })
					.first()
					.click();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"], [role="alertdialog"]'
		}
	],
	// Its own group for the reason stated on `import-columns` below: a group is the unit somebody
	// re-captures, and this one's arrangement is a THIRD one — a file the generic profile reads, on
	// an account with no history to collide with. `imports` needs a two-import history and
	// `import-columns` needs a file no profile knows; neither can produce this panel.
	//
	// This group is what #387 was missing. The image existed with no capture path at all, which is
	// why it could go stale and why nothing noticed.
	'import-summary': [
		{
			file: 'imports/summary-desktop.png',
			url: '/import',
			before: uploadSyntheticStatement,
			assert: assertDepictsImportSummary,
			clipAround: 'Import summary',
			clipMinHeight: 320
		}
	],
	// Its own group, not part of `imports`, because its ARRANGEMENT is different: these need no
	// seeded history at all, and the `imports` group's cancel shot needs a two-import one. A group
	// is the unit someone re-captures, so two different arrangements are two groups.
	//
	// The file is uploaded live rather than seeded, because the whole point of the screen is a file
	// no profile recognises, and a seeded import is by definition one that was recognised.
	'import-columns': [
		{
			file: 'imports/columns-offer-desktop.png',
			url: '/import',
			before: uploadUnrecognisedStatement,
			clipAround: 'Designate the columns',
			clipMinHeight: 200
		},
		{
			file: 'imports/columns-designation-mobile.png',
			url: '/import',
			viewport: MOBILE,
			before: async (page) => {
				await uploadUnrecognisedStatement(page);
				await page.getByRole('button', { name: 'Designate the columns' }).click();
				await page.waitForURL(/\/import\/columns$/);
				await answerAccountRow(page, 'Current account');
				// Designated, so the capture shows the screen doing its job rather than empty: the
				// account row answered, the four rows carrying real column names and real values, and
				// the count at 3 of 3.
				for (const [row, column] of [
					[/^Date, no column designated/, /^Jour\./],
					[/^Label, no column designated/, /^Intitule operation\./],
					[/^Amount, no column designated/, /^Somme\./]
				]) {
					await page.getByRole('button', { name: row }).click();
					await page.getByRole('option', { name: column }).click();
					await page.waitForTimeout(200);
				}
			}
		},
		{
			// The desktop half, which the prose describes and no image showed. Its own fixture,
			// because the three-column one has nothing to scroll.
			file: 'imports/columns-designation-desktop.png',
			url: '/import',
			before: async (page) => {
				await uploadWideUnrecognisedStatement(page);
				await page.getByRole('button', { name: 'Designate the columns' }).click();
				await page.waitForURL(/\/import\/columns$/);
				await answerAccountRow(page, 'Current account');
				for (const [row, column] of [
					// « 3 possible columns » rather than « no column designated »: this file has several date
					// columns, and the row now says how many it proposes before one is chosen.
					[/^Date, /, /^zone_1\./],
					[/^Label, no column designated/, /^zone_2\./],
					[/^Amount, no column designated/, /^zone_9\./]
				]) {
					await page.getByRole('button', { name: row }).click();
					await page.getByRole('option', { name: column }).click();
					// This fixture's date column is ambiguous, so the Date row's choice leaves the
					// question open and the NEXT row's click would land on it. See the helper.
					await answerDateReadingIfAsked(page);
					await page.waitForTimeout(200);
				}
			}
		},
		{
			// THE READING QUESTION, which only opens on a column no row settles. The WIDE fixture is
			// the one that reaches it: its dates are 01/06 to 09/06, every component at or below 12,
			// so nothing in the column proves an order. The narrow fixture's `24/06/2026` proves day
			// first, so designating its date column closes the panel and this capture would show the
			// designation screen instead, which is what the image above already shows.
			file: 'imports/columns-date-reading-mobile.png',
			url: '/import',
			viewport: MOBILE,
			before: async (page) => {
				await uploadWideUnrecognisedStatement(page);
				await page.getByRole('button', { name: 'Designate the columns' }).click();
				await page.waitForURL(/\/import\/columns$/);
				await answerAccountRow(page, 'Current account');
				await page.getByRole('button', { name: /^Date, / }).click();
				await page.getByRole('option', { name: /^zone_1\./ }).click();
				// No close here, deliberately: designating an ambiguous column DEFERS the close by one
				// question, so the panel is now showing the reading cards.
				await page.waitForTimeout(300);
			}
		},
		{
			file: 'imports/columns-picker-mobile.png',
			url: '/import',
			viewport: MOBILE,
			before: async (page) => {
				await uploadUnrecognisedStatement(page);
				await page.getByRole('button', { name: 'Designate the columns' }).click();
				await page.waitForURL(/\/import\/columns$/);
				await answerAccountRow(page, 'Current account');
				await page.getByRole('button', { name: /^Amount, no column designated/ }).click();
				await page.waitForTimeout(300);
			}
		}
	],
	// Expects the two goals described in docs/screenshots/savings-goals/README.md: one tracked
	// by hand and one linked to an account with a deadline. One of each, because the two modes
	// show different things and a single goal can only show one of them.
	'savings-goals': [
		{
			file: 'savings-goals/cards-desktop.png',
			url: '/net-worth',
			clipAround: 'Savings goals',
			clipMinHeight: 180
		},
		{
			file: 'savings-goals/new-goal-linked-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: '+ New goal' }).first().click();
				await page.waitForTimeout(300);
				await page.getByRole('button', { name: 'Linked to an account' }).click();
				await page.waitForTimeout(200);
				await page.getByRole('button', { name: '+ Add a deadline' }).click();
				await page.waitForTimeout(200);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'savings-goals/detail-linked-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page
					.getByRole('button', { name: /Emergency fund/ })
					.first()
					.click();
				await page.waitForTimeout(600);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'savings-goals/detail-manual-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page
					.getByRole('button', { name: /Japan trip/ })
					.first()
					.click();
				await page.waitForTimeout(600);
			},
			element: '[role="dialog"]'
		}
	],
	// The two EMPTY states are not in this group: neither is reachable from the documented
	// fixture, which has three healthy flows by design. They are captured from a throwaway
	// instance seeded with stale flows — see docs/screenshots/forecast/README.md.
	forecast: [
		{
			file: 'forecast/card-desktop.png',
			url: '/',
			clipAround: 'Cash-flow forecast',
			clipMinHeight: 200
		},
		{
			file: 'forecast/reports-projection-desktop.png',
			url: '/reports?view=forecast',
			clipAround: 'Projected balance (3 months)',
			clipMinHeight: 300
		}
	],
	// Run these against an account that does NOT yet have two-factor enabled: the group walks
	// the enrolment for real, so the codes photographed are ones the app actually issued.
	'two-factor': [
		{
			file: 'two-factor/settings-card-desktop.png',
			url: '/settings',
			clipAround: 'Two-factor authentication',
			clipMinHeight: 120
		},
		{
			file: 'two-factor/setup-desktop.png',
			url: '/settings',
			before: openTotpSetup,
			// The dialog is portalled out of `main`, so the heading walk cannot reach it.
			element: '[role="dialog"]'
		},
		{
			file: 'two-factor/recovery-codes-desktop.png',
			url: '/settings',
			before: async (page) => {
				await openTotpSetup(page);
				await completeTotpSetup(page);
			},
			element: '[role="dialog"]'
		}
	],
	// Split out because it is the only shot in the family that needs an account which ALREADY has
	// two-factor enabled, which is the one state the enrolment walk above destroys.
	'two-factor-verify': [
		{
			// The second sign-in step, which only exists while a challenge is open — so this one
			// runs signed OUT and performs the password step itself.
			file: 'two-factor/verify-desktop.png',
			url: '/login',
			anonymous: true,
			// A narrower viewport than the 1920 default: the sign-in card is centred and fixed
			// width, so a full-width capture is mostly empty page.
			viewport: { width: 960, height: 760 },
			before: async (page, { email, password }) => {
				await page.getByRole('textbox', { name: 'Email' }).fill(email);
				await page.getByLabel('Password', { exact: true }).fill(password);
				await page.getByRole('button', { name: 'Sign in' }).click();
				await page.waitForURL(/verify-totp/);
			},
			contentClip: true
		}
	],
	// The enabled state, which the `two-factor` group cannot also capture: it walks the enrolment,
	// so by the time it finishes the account can never show the disabled card again.
	'two-factor-on': [
		{
			file: 'two-factor/settings-card-on-desktop.png',
			url: '/settings',
			// The section HEADING, not the card: once enabled the card's own title is no longer a
			// leaf node, so the walk that finds it in the disabled state finds nothing here.
			clipAround: 'Authenticator app (TOTP)',
			clipMinHeight: 120
		}
	],
	backup: [
		{
			file: 'backup/section-desktop.png',
			url: '/settings',
			clipAround: 'Export my data',
			clipMinHeight: 120
		},
		{
			file: 'backup/restore-open-desktop.png',
			url: '/settings',
			before: async (page) => {
				// The restore form is behind a disclosure, deliberately — the whole point of the
				// image is the warning it reveals, so the shot has to open it.
				// Two disclosures on the page carry the label "Show options", and picking by index got
				// the other one — so this walks up from the "Restore a backup" title to the nearest
				// ancestor that owns a disclosure, which cannot address the wrong section.
				await page.evaluate(() => {
					const title = [...document.querySelectorAll('*')].find(
						(el) => el.children.length === 0 && el.textContent.trim() === 'Restore a backup'
					);
					let node = title;
					while (node && !node.querySelector?.('button[aria-expanded]')) node = node.parentElement;
					node.querySelector('button[aria-expanded]').click();
				});
				await page.waitForTimeout(400);
			},
			clipAround: 'Export my data',
			clipMinHeight: 120
		}
	],
	account: [
		{
			file: 'account/overview-desktop.png',
			url: '/settings',
			contentClip: true
		},
		{
			file: 'account/language-desktop.png',
			url: '/settings',
			clipAround: 'Language',
			clipMinHeight: 120
		},
		{
			file: 'account/sessions-desktop.png',
			url: '/settings',
			clipAround: 'Sessions',
			clipMinHeight: 200
		},
		{
			// The accounts a statement can be filed into, managed here and created only by importing.
			// Its premise is asserted rather than assumed: see `assertDepictsAccountsSection`.
			file: 'account/accounts-desktop.png',
			url: '/settings',
			assert: assertDepictsAccountsSection,
			clipAround: 'Accounts',
			clipMinHeight: 220
		}
	],
	admin: [
		{
			file: 'admin/users-desktop.png',
			url: '/admin',
			contentClip: true
		},
		{
			file: 'admin/invitations-desktop.png',
			url: '/admin',
			clipAround: 'Invitations',
			clipMinHeight: 300
		}
	],
	// The two images of docs/logging-tutorial.md and docs/logging-collectors.md. The premise lives in
	// docs/screenshots/logging/README.md: the Net worth page must fail (its table renamed), and the
	// Grafana capture needs the Alloy and Loki recipe running with that failure already ingested.
	// The reference the first shot reads off the error page is the one the second shot searches for,
	// so the two images are about the same failure.
	logging: [
		{
			file: 'logging/error-reference-desktop.png',
			url: '/net-worth',
			assert: async (page) => {
				const line = page.getByText(/^Error reference: [0-9a-f-]{36}$/);
				await line.waitFor({ timeout: 5000 });
				const text = (await line.textContent()) ?? '';
				loggingReference = text.slice('Error reference: '.length);
			}
		},
		{
			file: 'logging/grafana-explore-desktop.png',
			// Another application, so no BudgetPilot sign-in, cookie or language check.
			baseUrl: process.env.GRAFANA_URL ?? 'http://localhost:3001',
			url: () => {
				if (!loggingReference) {
					throw new Error('[docs] the Grafana shot needs the error-reference shot before it');
				}
				const panes = {
					a: {
						datasource: 'loki',
						queries: [
							{
								refId: 'A',
								expr: `{service_name="budgetpilot"} | error_id="${loggingReference}"`,
								queryType: 'range'
							}
						],
						range: { from: 'now-3h', to: 'now' }
					}
				};
				return `/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(panes))}`;
			},
			before: async (page) => {
				await page.getByText('budgetpilot.request.failed').first().waitFor({ timeout: 45000 });
				// The log volume chart settles after the lines do; without this it can still say
				// "Data outside time range" over a result that is in range.
				await page.waitForTimeout(5000);
			},
			assert: async (page) => {
				// The line shown is the failed request the reference names, not any other.
				await page.getByText(loggingReference).first().waitFor({ timeout: 5000 });
			}
		}
	]
};

/** The reference read off the error page by the first `logging` shot, for the second. */
let loggingReference = null;

/**
 * Groups left out of a run that names none. `logging` needs a failure planted in the database and a
 * Grafana instance (docs/screenshots/logging/README.md), which no demo instance has, so it is only
 * ever asked for by name.
 */
const OPT_IN_GROUPS = new Set(['logging']);

/**
 * Groups a run that names none takes LAST, in this order. `two-factor` turns two-factor on for the
 * demo account and no later group can sign in without the secret it enrolled, so everything else
 * runs first (#1392). `two-factor-verify` and `two-factor-on` need it on, so they follow it.
 */
const LAST_GROUPS = ['two-factor', 'two-factor-verify', 'two-factor-on'];

/** Groups captured as the instance's administrator rather than as the demo user. */
const ADMIN_GROUPS = new Set(['admin']);

/**
 * What a group needs on the instance beyond the demo seed, created through the real screens before
 * its first shot (#1392). Each one LOOKS FIRST and creates only what is missing, so a group named
 * again does not stack a third import or a second goal. A whole second run still needs a fresh
 * instance: two-factor is on by then, and `import-summary` refuses a file already imported.
 * The arrangements are the ones each group's README describes; they used to be done by hand.
 */
const ARRANGE = {
	// docs/screenshots/imports/README.md: the same January file imported twice, so the history
	// shows one run that created transactions and one that found only duplicates.
	imports: async (page) => {
		await page.goto(`${BASE_URL}/imports`);
		await page.waitForLoadState('networkidle');
		// Rows of THIS file, not every run: `import-summary` commits a June statement into the same
		// history, and counting it would leave the duplicate run uncreated.
		const runs = () => page.getByRole('row').filter({ hasText: 'january.csv' }).count();
		const missing = 2 - (await runs());
		for (let i = 0; i < missing; i++) {
			await page.goto(`${BASE_URL}/import`);
			await page.waitForLoadState('networkidle');
			const form = page.locator('form[method="POST"]:visible').first();
			await form.locator('input[name="csvFile"]').setInputFiles({
				name: 'january.csv',
				mimeType: 'text/csv',
				buffer: Buffer.from(
					[
						'date,label,amount,category',
						'2026-01-06,LIDL,-48.30,Groceries',
						'2026-01-09,TRAINLINE,-27.40,Transport',
						'2026-01-14,PAUL,-6.80,Groceries',
						'2026-01-21,ODEON CINEMA,-12.50,Leisure',
						'2026-01-28,SALARY,2850.00,Income'
					].join('\n'),
					'utf-8'
				)
			});
			await form.getByRole('button', { name: 'Import' }).click();
			await page.getByTestId('import-summary-figures').locator('visible=true').first().waitFor();
		}
		await page.goto(`${BASE_URL}/imports`);
		await page.waitForLoadState('networkidle');
		if ((await runs()) < 2) throw new Error('[docs] imports: the history does not hold two runs');
	},
	// docs/screenshots/savings-goals/README.md: `Emergency fund`, linked to the Savings account with
	// a deadline, beside the seed's manual `Japan trip`.
	'savings-goals': async (page) => {
		await page.goto(`${BASE_URL}/net-worth`);
		await page.waitForLoadState('networkidle');
		const goal = page.getByRole('button', { name: /Emergency fund/ });
		if ((await goal.count()) > 0) return;
		await page.getByRole('button', { name: '+ New goal' }).first().click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Goal name' }).fill('Emergency fund');
		await dialog.getByRole('textbox', { name: 'Target amount' }).fill('6000');
		await dialog.getByRole('button', { name: 'Linked to an account' }).click();
		// The chevron opens the list; a click in the field only focuses it.
		await dialog.getByRole('button', { name: 'Open list' }).click();
		await page.getByRole('option', { name: /^Savings account/ }).click();
		await dialog.getByRole('button', { name: '+ Add a deadline' }).click();
		await dialog.getByRole('textbox', { name: 'Deadline' }).fill('2027-06-30');
		await dialog.getByRole('button', { name: 'Create goal' }).click();
		await dialog.waitFor({ state: 'hidden' });
		await goal.first().waitFor();
	},
	// docs/screenshots/admin/README.md: one account created from an invitation and one invitation
	// left pending, so neither list is photographed empty. Run as the administrator.
	admin: async (page) => {
		await page.goto(`${BASE_URL}/admin`);
		await page.waitForLoadState('networkidle');
		const invite = async (email) => {
			const res = await page.request.post(`${BASE_URL}/admin?/createInvitation`, {
				form: { email },
				headers: { Origin: BASE_URL },
				maxRedirects: 0
			});
			const body = await res.json();
			const token = /\/register\?invite=([A-Za-z0-9_-]+)/.exec(String(body.data ?? ''))?.[1];
			if (body.type !== 'success' || !token) {
				throw new Error(`[docs] admin: invitation refused: ${JSON.stringify(body).slice(0, 200)}`);
			}
			return token;
		};
		const accepted = 'alex.martin@example.invalid';
		if ((await page.getByText(accepted, { exact: true }).count()) === 0) {
			const token = await invite(accepted);
			const visitor = await request.newContext({
				baseURL: BASE_URL,
				extraHTTPHeaders: { Origin: BASE_URL }
			});
			try {
				const res = await visitor.post(`/register?invite=${token}`, {
					form: { email: accepted, password: 'DemoInvited123!' },
					maxRedirects: 0
				});
				const body = await res.json();
				if (body.type !== 'redirect' && body.type !== 'success') {
					throw new Error(
						`[docs] admin: invited sign-up refused: ${JSON.stringify(body).slice(0, 200)}`
					);
				}
			} finally {
				await visitor.dispose();
			}
		}
		const pending = 'sam.durand@example.invalid';
		await page.reload();
		await page.waitForLoadState('networkidle');
		if ((await page.getByText(pending, { exact: true }).count()) === 0) await invite(pending);
	}
};

/**
 * The Accounts section's premise, checked before the file is written.
 *
 * The section renders its heading whether or not the user holds an account, and the EMPTY state is
 * a different picture with a different sentence. A capture taken on an instance whose demo user has
 * never imported would photograph that empty state under a caption describing rows, and nothing
 * downstream could tell the two apart. So the assert names the state the image is documenting: at
 * least one Rename control whose accessible name is an ACCOUNT's.
 *
 * Scoped through `accounts_rename_aria`'s own shape rather than through a bare `/^Rename /`. The
 * tags list on this same page carries a rename control too, and its accessible name is the bare
 * verb today only because `tags_rename_aria` is declared and not yet wired: the day somebody wires
 * it, an unscoped matcher starts passing on a page with no accounts at all, which is the exact
 * state this assert exists to refuse.
 */
async function assertDepictsAccountsSection(page) {
	// `#comptes` and not a `section` element: the card is a `<div id="comptes">` (the settings page
	// draws every card the same way), so a role or element locator would find nothing here and the
	// capture would fail for the wrong reason.
	const card = page.locator('#comptes');
	const renames = await card.getByRole('button', { name: /^Rename ./ }).count();
	if (renames < 1) {
		throw new Error(
			`[docs] accounts-desktop: expected at least one account row with a Rename control, found ${renames}`
		);
	}
}

const TOTP_PERIOD_MS = 30_000;
/** The last TOTP time step this run typed a code for, on any secret. */
let lastSpentTotpStep = -Infinity;

/**
 * A code for a step LATER than any this run has spent (#818). The server accepts a code once per
 * account, and refuses every step at or below the last one it accepted, so the current step's code
 * is refused when this run, or one less than thirty seconds earlier, already typed it. The server's
 * window reaches one step ahead, so a target further out than that is waited for, until the moment
 * its step comes inside the window, rather than sent to be refused.
 */
async function nextTotpCode(secret) {
	const { TOTP, Secret } = await import('otpauth');
	const target = Math.max(Math.floor(Date.now() / TOTP_PERIOD_MS), lastSpentTotpStep + 1);
	const insideWindowAt = (target - 1) * TOTP_PERIOD_MS;
	const wait = insideWindowAt - Date.now();
	if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
	lastSpentTotpStep = target;
	return new TOTP({ issuer: 'BudgetPilot', secret: Secret.fromBase32(secret) }).generate({
		timestamp: target * TOTP_PERIOD_MS
	});
}

/** Opens the enrolment dialog from the two-factor switch. */
async function openTotpSetup(page) {
	await page.getByRole('switch', { name: 'Enable two-factor authentication' }).click();
	await page.waitForTimeout(400);
}

/**
 * Finishes the enrolment the way a user does, by reading the key the dialog offers for manual
 * entry and generating a code from it. `otpauth` is the library the app itself verifies with, so
 * this is not a re-implementation of the algorithm — it is the same one, driven from outside.
 */
async function completeTotpSetup(page) {
	const secret = await page.locator('input[name="secretBase32"]').inputValue();
	const code = await nextTotpCode(secret);
	await page.getByLabel('Current password').fill(PASSWORD);
	await page.locator('input[name="code"]').fill(code);
	// Until the enrolment's own response has landed, not for a fixed time: it carries the new session
	// cookie (#249), which the next shot is captured with, and it costs a dozen bcrypt rounds.
	await Promise.all([
		page.waitForResponse((response) => response.url().includes('confirmTotpSetup')),
		page.getByRole('button', { name: 'Enable', exact: true }).click()
	]);
	await page.waitForTimeout(600);
}

async function main() {
	const named = process.argv.slice(2);
	for (const group of named) {
		if (!GROUPS[group]) throw new Error(`[docs] unknown group "${group}"`);
	}
	const selected = named.length
		? named
		: [
				...Object.keys(GROUPS).filter((g) => !OPT_IN_GROUPS.has(g) && !LAST_GROUPS.includes(g)),
				...LAST_GROUPS
			];

	// One session per account, opened when a group first needs it: a run that names no admin group
	// never signs in as the administrator.
	const sessions = new Map();
	const sessionFor = async (group) => {
		const admin = ADMIN_GROUPS.has(group);
		const key = admin ? 'admin' : 'member';
		if (!sessions.has(key)) {
			sessions.set(
				key,
				admin ? await signIn(ADMIN_EMAIL, ADMIN_PASSWORD) : await signIn(EMAIL, PASSWORD, true)
			);
		}
		return {
			key,
			credentials: admin
				? { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
				: { email: EMAIL, password: PASSWORD }
		};
	};

	const browser = await chromium.launch();
	try {
		for (const group of selected) {
			const { key, credentials } = await sessionFor(group);
			if (ARRANGE[group]) {
				sessions.set(key, await arrange(browser, sessions.get(key), ARRANGE[group]));
			}
			for (const shot of GROUPS[group]) {
				// Carried forward from each signed-in shot: a shot that confirms a password (the
				// two-factor enrolment) commits with a new session token (#249), and the state captured
				// before it would sign every later shot out.
				sessions.set(key, await capture(browser, sessions.get(key), shot, credentials));
			}
		}
	} finally {
		await browser.close();
	}
}

/**
 * Signs in over HTTP and returns the session as a storage state. `adoptNames` is the demo user's:
 * the administrator's categories are photographed by no shot.
 */
async function signIn(email, password, adoptNames = false) {
	const ctx = await request.newContext({
		baseURL: BASE_URL,
		extraHTTPHeaders: { Origin: BASE_URL }
	});
	try {
		const res = await ctx.post('/login', {
			form: { email, password },
			maxRedirects: 0
		});
		const body = await res.json();
		if (body.type !== 'redirect' && body.type !== 'success') {
			throw new Error(`[docs] login failed: ${JSON.stringify(body).slice(0, 200)}`);
		}
		// An account with two-factor enabled stops at the second step, and the session cookie is only
		// issued once that step passes, so without this the capture would run signed OUT and
		// photograph /login. DOC_TOTP_SECRET is what lets a group document the ENABLED state.
		if (String(body.location ?? '').includes('verify-totp')) {
			const secret = TOTP_SECRET;
			if (!secret) {
				throw new Error('[docs] this account has two-factor enabled: set DOC_TOTP_SECRET');
			}
			const secondStep = async () =>
				(
					await ctx.post('/login/verify-totp', {
						form: { code: await nextTotpCode(secret) },
						maxRedirects: 0
					})
				).json();
			let secondBody = await secondStep();
			// Once more, on the next step: a run that ended less than thirty seconds ago may have spent
			// this one on the same account (#818), which nothing in this process can know beforehand.
			if (secondBody.type !== 'redirect') secondBody = await secondStep();
			if (secondBody.type !== 'redirect') {
				throw new Error(`[docs] second factor failed: ${JSON.stringify(secondBody).slice(0, 200)}`);
			}
		}
		if (adoptNames) await adoptEnglishCategoryNames(ctx);
		return await ctx.storageState();
	} finally {
		await ctx.dispose();
	}
}

/**
 * Renames the fourteen seeded categories into English, through the same form action the prompt
 * on /categories drives (#162). A category's stored name is now its only name, so without this
 * every screen naming a category reads "Alimentation" and "Loisirs" on an otherwise English
 * page. This used to be a manual step performed through the Categories page and recorded only
 * in prose, which is exactly the shape that gets forgotten by whoever reshoots next.
 *
 * `Accept-Language` ONLY, never a `Cookie` header: setting one would replace this context's
 * cookie jar, session cookie included, and the request would arrive signed out.
 *
 * A 400 here means the plan was empty, which is the honest failure: it says the defaults were
 * never seeded, or were already renamed, or the locale did not resolve to English. Any of those
 * makes the capture's premise false, so it stops rather than writing French images that look
 * deliberate. It is IDEMPOTENT against a repeat run, which is the one case worth tolerating:
 * re-running the capture on an instance already renamed is normal.
 */
async function adoptEnglishCategoryNames(ctx) {
	const adopt = await ctx.post('/categories?/adoptDefaultNames', {
		form: {},
		maxRedirects: 0,
		headers: { 'Accept-Language': 'en' }
	});
	const adoptBody = await adopt.json();
	if (adoptBody.type !== 'success' && adoptBody.type !== 'redirect') {
		const alreadyDone = JSON.stringify(adoptBody).includes('Nothing to rename');
		if (!alreadyDone) {
			throw new Error(
				`[docs] adopting English category names failed: ${JSON.stringify(adoptBody).slice(0, 200)}`
			);
		}
		console.log('[docs] categories already carry their English names, nothing to rename');
	}
}

/** Runs a group's arrangement in its own signed-in page, and returns the session it left. */
async function arrange(browser, storageState, step) {
	const context = await browser.newContext({
		storageState,
		viewport: DESKTOP,
		locale: 'en-GB',
		extraHTTPHeaders: { 'Accept-Language': 'en' }
	});
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: BASE_URL }]);
	try {
		await step(await context.newPage());
		return await context.storageState();
	} finally {
		await context.close();
	}
}

async function capture(browser, storageState, shot, credentials) {
	// A shot of another application (Grafana) names its own base URL, and gets none of BudgetPilot's
	// session, cookie or language check.
	const foreign = shot.baseUrl !== undefined;
	const base = shot.baseUrl ?? BASE_URL;
	const context = await browser.newContext({
		// A signed-in state is the default, but the second sign-in step only exists for a visitor
		// who has not finished signing in — so a shot can ask for a clean context instead.
		storageState: shot.anonymous || foreign ? undefined : storageState,
		viewport: shot.viewport ?? DESKTOP,
		deviceScaleFactor: 1,
		locale: 'en-GB',
		extraHTTPHeaders: { 'Accept-Language': 'en' }
	});
	if (!foreign) {
		await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: BASE_URL }]);
	}
	const page = await context.newPage();
	try {
		const url = typeof shot.url === 'function' ? shot.url() : shot.url;
		await page.goto(`${base}${url}`);
		await page.waitForLoadState('networkidle');

		if (!foreign) {
			const lang = await page.locator('html').getAttribute('lang');
			if (lang !== 'en') throw new Error(`[docs] ${shot.file} rendered with lang="${lang}"`);
		}

		if (shot.before) await shot.before(page, credentials);

		// A signed-in shot that landed on the sign-in page photographs /login under its own name, and
		// most shots carry no `assert` that would notice. Refused here, for every shot at once.
		if (!shot.anonymous && !foreign && new URL(page.url()).pathname.startsWith('/login')) {
			throw new Error(`[docs] ${shot.file} landed on ${new URL(page.url()).pathname}: signed out`);
		}

		// Runs after `before` and BEFORE the file is written, so a capture whose premise is false
		// fails instead of overwriting a good image with a wrong one. Optional: most shots document a
		// page whose content is the seed's business, and only pin what they are actually about.
		if (shot.assert) await shot.assert(page);

		const file = path.join(SHOTS, shot.file);
		if (shot.element) {
			await page.locator(shot.element).first().screenshot({ path: file });
			console.log(`[docs] ${shot.file}  element`);
		} else if (shot.contentClip) {
			// `main` carries a min-height that fills the viewport, so clipping to it would keep
			// every empty pixel below the last card. Measure where the content actually stops.
			const height = await page.evaluate(() => {
				const root = document.querySelector('main') ?? document.body;
				let lowest = 0;
				for (const el of root.querySelectorAll('*')) {
					const box = el.getBoundingClientRect();
					if (box.width > 0 && box.height > 0) lowest = Math.max(lowest, box.bottom);
				}
				return Math.ceil(lowest + window.scrollY + 24);
			});
			// The shot's own viewport, not the desktop default: a narrower capture would otherwise
			// ask Playwright to clip a region wider than the page it rendered.
			const view = shot.viewport ?? DESKTOP;
			const clip = { x: 0, y: 0, width: view.width, height: Math.min(view.height, height) };
			await page.screenshot({ path: file, clip });
			console.log(`[docs] ${shot.file}  ${clip.width}x${clip.height}`);
		} else if (shot.clipAround) {
			const box = await resolveCard(page, shot.clipAround, shot.clipMinHeight ?? 60);
			// `fullPage` with `clip`, because the box is in PAGE coordinates and a card below the
			// fold is outside a viewport screenshot — Playwright then refuses with "clipped area
			// is either empty or outside the resulting image" rather than scrolling to it.
			await page.screenshot({ path: file, clip: box, fullPage: true });
			console.log(`[docs] ${shot.file}  ${Math.round(box.width)}x${Math.round(box.height)}`);
		} else {
			await page.screenshot({ path: file, fullPage: shot.fullPage === true });
			console.log(`[docs] ${shot.file}  ${shot.fullPage ? 'full page' : 'viewport'}`);
		}
		// The session as this shot left it, for the next one (see main).
		return shot.anonymous || foreign ? storageState : await context.storageState();
	} finally {
		await context.close();
	}
}

/** Smallest ancestor of the named heading that carries more than the heading itself. */
async function resolveCard(page, heading, minHeight) {
	const box = await page.evaluate(
		({ text, minHeight }) => {
			const start = [...document.querySelectorAll('main *')].find(
				(el) => el.children.length === 0 && el.textContent.trim() === text
			);
			if (!start) return null;
			// Walking up until the box is "big enough" is a heuristic, and it stops one level too
			// early wherever a heading sits in its own tall-ish wrapper — a « Detected flows »
			// title plus its explanatory line already clears 60px, so the table underneath was
			// cropped out of its own screenshot. `clipMinHeight` is how a caller says how much of
			// the card it actually means.
			let node = start;
			while (node && node.getBoundingClientRect().height < minHeight) node = node.parentElement;
			const r = node.getBoundingClientRect();
			return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height };
		},
		{ text: heading, minHeight }
	);
	if (!box) throw new Error(`[docs] no element found with text "${heading}"`);
	return box;
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});

// Captures the screenshots embedded in docs/using/, docs/reference/ and the logging guides, against an instance
// you are already running. Unlike scripts/demo-screenshots.mjs, which owns its whole lifecycle
// to produce the three README images, this one attaches to a server someone else started, so a
// session can explore a page by hand and then capture exactly the state it just verified.
//
// Usage:
//   BASE_URL=http://localhost:4175 \
//   DOC_EMAIL=paul.mercier@example.com DOC_PASSWORD=MeadowCopperViolin123! \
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
const EMAIL = process.env.DOC_EMAIL ?? 'paul.mercier@example.com';
const PASSWORD = process.env.DOC_PASSWORD ?? 'MeadowCopperViolin123!';
const TOTP_SECRET = process.env.DOC_TOTP_SECRET ?? null;
// The `admin` group's account. The defaults are the bootstrap admin `scripts/demo-screenshots.mjs`
// registers: the demo user is a member, and `/admin` is not its page.
const ADMIN_EMAIL = process.env.DOC_ADMIN_EMAIL ?? 'demo-bootstrap-admin@example.invalid';
const ADMIN_PASSWORD = process.env.DOC_ADMIN_PASSWORD ?? 'FirstAccountLantern123!';
const SHOTS = path.resolve('docs/screenshots');
// What a browser says about itself at sign-in, which is what the sessions list names (#1640).
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const IPHONE_SAFARI =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** A card statement that writes every amount without a sign, which only the member can settle. */
async function uploadUnsignedStatement(page) {
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles({
		name: 'card-statement.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			[
				'date,label,amount',
				'2026-09-24,CORNER BAKERY,6.40',
				'2026-09-25,CITY PARKING,12.00',
				'2026-09-28,GARDEN CENTRE,38.90'
			].join('\n'),
			'utf-8'
		)
	});
	await form.getByRole('button', { name: 'Import' }).click();
	await page.getByText('Money out or money in?').locator('visible=true').first().waitFor();
	await page.waitForTimeout(500);
}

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

/**
 * Opens a row's named « Actions for <name> » menu and picks an item (#1295). The menu replaced the
 * per-breakpoint pencil and bin pairs, so the name is unique on the page.
 */
async function openRowAction(page, name, item) {
	await page
		.getByRole('button', { name: `Actions for ${name}`, exact: true })
		.locator('visible=true')
		.first()
		.click();
	await page.getByRole('menuitem', { name: item, exact: true }).click();
	await page.waitForTimeout(300);
}

/** Fills the New account window with a home loan, its end date giving the rate (#191). */
async function fillHomeLoan(page) {
	await page.getByRole('button', { name: 'New account' }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Account name' }).fill('Home loan');
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: 'Debt' }).click();
	await dialog.locator('input[name=balance]').fill('148000');
	await dialog.getByRole('button', { name: /^Repayment/ }).click();
	await dialog.locator('input[name=loanPayment]').fill('920');
	await dialog.getByLabel('Last payment').fill('05/12/2044');
	await dialog.getByText('Calculated rate', { exact: true }).waitFor();
	await page.waitForTimeout(600);
}

/** Fills the New account window with a card and what is paid on it each month (#191). */
async function fillCard(page) {
	await page.getByRole('button', { name: 'New account' }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Account name' }).fill('Visa card');
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: 'Debt' }).click();
	await dialog.locator('input[name=balance]').fill('2400');
	await dialog.getByRole('button', { name: /^Repayment/ }).click();
	await dialog.locator('input[name=loanPayment]').fill('140');
	await dialog.locator('input[name=loanRate]').fill('17.9');
	await dialog.getByText('Paid off in', { exact: true }).waitFor();
	await page.waitForTimeout(600);
}

/** Opens an investment account of its own on its two positions (#1460). */
async function openPositions(page) {
	await page.getByRole('button', { name: 'New account' }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Account name' }).fill('Share savings');
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: 'Investment' }).click();
	await dialog.locator('input[name=balance]').fill('9200');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await dialog.waitFor({ state: 'hidden' });
	const menu = page.getByRole('button', { name: 'Actions for Share savings' });
	await menu
		.locator('xpath=ancestor::div[.//a][1]')
		.getByRole('link', { name: 'Track positions' })
		.click();
	for (const [name, quantity, price, paid] of [
		['World fund', '210', '31.84', '5712'],
		['Europe fund', '38', '62.15', '2204']
	]) {
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await dialog.locator('input[name=name]').fill(name);
		await dialog.locator('input[name=quantity]').fill(quantity);
		await dialog.locator('input[name=price]').fill(price);
		await dialog.getByRole('button', { name: 'Cash and price paid' }).click();
		await dialog.locator('input[name=paid]').fill(paid);
		await dialog.getByRole('button', { name: 'Save' }).click();
		await dialog.waitFor({ state: 'hidden' });
	}
	await page.waitForTimeout(600);
}

/** Sets the rules page's « Show predefined rules » switch to `on`, whatever it starts at. */
async function showPredefinedRules(page, on) {
	const toggle = page.getByRole('switch', { name: 'Show predefined rules' });
	if ((await toggle.getAttribute('aria-checked')) !== String(on)) {
		await toggle.click();
		await page.waitForTimeout(400);
	}
}

/**
 * Types `date` into the rate form's From field, in the order the field itself displays. The field is
 * text, not a native date input, and its order follows the locale, so the order is read off the
 * value it was given (today) rather than assumed.
 */
async function typeRateDate(page, date) {
	const field = page.locator('#rate-date');
	const shown = await field.inputValue();
	const pad = (n) => String(n).padStart(2, '0');
	const today = new Date();
	const dayFirst = shown.startsWith(`${pad(today.getDate())}/`);
	const [d, m, y] = [pad(date.getUTCDate()), pad(date.getUTCMonth() + 1), date.getUTCFullYear()];
	await field.fill(dayFirst ? `${d}/${m}/${y}` : `${m}/${d}/${y}`);
	await field.blur();
}

/** Opens the SUPERMARKET payment's detail panel (or sheet, on a phone) from the list. */
async function openSupermarket(page) {
	// The desktop row's link is named by the label alone; the phone's card link carries the whole
	// card's text, so the name is matched as a word.
	await page
		.getByRole('link', { name: /\bSUPERMARKET\b/i })
		.locator('visible=true')
		.first()
		.click();
	await page
		.getByRole('button', { name: 'Delete', exact: true })
		.locator('visible=true')
		.first()
		.waitFor();
	await page.waitForTimeout(500);
}

/**
 * Sets split part `index` (from 0): a category picked by typing in its searchable field, when
 * given, and an amount, typed with `fill` so the field's starting `0,00` is replaced, not
 * prefixed.
 */
async function setSplitPart(page, index, category, amount) {
	if (category) {
		const field = page.getByRole('combobox', { name: `Category of part ${index + 1}` });
		await field.click();
		await field.pressSequentially(category.slice(0, 4));
		await page.getByRole('option', { name: category, exact: true }).click();
	}
	const input = page.locator('input[name="splitAmount"]:visible').nth(index);
	await input.fill(amount);
	await input.blur();
	await page.waitForTimeout(250);
}

/** Scrolls the detail panel so `target` is in view, with the mouse and focus out of the way. */
async function showInPanel(page, target) {
	// Centred, not merely « in view »: at the bottom edge the line's own Save button fell outside.
	await target
		.locator('visible=true')
		.first()
		.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	await page.evaluate(() => document.activeElement?.blur());
	await page.mouse.move(0, 0);
	await page.waitForTimeout(300);
}

/** The filtered-row image is of a split row read through a category filter: part over total. */
async function assertDepictsFilteredRow(page) {
	await page
		.getByText(/^SUPERMARKET$/i)
		.locator('visible=true')
		.first()
		.waitFor();
	if (
		(await page
			.getByText(/of\s*-€80\.00/)
			.locator('visible=true')
			.count()) === 0
	) {
		throw new Error('[docs] filtered-row: the row does not read "of -€80.00"');
	}
}

/** Sixteen months up to today: a salary, two bills, a shop every week and a surprise now and then. */
function steadyRows() {
	const now = new Date();
	const today = now.toISOString().slice(0, 10);
	const surprises = ['GARAGE LEROY', 'DENTIST', 'FURNITURE STORE', 'VET CLINIC'];
	const rows = [];
	for (let back = 16; back >= 0; back--) {
		const add = (d, label, amount) => {
			const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, d));
			const day = at.toISOString().slice(0, 10);
			if (day <= today) rows.push([day, label, amount.toFixed(2)]);
		};
		add(2, 'SALARY ATELIER NOVA', 2350);
		add(6, 'RENT MARTIN AGENCY', -780);
		add(18, 'ELECTRICITY COOP', -(62 + ((back * 7) % 19)));
		for (const [week, d] of [4, 11, 19, 26].entries()) {
			add(d, 'GREENGROCER MARTIN', -(58 + ((back * 13 + week * 17) % 47)));
		}
		if (back % 3 === 1) add(23, surprises[(back / 3) | 0] ?? 'BOOKSHOP', -(90 + back * 14));
	}
	return rows;
}

/** Rows dated in the current month, up to today, none recurring. */
function oneOffRows() {
	const now = new Date();
	const day = (d) =>
		new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.min(d, now.getUTCDate())))
			.toISOString()
			.slice(0, 10);
	return [
		[day(1), 'BOOKSHOP', '-18.40'],
		[day(2), 'HARDWARE STORE', '-42.15'],
		[day(3), 'FLORIST', '-25.00']
	];
}

/** The ISO day `n` days before today. */
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * The current account's statement behind the `transactions`, `tags` and `receipts` images. The two
 * older greengrocer lines are filed by hand, which is what makes the app propose from history; no
 * shipped rule knows the other labels, so they wait under « To classify ».
 */
const currentAccountRows = () => [
	[daysAgo(63), 'GREENGROCER MARTIN', '-16.40'],
	[daysAgo(35), 'GREENGROCER MARTIN', '-12.80'],
	[daysAgo(12), 'TRANSFER TO SAVINGS', '-200.00'],
	[daysAgo(9), 'GREENGROCER MARTIN', '-14.20'],
	[daysAgo(6), 'CORNER BOOKSHOP', '-22.90'],
	[daysAgo(4), 'BIKE REPAIR LEROY', '-45.00']
];

/**
 * The savings side of that transfer, in a file with column names no profile knows, so the import
 * asks for the account. One amount is negative, or the import would also ask « Money out or in? ».
 */
function savingsStatement(header) {
	const french = (n) => daysAgo(n).split('-').reverse().join('/');
	return {
		name: 'savings-book.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			[
				header,
				`${french(11)};TRANSFER FROM CURRENT;200,00`,
				`${french(40)};WITHDRAWAL;-50,00`,
				// A day past the 12th, whatever today is, so the file proves its own date order.
				'28/02/2026;INTEREST;1,85'
			].join('\n'),
			'utf-8'
		)
	};
}

/**
 * Uploads the savings statement and opens the designation screen it leads to. A header already
 * designated is remembered and skips that screen, so a shot of it names columns of its own.
 */
async function openSavingsColumns(page, header = 'Jour;Intitule operation;Somme') {
	await page.goto(`${BASE_URL}/import`);
	await page.waitForLoadState('networkidle');
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles(savingsStatement(header));
	await form.getByRole('button', { name: 'Import' }).click();
	await page
		.getByRole('button', { name: 'Designate the columns' })
		.locator('visible=true')
		.first()
		.click();
	await page.waitForURL('**/import/columns**');
	await page.waitForLoadState('networkidle');
}

/** Opens the transaction `name` (its payee) on the list and waits for its details. */
async function openTransaction(page, name) {
	await page
		.getByRole('link', { name: new RegExp(`\\b${name}\\b`, 'i') })
		.locator('visible=true')
		.first()
		.click();
	await page
		.getByRole('button', { name: 'Delete', exact: true })
		.locator('visible=true')
		.first()
		.waitFor();
	await page.waitForTimeout(500);
}

/** Files the open transaction by hand and saves, the way a member corrects a category. */
async function fileByHand(page, category) {
	const field = page
		.getByRole('combobox', { name: 'Manual category' })
		.locator('visible=true')
		.first();
	await field.click();
	await field.pressSequentially(category);
	await page.getByRole('option', { name: category, exact: true }).click();
	const save = field
		.locator('xpath=ancestor::form[1]')
		.getByRole('button', { name: 'Save', exact: true });
	await Promise.all([
		page.waitForResponse((response) => response.request().method() === 'POST'),
		save.click()
	]);
	await page.waitForLoadState('networkidle');
	await page.waitForTimeout(600);
}

/** Picks or creates the tag `name` on the open transaction, without saving. */
async function typeTag(page, name) {
	const field = page.getByRole('combobox', { name: 'Tags' }).locator('visible=true').first();
	await field.click();
	await field.pressSequentially(name);
	await page
		.getByRole('option', { name: new RegExp(name) })
		.locator('visible=true')
		.first()
		.waitFor();
	await page.waitForTimeout(400);
}

/** An invented till receipt as a PNG, drawn by the browser: no photo of anything real. */
async function receiptImage(
	page,
	{ shop, line, price } = {
		shop: 'BIKE REPAIR LEROY',
		line: 'Brake pads and cable',
		price: '45.00'
	}
) {
	const sheet = await page.context().newPage();
	try {
		await sheet.setViewportSize({ width: 420, height: 560 });
		await sheet.setContent(`<body style="margin:0;padding:36px;background:#fff;
			font:18px/1.7 monospace;color:#222"><center><b>${shop}</b><br>12 Example Street
			</center><hr><p>${line}<span style="float:right">${price}</span></p><hr>
			<b>TOTAL EUR<span style="float:right">${price}</span></b><p><center>Two-year warranty<br>
			Keep this receipt</center></p></body>`);
		return await sheet.screenshot({ type: 'png' });
	} finally {
		await sheet.close();
	}
}

/** Fails unless every text is on screen, so an image cannot be of the wrong state. */
async function assertVisible(page, file, texts) {
	for (const text of texts) {
		if ((await page.getByText(text).locator('visible=true').count()) === 0) {
			throw new Error(`[docs] ${file}: "${text}" is not on the page`);
		}
	}
}

/** Three monthly flows, three occurrences each, 8, 7 and 6 months ago. */
function staleFlowRows() {
	const now = new Date();
	const rows = [];
	for (const back of [8, 7, 6]) {
		const at = (d) =>
			new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, d))
				.toISOString()
				.slice(0, 10);
		rows.push(
			[at(1), 'SALARY', '2100.00'],
			[at(5), 'RENT', '-750.00'],
			[at(12), 'PHONE PLAN', '-19.99']
		);
	}
	return rows;
}

/** Imports a generic CSV through /import unless a run of this file is already in the history. */
async function importOnce(page, name, rows) {
	await page.goto(`${BASE_URL}/imports`);
	await page.waitForLoadState('networkidle');
	if ((await page.getByText(name, { exact: true }).count()) > 0) return;
	await page.goto(`${BASE_URL}/import`);
	await page.waitForLoadState('networkidle');
	const form = page.locator('form[method="POST"]:visible').first();
	await form.locator('input[name="csvFile"]').setInputFiles({
		name,
		mimeType: 'text/csv',
		buffer: Buffer.from(
			['date,label,amount', ...rows.map((row) => row.join(','))].join('\n'),
			'utf-8'
		)
	});
	await form.getByRole('button', { name: 'Import' }).click();
	const figures = page.getByTestId('import-summary-figures').locator('visible=true').first();
	// With two accounts, a file that names none asks which one it belongs to.
	const account = page
		.getByRole('option', { name: /^Current account/ })
		.locator('visible=true')
		.first();
	await figures.or(account).first().waitFor();
	if (await account.isVisible()) await account.click();
	await figures.waitFor();
}

/** The empty-state images are of one sentence; the card must say it, and nothing else. */
async function assertForecastCardReads(page, title) {
	if ((await page.getByText(title, { exact: true }).locator('visible=true').count()) === 0) {
		throw new Error(`[docs] the forecast card does not read "${title}"`);
	}
}

/** Picks `code` in a searchable currency field (the CurrencyPicker combobox) inside `scope`. */
async function chooseCurrency(page, scope, code) {
	const field = scope.getByRole('combobox', { name: 'Currency' });
	await field.click();
	await field.pressSequentially(code);
	await page
		.getByRole('option', { name: new RegExp(`^${code} `) })
		.first()
		.click();
	await page.waitForTimeout(200);
}

/** Whether the exchange rates page lists a rate in force for USD. */
async function rateInForce(page) {
	return (await page.getByText(/^\s*1 EUR = [0-9.]+\s+USD\s*$/).count()) > 0;
}

/** The exchange rates image is of rates in force, never of the « no rate yet » line. */
async function assertDepictsRateInForce(page) {
	if (!(await rateInForce(page))) {
		throw new Error('[docs] exchange-rates: no USD rate in force on the page');
	}
}

// Wide enough for the desktop layout, narrow enough that its text is still readable once a page
// draws the image in a column about 830 px wide (#1140, #1406).
const DESKTOP = { width: 1280, height: 1080 };
const MOBILE = { width: 393, height: 852 };

/** The sign-in and sign-up card, centred in a DESKTOP viewport. */
const SIGN_IN_CARD = { x: 130, y: 210, width: 1020, height: 660 };

/** Page background kept around a dialog, a header strip or a form, on every side. */
const MARGIN = 16;

/**
 * One entry per image. `clip` names an element by a predicate over the page rather than by a
 * CSS selector, because the pages this documents are styled with utility classes that carry no
 * stable hook — resolving through the visible heading is what survives a restyle.
 */
const GROUPS = {
	dashboard: [
		{
			file: 'dashboard/add-transaction-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: 'Add', exact: true }).first().click();
				const dialog = page.getByRole('dialog');
				await dialog.locator('input[name="label"]').fill('Farmers market');
				await dialog.locator('input[name="amount"]').fill('18.50');
				const category = dialog.getByRole('combobox', { name: 'Category' });
				await category.click();
				await category.pressSequentially('Groc');
				await page.getByRole('option', { name: 'Groceries', exact: true }).click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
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
			// No longer a collapsible panel: the dashboard draws a « To do » list
			// under the figures, and the heading walk frames it with its lines.
			clipAround: 'To do',
			clipMinHeight: 200
		},
		{
			file: 'dashboard/nature-analysis-desktop.png',
			url: '/',
			// « Real analysis » became the « Breakdown by type » disclosure under the recent
			// transactions; it starts closed, and the image is of its six lines.
			before: async (page) => {
				await page.getByRole('button', { name: 'Breakdown by type' }).click();
				await page.getByText('Unclassified', { exact: true }).waitFor();
				// The chevron turns over 200ms; a capture before it settles draws it half turned.
				await page.waitForTimeout(400);
			},
			clipAround: 'Breakdown by type',
			clipMinHeight: 200
		},
		{
			file: 'dashboard/edit-layout-desktop.png',
			url: '/',
			// Never saved: the other images keep the default layout.
			before: async (page) => {
				await page.getByRole('button', { name: 'Edit layout' }).click();
				await page.getByRole('button', { name: 'Remove Savings goals' }).click();
				await page.getByRole('button', { name: 'Add a block' }).click();
				await page.getByRole('heading', { name: 'Edit layout' }).hover();
				await page.waitForTimeout(600);
			}
		},
		{
			file: 'dashboard/edit-layout-mobile.png',
			url: '/',
			viewport: MOBILE,
			before: async (page) => {
				await page.getByRole('button', { name: 'Edit layout' }).click();
				await page.getByRole('button', { name: 'Hide Breakdown by type' }).click();
				await page.getByRole('heading', { name: 'Edit layout' }).hover();
				await page.waitForTimeout(400);
			}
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
			elementPad: MARGIN,
			assert: async (page) => {
				const line = await page.locator('main div:has(> h1) + p').innerText();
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
		{
			file: 'budgets/fill-from-history-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await page.getByRole('link', { name: 'Fill from history' }).first().click();
				await page.getByRole('dialog').waitFor();
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'fill-from-history', ['Changes', 'New budgets']),
			element: '[role="dialog"]'
		},
		{ file: 'budgets/overview-mobile.png', url: '/budgets', viewport: MOBILE },
		{
			file: 'budgets/new-budget-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await page.getByRole('button', { name: 'New budget' }).click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'budgets/edit-budget-desktop.png',
			url: '/budgets',
			before: async (page) => {
				// Edit and Delete sit in each card's named « Actions for … » menu (#1295).
				await openRowAction(page, 'Transport', 'Edit');
			},
			element: '[role="dialog"]'
		},
		{
			// The carry-over option, ticked, on the budget it suits: an envelope whose unspent
			// remainder rolls into next month.
			file: 'budgets/carry-over-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await openRowAction(page, 'Groceries', 'Edit');
				const carry = page.getByRole('checkbox', { name: 'Carry unspent to next month' });
				if (!(await carry.isChecked())) await carry.check();
				// No focus ring or hover tint on the row: the image is of the setting, not the click.
				await page.evaluate(() => document.activeElement?.blur());
				await page.mouse.move(0, 0);
				await page.waitForTimeout(200);
			},
			assert: async (page) => {
				const carry = page.getByRole('checkbox', { name: 'Carry unspent to next month' });
				if (!(await carry.isChecked())) {
					throw new Error('[docs] carry-over-desktop: the carry option is not ticked');
				}
			},
			element: '[role="dialog"]'
		},
		{
			file: 'budgets/delete-confirm-desktop.png',
			url: '/budgets',
			before: async (page) => {
				await openRowAction(page, 'Dining out', 'Delete');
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
			file: 'reports/months-desktop.png',
			url: '/reports?view=monthly',
			assert: (page) => assertVisible(page, 'months', ['in progress']),
			contentClip: true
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
	// The predefined rules are hidden by default since the switch was added, so the overview turns
	// them on and the own-rules shot leaves them off: each shot sets the state it documents.
	rules: [
		{
			file: 'rules/overview-desktop.png',
			url: '/rules',
			before: (page) => showPredefinedRules(page, true),
			contentClip: true
		},
		{
			file: 'rules/overview-mobile.png',
			url: '/rules',
			viewport: MOBILE,
			before: (page) => showPredefinedRules(page, true)
		},
		{
			file: 'rules/new-rule-desktop.png',
			url: '/rules',
			before: async (page) => {
				await page
					.getByRole('button', { name: 'New rule' })
					.locator('visible=true')
					.first()
					.click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'rules/preview-desktop.png',
			url: '/rules?preview=1',
			clipAround: 'Current',
			clipMinHeight: 240
		},
		{
			file: 'rules/own-rules-only-desktop.png',
			url: '/rules',
			before: (page) => showPredefinedRules(page, false),
			assert: async (page) => {
				if (
					(await page.getByText('Predefined', { exact: true }).locator('visible=true').count()) > 0
				) {
					throw new Error('[docs] own-rules-only-desktop: predefined rules are still listed');
				}
			},
			contentClip: true
		}
	],
	'net-worth': [
		{
			file: 'net-worth/update-balance-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await openRowAction(page, 'Savings account', 'Edit');
				await page.getByRole('dialog').waitFor();
			},
			assert: (page) => assertVisible(page, 'update-balance', ['Edit account', 'Value as of']),
			element: '[role="dialog"]'
		},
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
			clipMinHeight: 200,
			clipPad: 24
		},
		{
			file: 'net-worth/new-account-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: 'New account' }).first().click();
				await page.waitForTimeout(300);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'net-worth/new-goal-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: 'New goal' }).first().click();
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
				await page.getByRole('button', { name: 'New category' }).first().click();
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
					.getByRole('button', { name: 'Delete Groceries', exact: true })
					.locator('visible=true')
					.first()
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
		},
		{
			file: 'upcoming-bills/row-actions-mobile.png',
			url: '/upcoming-bills',
			viewport: MOBILE,
			before: async (page) => {
				// By its text: the mark of the same payment in the month strip only has a name.
				await page.locator('button', { hasText: /Rent/ }).locator('visible=true').first().click();
				await page.waitForTimeout(500);
			},
			assert: (page) => assertVisible(page, 'row-actions-mobile', ['Ignore this occurrence'])
		},
		{
			// The form a member declares a recurring payment with (#189), filled the way the docs
			// describe it so the dialog reads as an example rather than as empty fields.
			file: 'upcoming-bills/recurring-payment-desktop.png',
			url: '/upcoming-bills',
			before: async (page) => {
				await page
					.getByRole('button', { name: 'Add recurring payment' })
					.locator('visible=true')
					.first()
					.click();
				const dialog = page.getByRole('dialog');
				await dialog.waitFor();
				await dialog.locator('input[name="label"]').fill('Gym membership');
				await dialog.locator('input[name="amount"]').fill('29.90');
				await page.mouse.move(0, 0);
				await page.evaluate(() => document.activeElement?.blur());
				await page.waitForTimeout(300);
			},
			assert: async (page) => {
				const dialog = page.getByRole('dialog');
				for (const label of ['Type', 'Next date']) {
					if ((await dialog.getByLabel(label, { exact: true }).count()) === 0) {
						throw new Error(`[docs] recurring-payment-desktop: no "${label}" field`);
					}
				}
			},
			element: '[role="dialog"]'
		}
	],
	// Its own group: two years of yearly payments would move the figures of the others.
	'yearly-expenses': [
		{
			file: 'upcoming-bills/yearly-expenses-desktop.png',
			url: '/upcoming-bills',
			before: async (page) => {
				await page.getByRole('button', { name: 'Review', exact: true }).click();
				await page.getByRole('dialog').waitFor();
				await page.waitForTimeout(300);
			},
			assert: (page) =>
				assertVisible(page, 'yearly-expenses', ['Homecover', 'Sailing Club', 'Add (3)']),
			element: '[role="dialog"]'
		}
	],
	// Records a statement, which locks the transactions up to its date: after every other group that
	// changes one.
	'statement-difference': [
		{
			file: 'account/statement-difference-desktop.png',
			url: '/settings/accounts',
			before: async (page) => {
				await page
					.getByRole('table')
					.getByRole('link', { name: /^Current account/ })
					.click();
				await page.getByRole('heading', { name: 'Check a statement' }).waitFor();
				for (const [balance, action] of [
					['1240.00', 'Save'],
					['1227.10', 'Compare']
				]) {
					await page.locator('input[name="balance"]:visible').fill(balance);
					await Promise.all([
						page.waitForResponse((response) => response.request().method() === 'POST'),
						page.getByRole('button', { name: action, exact: true }).click()
					]);
					await page.waitForTimeout(800);
				}
			},
			assert: (page) =>
				assertVisible(page, 'statement-difference', [
					'Statement not recorded',
					/^Add an adjustment of/
				]),
			contentClip: true
		}
	],
	// Expects at least one import in the history — see docs/screenshots/imports/README.md.
	imports: [
		{
			file: 'imports/new-import-desktop.png',
			url: '/import',
			assert: (page) => assertVisible(page, 'new-import', ['Choose a file', 'Import statement']),
			contentClip: true
		},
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
				// The FIRST run of the file, the one that created transactions: the list is newest first,
				// so it is the last january.csv row. The duplicate-only run has nothing to remove and its
				// dialog says so, which is not the dialog the page describes.
				await page
					.getByRole('row')
					.filter({ hasText: 'january.csv' })
					.last()
					.getByRole('button', { name: /^Delete the import from/ })
					.click();
				await page.waitForTimeout(400);
			},
			assert: async (page) => {
				const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog')).first();
				if (!/\b5 transactions\b/.test(await dialog.innerText())) {
					throw new Error('[docs] cancel-import-desktop: the dialog does not name 5 transactions');
				}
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
			file: 'imports/money-direction-desktop.png',
			url: '/import',
			before: uploadUnsignedStatement,
			assert: (page) =>
				assertVisible(page, 'money-direction', ['Money out or money in?', 'Some out, some in']),
			// The question fills the window whatever its length, so `contentClip` would keep the blank.
			clip: async (page) => {
				const last = await page
					.getByText('Some out, some in')
					.locator('visible=true')
					.first()
					.boundingBox();
				return { x: 224, y: 0, width: 1056, height: last.y + last.height + 2 * MARGIN };
			}
		},
		{
			file: 'imports/columns-offer-desktop.png',
			url: '/import',
			before: uploadUnrecognisedStatement,
			clipAround: 'Designate the columns',
			clipMinHeight: 200,
			clipPad: MARGIN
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
			viewport: { width: DESKTOP.width, height: 800 },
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
	// Adds a debt to the member's accounts, so it runs after every group that shows their total.
	// Adds an account too, so it runs with the loans, after them.
	'net-worth-positions': [
		{
			file: 'net-worth/positions-desktop.png',
			url: '/net-worth',
			before: openPositions,
			assert: (page) =>
				assertVisible(page, 'positions', ['World fund', 'Cash and other', 'Price paid']),
			contentClip: true
		},
		{
			// The answer of the source is made up here: a capture asks nothing of CoinGecko.
			file: 'net-worth/automatic-price-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.route('**/net-worth/*/price', (route) =>
					route.fulfill({
						json: {
							listings: [
								{ code: 'bitcoin', name: 'Bitcoin', exchange: 'BTC' },
								{ code: 'example-coin', name: 'Example coin', exchange: 'BTC' }
							]
						}
					})
				);
				await page.getByRole('link', { name: 'Positions', exact: true }).click();
				await page.getByRole('button', { name: 'Add', exact: true }).click();
				const dialog = page.getByRole('dialog');
				await dialog.getByRole('button', { name: 'Automatic price' }).click();
				await dialog.getByRole('textbox', { name: 'Symbol or name' }).fill('BTC');
				await dialog.getByRole('button', { name: 'Find' }).click();
				await dialog.getByText('Example coin').waitFor();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"]'
		}
	],
	// Turned on for the group above, which needs a source to look in. No position has a code, so the
	// instance asks nothing of it.
	'admin-prices': [
		{
			file: 'admin/crypto-prices-desktop.png',
			url: '/admin/settings/exchange-rates',
			before: async (page) => {
				await page.getByRole('switch', { name: /^Prices of crypto/ }).click();
				await page.getByRole('dialog').waitFor();
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'crypto-prices', ['Sent to CoinGecko']),
			element: '[role="dialog"]',
			after: async (page) => {
				const dialog = page.getByRole('dialog');
				const password = dialog.locator('input[type="password"]');
				if (await password.count()) await password.fill(ADMIN_PASSWORD);
				await dialog.getByRole('button', { name: 'Apply' }).click();
				await dialog.waitFor({ state: 'hidden' });
			}
		}
	],
	'net-worth-loan': [
		{
			file: 'net-worth/loan-form-desktop.png',
			url: '/net-worth',
			before: fillHomeLoan,
			element: '[role="dialog"]'
		},
		{
			file: 'net-worth/loan-schedule-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await fillHomeLoan(page);
				await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
				await page
					.getByRole('link', { name: /^Schedule/ })
					.first()
					.click();
				await page.getByRole('heading', { level: 1, name: 'Home loan' }).waitFor();
				await page.waitForTimeout(600);
			},
			contentClip: true
		},
		{
			file: 'net-worth/plan-form-desktop.png',
			url: '/net-worth',
			before: fillCard,
			element: '[role="dialog"]'
		},
		{
			file: 'net-worth/plan-late-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				// Four months ago, then a balance that hardly moved: the plan is late.
				const day = (months) => {
					const now = new Date();
					const at = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1);
					return new Date(at).toISOString().slice(0, 10);
				};
				await fillCard(page);
				await page.getByRole('dialog').locator('input[name=asOfDate]').fill(day(4));
				await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
				await page
					.getByRole('link', { name: /^Repayment plan/ })
					.first()
					.click();
				await page.getByRole('button', { name: 'Enter the balance' }).click();
				await page.getByRole('dialog').locator('input[name=balance]').fill('2310');
				await page.getByRole('dialog').getByRole('button', { name: 'Update' }).click();
				await page.getByText('Balance planned', { exact: true }).waitFor();
				await page.waitForTimeout(600);
			},
			assert: (page) => assertVisible(page, 'plan-late', ['Balance planned', 'Adjust']),
			contentClip: true
		}
	],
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
				await page.getByRole('button', { name: 'New goal' }).first().click();
				await page.waitForTimeout(300);
				const dialog = page.getByRole('dialog');
				await dialog.getByRole('textbox', { name: 'Goal name' }).fill('Emergency fund');
				await dialog.getByRole('textbox', { name: 'Target amount' }).fill('6000');
				await page.getByRole('button', { name: 'Linked to an account' }).click();
				await dialog.getByRole('button', { name: 'Open list' }).click();
				await page.getByRole('option', { name: /^Savings account/ }).click();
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
			file: 'forecast/reports-projection-desktop.png',
			url: '/reports?view=forecast',
			clipAround: 'Projected balance',
			clipMinHeight: 300
		}
	],
	// The forecast card's two empty states, on the second member (see FRESH_GROUPS). Not-enough is
	// a month of one-off payments and no recurring flow at all; dormant adds three monthly flows
	// that stopped six months ago. Measured on the earlier capture and kept: with any stale flow
	// left the card reads Dormant, so not-enough has to be captured BEFORE the stale file lands.
	'forecast-not-enough': [
		{
			file: 'forecast/empty-not-enough-desktop.png',
			url: '/',
			assert: (page) => assertForecastCardReads(page, 'Not enough recurring flows'),
			clipAround: 'Cash-flow forecast',
			clipMinHeight: 200
		}
	],
	'forecast-dormant': [
		{
			file: 'forecast/empty-dormant-desktop.png',
			url: '/',
			assert: (page) => assertForecastCardReads(page, 'Dormant recurring flows'),
			clipAround: 'Cash-flow forecast',
			clipMinHeight: 200
		}
	],
	// The card with its range (#1194), on the second member too: the demo member has four months of
	// history and a range takes more. Last of the three, since its flows end both empty states.
	'forecast-range': [
		{
			file: 'forecast/card-desktop.png',
			url: '/',
			assert: async (page) => {
				const band = page.locator('[data-forecast-range]').locator('visible=true');
				if ((await band.count()) === 0) throw new Error('[docs] the forecast card has no range');
			},
			clipAround: 'Cash-flow forecast',
			clipMinHeight: 200
		}
	],
	// Run these against an account that does NOT yet have two-factor enabled: the group walks
	// the enrolment for real, so the codes photographed are ones the app actually issued.
	'two-factor': [
		{
			file: 'two-factor/settings-card-desktop.png',
			url: '/settings?view=account',
			clipAround: 'Two-factor authentication',
			clipMinHeight: 120
		},
		{
			file: 'two-factor/setup-desktop.png',
			url: '/settings?view=account',
			before: openTotpSetup,
			// The dialog is portalled out of `main`, so the heading walk cannot reach it.
			element: '[role="dialog"]'
		},
		{
			file: 'two-factor/recovery-codes-desktop.png',
			url: '/settings?view=account',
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
			// A narrower viewport than the default: the sign-in card is centred and fixed
			// width, so a full-width capture is mostly empty page.
			viewport: { width: 960, height: 620 },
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
			url: '/settings?view=account',
			// The section HEADING, not the card: once enabled the card's own title is no longer a
			// leaf node, so the walk that finds it in the disabled state finds nothing here.
			clipAround: 'Authenticator app (TOTP)',
			clipMinHeight: 120
		}
	],
	// The three below follow one another on one instance: the administrator requires two-factor, a
	// member without it is held, and the demo member, who has it, can no longer turn it off.
	'two-factor-require': [
		{
			file: 'admin/require-two-factor-desktop.png',
			url: '/admin/settings/sign-in',
			before: async (page) => {
				await page.getByRole('combobox', { name: /^Two-factor authentication,/ }).click();
				await page.getByRole('option', { name: 'Everyone' }).click();
				await page.getByRole('dialog').waitFor();
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'require', ['Accounts to set up']),
			element: '[role="dialog"]',
			after: async (page) => {
				const dialog = page.getByRole('dialog');
				await dialog.locator('input[type="password"]').fill(ADMIN_PASSWORD);
				await dialog.locator('input[name="code"]').fill(await nextTotpCode(adminTotpSecret));
				await dialog.getByRole('button', { name: 'Apply' }).click();
				await dialog.waitFor({ state: 'hidden' });
			}
		}
	],
	'two-factor-required': [
		{
			file: 'two-factor/required-desktop.png',
			url: '/',
			// The logo folds itself in for a moment after the page opens.
			before: (page) => page.waitForTimeout(2500),
			assert: (page) => assertVisible(page, 'required', ['Two-factor authentication required']),
			contentClip: true
		}
	],
	'two-factor-required-on': [
		{
			file: 'two-factor/settings-required-desktop.png',
			url: '/settings?view=account',
			assert: (page) => assertVisible(page, 'required-on', ['Set up again']),
			clipAround: 'Authenticator app (TOTP)',
			clipMinHeight: 120
		},
		{
			file: 'two-factor/replace-desktop.png',
			url: '/settings?view=account',
			before: async (page) => {
				await page.getByRole('button', { name: 'Set up again' }).click();
				await page.getByRole('dialog').waitFor();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"]'
		}
	],
	backup: [
		{
			file: 'backup/section-desktop.png',
			url: '/settings?view=data',
			clipAround: 'Backup and restore',
			clipMinHeight: 120
		},
		{
			file: 'backup/restore-open-desktop.png',
			url: '/settings?view=data',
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
			clipAround: 'Backup and restore',
			clipMinHeight: 120
		}
	],
	search: [
		{
			file: 'search/results-desktop.png',
			url: '/',
			before: async (page) => {
				await page.keyboard.press('Control+k');
				await page.getByRole('combobox', { name: 'Search' }).fill('tra');
				await page.getByRole('option', { name: 'See all' }).waitFor();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"]',
			elementPad: MARGIN
		},
		{
			file: 'search/phrase-desktop.png',
			url: '/',
			before: async (page) => {
				const now = new Date();
				const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
				const month = lastMonth.toLocaleString('en', { month: 'long', timeZone: 'UTC' });
				await page.keyboard.press('Control+k');
				await page
					.getByRole('combobox', { name: 'Search' })
					.fill(`groceries ${month.toLowerCase()}`);
				await page.getByRole('option', { name: 'See all' }).waitFor();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"]',
			elementPad: MARGIN
		},
		{
			// After the two pages this shot opens through the search, which **Recent** then lists.
			file: 'search/start-desktop.png',
			url: '/',
			before: async (page) => {
				for (const [typed, address] of [
					['dark', /#appearance$/],
					['groceries', /category=Groceries/]
				]) {
					await page.keyboard.press('Control+k');
					await page.getByRole('combobox', { name: 'Search' }).fill(typed);
					await page.getByRole('option').first().click();
					await page.waitForURL(address);
					await page.getByRole('dialog').waitFor({ state: 'detached' });
				}
				await page.keyboard.press('Control+k');
				await page.getByRole('option', { name: 'Appearance' }).waitFor();
				await page.waitForTimeout(400);
			},
			element: '[role="dialog"]',
			elementPad: MARGIN
		},
		{
			file: 'search/results-mobile.png',
			url: '/',
			viewport: MOBILE,
			before: async (page) => {
				await page.getByRole('button', { name: 'Search' }).locator('visible=true').click();
				await page.getByRole('combobox', { name: 'Search' }).fill('tra');
				await page.getByRole('option', { name: 'See all' }).waitFor();
				await page.waitForTimeout(400);
			}
		}
	],
	account: [
		{
			file: 'account/navigation-collapsed-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: 'Collapse menu' }).click();
				await page.getByRole('link', { name: 'Budgets', exact: true }).first().hover();
				await page.getByRole('tooltip', { name: 'Budgets' }).waitFor();
				await page.waitForTimeout(400);
			},
			keepPointer: true,
			clip: { x: 0, y: 0, width: 640, height: 560 }
		},
		{
			// After the collapsed one: the choice is kept in a cookie the next shots inherit, so this
			// one opens the column again.
			file: 'account/navigation-open-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: 'Expand menu' }).click();
				const logo = page.getByRole('button', { name: 'Collapse menu' });
				await page.mouse.move(600, 400);
				await logo.hover();
				await page.getByRole('tooltip', { name: /Collapse menu/ }).waitFor();
				await page.waitForTimeout(400);
			},
			keepPointer: true,
			clip: { x: 0, y: 0, width: 640, height: 560 }
		},
		{
			file: 'account/amounts-hidden-desktop.png',
			url: '/',
			before: async (page) => {
				await page.getByRole('button', { name: 'Discreet mode' }).click();
			},
			assert: async (page) => {
				if (/[€$£]\s?\d/.test(await page.locator('main').innerText())) {
					throw new Error('[docs] amounts-hidden-desktop: an amount is still on the page');
				}
			},
			// The choice is a cookie: left on, every later shot would show dots.
			after: async (page) => {
				await page.getByRole('button', { name: 'Discreet mode' }).click();
			}
		},
		{
			// Filled in and not saved: the other shots keep the email at the foot of the column.
			file: 'account/profile-desktop.png',
			url: '/settings?view=account',
			before: async (page) => {
				await page.getByRole('button', { name: 'Edit profile' }).click();
				await page.getByLabel('First name').fill('Paul');
				await page.getByLabel('Last name').fill('Mercier');
				await page.getByRole('textbox', { name: 'Date of birth' }).fill('12/03/1985');
				await page.waitForTimeout(400);
			}
		},
		{
			file: 'account/overview-desktop.png',
			url: '/settings',
			contentClip: true
		},
		{
			file: 'account/language-desktop.png',
			url: '/settings',
			clipAround: 'Language and currency',
			clipMinHeight: 120
		},
		{
			// `ARRANGE.account` signs a second device in, so there is one to end.
			file: 'account/sessions-desktop.png',
			url: '/settings?view=account',
			assert: async (page) => {
				if ((await page.getByText('Safari on iOS').count()) === 0) {
					throw new Error('[docs] sessions-desktop: no second device to end');
				}
			},
			clipAround: 'Sessions',
			clipMinHeight: 200
		},
		{
			file: 'account/security-activity-desktop.png',
			url: '/settings/security-activity',
			before: async (page) => {
				await page.locator('main details summary').first().click();
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'security-activity', ['Device', 'IP address']),
			contentClip: true
		},

		{
			// The accounts a statement can be filed into, managed here and created only by importing.
			// Its premise is asserted rather than assumed: see `assertDepictsAccounts`.
			file: 'account/accounts-desktop.png',
			url: '/settings/accounts',
			assert: assertDepictsAccounts,
			contentClip: true
		},
		{
			// The theme choice (System, Light, Dark) and the main button's look, on the Preferences tab.
			file: 'account/appearance-desktop.png',
			url: '/settings',
			assert: async (page) => {
				for (const name of ['System', 'Light', 'Dark']) {
					if ((await page.getByRole('radio', { name }).count()) === 0) {
						throw new Error(`[docs] appearance-desktop: no "${name}" theme choice`);
					}
				}
			},
			clipAround: 'Appearance',
			clipMinHeight: 200
		}
	],
	// The 1.5 currency screens. The arrangement (docs/screenshots/currencies/README.md) is an
	// account held in US dollars, created through the Net worth form, and a USD rate in force. The
	// group runs after every group that photographs net worth figures, since the USD account adds
	// to them.
	// docs/screenshots/split/README.md: one SUPERMARKET payment of -80.00 in Groceries, added through
	// the dashboard's Add form, split 50.00 Groceries and 30.00 Shopping through the editor. Two
	// groups because the arrangements exclude each other: `split` needs the payment NOT yet split
	// (the entry point and the editor before saving), `split-saved` needs it split. Run `split`
	// first; a run that names neither takes them in this order. Both run after every group that
	// photographs this month's figures, since the payment adds to them.
	split: [
		{
			file: 'split/entry-point-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
			},
			assert: async (page) => {
				if (
					(await page.getByRole('button', { name: 'Split across several categories' }).count()) ===
					0
				) {
					throw new Error('[docs] entry-point-desktop: the payment is already split');
				}
			}
		},
		{
			file: 'split/editor-remainder-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
				await page.getByRole('button', { name: 'Split across several categories' }).click();
				await setSplitPart(page, 0, null, '50.00');
				await showInPanel(
					page,
					page.getByText('Left to allocate', { exact: true }).locator('visible=true')
				);
			},
			assert: async (page) => {
				await page.getByText('Left to allocate', { exact: true }).locator('visible=true').waitFor();
				await page.getByText('€30.00', { exact: true }).locator('visible=true').first().waitFor();
			}
		},
		{
			file: 'split/editor-fully-allocated-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
				await page.getByRole('button', { name: 'Split across several categories' }).click();
				await setSplitPart(page, 0, null, '50.00');
				await setSplitPart(page, 1, 'Shopping', '30.00');
				await showInPanel(
					page,
					page.getByText('Fully allocated', { exact: true }).locator('visible=true')
				);
			},
			assert: async (page) => {
				await page.getByText('Fully allocated', { exact: true }).locator('visible=true').waitFor();
			}
		}
	],
	'split-saved': [
		{
			file: 'split/saved-state-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
				await showInPanel(
					page,
					page.getByText('Split · 2 parts', { exact: true }).locator('visible=true')
				);
			},
			assert: async (page) => {
				await page.getByText('Split · 2 parts', { exact: true }).locator('visible=true').waitFor();
			}
		},
		{
			file: 'split/editor-overshoot-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
				await setSplitPart(page, 1, null, '40.00');
				await showInPanel(
					page,
					page.getByText('Over-allocated', { exact: true }).locator('visible=true')
				);
			},
			assert: async (page) => {
				await page.getByText('Over-allocated', { exact: true }).locator('visible=true').waitFor();
			}
		},
		{
			file: 'split/staged-removal-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await openSupermarket(page);
				await page.getByRole('button', { name: 'Remove the split' }).click();
				const pending = page.getByText(/will be removed when you save\.$/).locator('visible=true');
				await pending.waitFor();
				await showInPanel(page, pending);
			}
		},
		{
			// The sheet scrolled to the split section, which sits below the category selector.
			file: 'split/editor-mobile.png',
			url: '/transactions',
			viewport: MOBILE,
			before: async (page) => {
				await openSupermarket(page);
				await showInPanel(
					page,
					page.getByText('Split · 2 parts', { exact: true }).locator('visible=true')
				);
			}
		},
		{
			// A category filter on a split payment: the row reads the Shopping part over its total.
			file: 'split/filtered-row-desktop.png',
			url: '/transactions?category=Shopping&split=split',
			assert: assertDepictsFilteredRow,
			contentClip: true
		},
		{
			file: 'split/filtered-row-mobile.png',
			url: '/transactions?category=Shopping&split=split',
			viewport: MOBILE,
			// The filter bar fills the first screen, so the row is brought up from under the bottom bar.
			before: (page) => showInPanel(page, page.getByText(/^SUPERMARKET$/i)),
			assert: assertDepictsFilteredRow
		}
	],
	currencies: [
		{
			file: 'currencies/exchange-rates-desktop.png',
			url: '/settings/exchange-rates',
			assert: assertDepictsRateInForce,
			contentClip: true
		},
		{
			file: 'currencies/exchange-rates-mobile.png',
			url: '/settings/exchange-rates',
			viewport: MOBILE,
			assert: assertDepictsRateInForce
		},
		{
			// The Preferences tab, which holds Base currency, with the tab bar in frame so the image
			// answers where the field is. The picker stays closed: open, its list is cut by the frame
			// and scrolls to wherever the selected code sits.
			file: 'currencies/base-currency-desktop.png',
			url: '/settings',
			assert: async (page) => {
				const value = await page.getByRole('combobox', { name: 'Base currency' }).inputValue();
				if (!/^EUR/.test(value)) {
					throw new Error(`[docs] base-currency-desktop: the field reads "${value}"`);
				}
			},
			contentClip: true
		},
		{
			file: 'currencies/new-account-currency-desktop.png',
			url: '/net-worth',
			before: async (page) => {
				await page.getByRole('button', { name: 'New account' }).first().click();
				const dialog = page.getByRole('dialog');
				await dialog.getByRole('textbox', { name: 'Account name' }).fill('US brokerage');
				await dialog.getByRole('combobox', { name: 'Type' }).click();
				await page.getByRole('option', { name: 'Investment' }).click();
				await chooseCurrency(page, dialog, 'USD');
				await page.mouse.move(0, 0);
				await page.waitForTimeout(300);
			},
			assert: async (page) => {
				const value = await page.getByRole('dialog').locator('input[name="currency"]').inputValue();
				if (value !== 'USD') {
					throw new Error(`[docs] new-account-currency-desktop: currency is ${value}, not USD`);
				}
			},
			element: '[role="dialog"]'
		}
	],
	// The four groups below share one arrangement (`arrangeStatements`): a current account and a
	// savings account, both imported, with a transfer between them. They run after every group that
	// photographs figures, since their statements add to them.
	transactions: [
		{
			file: 'transactions/overview-desktop.png',
			url: '/transactions',
			assert: (page) => assertVisible(page, 'overview', ['Transactions to classify', 'Period'])
		},
		{
			file: 'transactions/overview-mobile.png',
			url: '/transactions',
			viewport: MOBILE,
			// Down to the list: the bands and the filters fill the first screen.
			before: async (page) => {
				await page
					.getByRole('heading', { level: 3 })
					.locator('visible=true')
					.first()
					.evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top - 180));
				await page.waitForTimeout(400);
			}
		},
		{
			file: 'transactions/columns-desktop.png',
			url: '/transactions',
			// Down to the table, which the menu covers in part.
			before: async (page) => {
				await page
					.getByTestId('summary-band')
					.evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top - 40));
				await page.getByRole('button', { name: 'Columns', exact: true }).click();
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'columns', ['Category', 'Account', 'Note'])
		},
		{
			file: 'transactions/select-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await page
					.getByTestId('summary-band')
					.evaluate((node) => window.scrollTo(0, node.getBoundingClientRect().top - 40));
				await page.getByRole('button', { name: 'Select', exact: true }).click();
				for (const row of [0, 2, 3]) await page.locator('tbody tr').nth(row).click();
				// Off the rows, or the one under the mouse shows its hover.
				await page.mouse.move(1270, 5);
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'select', ['3 selected', 'Categorize', 'Tag'])
		},
		{
			file: 'transactions/select-mobile.png',
			url: '/transactions',
			viewport: MOBILE,
			before: async (page) => {
				await page
					.getByRole('button', { name: 'Select', exact: true })
					.locator('visible=true')
					.click();
				const rows = page.getByRole('checkbox').locator('visible=true');
				// The box itself is off screen, under its round mark, so it is ticked from the keyboard.
				for (const row of [0, 2, 3]) await rows.nth(row).press('Space');
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'select-mobile', ['3 selected', 'Categorize'])
		},
		{
			file: 'transactions/transfers-page-desktop.png',
			url: '/transactions/transfers',
			contentClip: true
		},
		{
			// `arrangeStatements` files the greengrocer twice by hand, which is what earns a suggestion.
			file: 'rules/suggested-desktop.png',
			url: '/rules',
			assert: (page) => assertVisible(page, 'suggested', ['From your corrections', 'Create rule']),
			clipAround: 'From your corrections',
			clipMinHeight: 100
		},
		{
			file: 'transactions/transfers-desktop.png',
			url: '/transactions',
			assert: (page) => assertVisible(page, 'transfers', ['1 transfer between your accounts']),
			element: '[data-testid="transfer-pairs-band"]',
			elementPad: MARGIN
		},
		{
			file: 'transactions/to-classify-desktop.png',
			url: () => `/transactions?type=classify&from=${daysAgo(20)}&to=${daysAgo(0)}`,
			assert: (page) =>
				assertVisible(page, 'to-classify', ['From your history', 'From a rule', 'No suggestion']),
			contentClip: true
		},
		{
			file: 'transactions/focus-mode-desktop.png',
			url: '/transactions?type=classify',
			before: async (page) => {
				await page
					.getByRole('button', { name: 'Focus mode' })
					.locator('visible=true')
					.first()
					.click();
				await page.getByRole('dialog').waitFor();
				// On to a transaction with a proposal, which is what the page explains.
				while ((await page.getByRole('dialog').getByText('From your history').count()) === 0) {
					await page.getByRole('button', { name: 'Skip' }).click();
					await page.waitForTimeout(500);
				}
			},
			// `:visible`: the phone's sheet of the same transaction is in the page too, hidden.
			element: '[role="dialog"]:visible'
		},
		{
			file: 'transactions/note-desktop.png',
			url: '/transactions?q=DECATHLON',
			before: async (page) => {
				await openTransaction(page, 'Decathlon');
				const field = page.getByRole('textbox', { name: 'Note' }).locator('visible=true').first();
				await field.fill('Running shoes, two years of warranty.');
				await showInPanel(page, field);
			},
			element: 'role=group[name="Note"] >> visible=true',
			elementPad: MARGIN
		},
		{
			file: 'transactions/export-formats-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await page.getByRole('link', { name: 'Export', exact: true }).click();
				const dialog = page.locator('[role="dialog"]:visible');
				await dialog.getByRole('button', { name: 'Other formats' }).click();
				await dialog.locator('label', { hasText: 'OFX' }).click();
			},
			assert: (page) => assertVisible(page, 'export-formats', ['One file per account', 'JSON']),
			element: '[role="dialog"]:visible'
		},
		{
			file: 'transactions/detail-desktop.png',
			url: '/transactions',
			// Down to the panel: the totals card above it leaves Manual category under the frame.
			before: async (page) => {
				await openTransaction(page, 'Trainline');
				await showInPanel(page, page.getByRole('combobox', { name: 'Manual category' }));
			},
			assert: (page) => assertVisible(page, 'detail', ['Manual category', 'Manual nature'])
		},
		{
			file: 'transactions/pdf-style-desktop.png',
			url: '/settings/pdf',
			// The starting style, whatever an earlier run chose.
			before: async (page) => {
				const reset = page.getByRole('button', { name: 'Back to the starting style' });
				if (await reset.count()) await reset.click();
				await reset.waitFor({ state: 'detached' });
				await page.waitForTimeout(2500);
			},
			assert: (page) => assertVisible(page, 'pdf-style', ['PDF style', 'Ribbon']),
			contentClip: true
		},
		{
			file: 'imports/choose-account-desktop.png',
			url: '/import',
			before: async (page) => {
				await openSavingsColumns(page, 'Jour comptable;Detail;Montant net');
				await page
					.getByRole('button', { name: 'Account', exact: true })
					.locator('visible=true')
					.first()
					.click();
				await page.getByRole('listbox', { name: 'Account' }).waitFor();
				await page.waitForTimeout(400);
			},
			assert: (page) =>
				assertVisible(page, 'choose-account', [
					'Which account is this statement from?',
					'New account'
				]),
			clip: async (page) => {
				const last = await page
					.getByRole('button', { name: 'New account' })
					.locator('visible=true')
					.first()
					.boundingBox();
				return { x: 224, y: 0, width: 1056, height: last.y + last.height + 2 * MARGIN };
			}
		},
		{
			file: 'account/check-statement-desktop.png',
			url: '/settings/accounts',
			before: async (page) => {
				await page
					.getByRole('table')
					.getByRole('link', { name: /^Current account/ })
					.click();
				await page.getByRole('heading', { name: 'Check a statement' }).waitFor();
				await page
					.locator('input[name="balance"], input[inputmode="decimal"]')
					.first()
					.fill('1240.00');
				// **Save** fades in once there is a balance to save.
				await page.waitForTimeout(500);
			},
			contentClip: true
		},
		{
			// Last: it files the transaction the two shots above show as waiting.
			file: 'rules/offer-desktop.png',
			url: '/transactions?q=BIKE',
			before: async (page) => {
				await openTransaction(page, 'Bike');
				await fileByHand(page, 'Transport');
				await page.getByTestId('rule-offer').locator('visible=true').first().waitFor();
				await showInPanel(page, page.getByTestId('rule-offer'));
			},
			element: '[data-testid="rule-offer"]:visible'
		}
	],
	receipts: [
		{
			file: 'receipts/section-desktop.png',
			url: '/transactions?q=DECATHLON',
			before: async (page) => {
				await openTransaction(page, 'Decathlon');
				await showInPanel(page, page.getByRole('region', { name: 'Receipts' }));
			},
			assert: (page) => assertVisible(page, 'section', ['Add a receipt']),
			element: 'role=region[name="Receipts"] >> visible=true',
			elementPad: MARGIN
		},
		{
			file: 'receipts/waiting-desktop.png',
			url: '/receipts',
			assert: (page) => assertVisible(page, 'waiting', ['Not linked yet (2)', 'hardware-store.png'])
		},
		{
			file: 'receipts/match-desktop.png',
			url: '/receipts',
			before: async (page) => {
				await page.getByRole('button', { name: 'Link sports-shop.png' }).click();
				const dialog = page.getByRole('dialog');
				await dialog.getByRole('textbox', { name: 'Amount on the receipt' }).fill('55.00');
				await dialog.getByText('Transactions of this amount').waitFor();
				await page.mouse.move(5, 5);
				await page.waitForTimeout(600);
			},
			assert: (page) =>
				assertVisible(page, 'match', ['Link to a transaction', 'sports-shop.png', 'Decathlon']),
			element: '[role="dialog"]:visible'
		},
		{
			file: 'receipts/link-desktop.png',
			url: '/transactions?q=DECATHLON',
			before: async (page) => {
				await openTransaction(page, 'Decathlon');
				await page.getByRole('button', { name: 'Choose a kept receipt (2)' }).click();
				await page.getByRole('dialog').getByText('sports-shop.png').click();
				await page.mouse.move(5, 5);
				await page.waitForTimeout(600);
			},
			assert: (page) => assertVisible(page, 'link', ['Link receipts', 'Link (1)']),
			element: '[role="dialog"]:visible'
		},
		{
			file: 'receipts/attached-desktop.png',
			url: '/transactions?q=BIKE',
			before: async (page) => {
				await openTransaction(page, 'Bike');
				await showInPanel(page, page.getByRole('region', { name: 'Receipts' }));
			},
			assert: (page) => assertVisible(page, 'attached', ['bike-repair.png'])
		},
		{
			file: 'transactions/export-receipts-desktop.png',
			url: '/transactions',
			before: async (page) => {
				await page.getByRole('link', { name: 'Export', exact: true }).click();
				await page.locator('[role="dialog"]:visible').getByRole('checkbox').check();
			},
			assert: (page) =>
				assertVisible(page, 'export-receipts', ['With receipts', 'ZIP, about', 'Photo format']),
			element: '[role="dialog"]:visible'
		},
		{
			file: 'receipts/add-mobile.png',
			url: '/transactions?q=DECATHLON',
			viewport: MOBILE,
			before: async (page) => {
				await openTransaction(page, 'Decathlon');
				await showInPanel(page, page.getByRole('region', { name: 'Receipts' }));
			},
			assert: (page) => assertVisible(page, 'add-mobile', ['Photo', 'File'])
		}
	],
	tags: [
		{
			file: 'tags/create-desktop.png',
			url: '/transactions?q=TRAINLINE',
			before: async (page) => {
				await openTransaction(page, 'Trainline');
				await typeTag(page, 'Work');
			},
			assert: (page) => assertVisible(page, 'create', [/^Create "Work"$/]),
			// The field with the list it opens, which hangs below the field's own section.
			clip: async (page) => {
				const section = page.getByRole('group', { name: 'Tags' }).locator('visible=true').first();
				const list = page.getByRole('listbox').locator('visible=true').first();
				const [top, bottom] = [await section.boundingBox(), await list.boundingBox()];
				return {
					x: top.x - MARGIN,
					y: top.y - MARGIN,
					width: top.width + 2 * MARGIN,
					height: bottom.y + bottom.height + 90 - top.y
				};
			}
		},
		{
			file: 'tags/bulk-desktop.png',
			url: '/transactions?q=PIZZA',
			before: async (page) => {
				await page
					.getByRole('button', { name: /^Tag the \d+ results$/ })
					.locator('visible=true')
					.first()
					.click();
				const dialog = page.getByRole('dialog');
				await dialog.waitFor();
				await dialog.getByLabel('Tag name').fill('Portugal 2026');
				await page.waitForTimeout(600);
			},
			element: '[role="dialog"]'
		},
		{
			file: 'tags/bulk-button-desktop.png',
			url: '/transactions?q=PIZZA',
			assert: (page) => assertVisible(page, 'bulk-button', [/^Tag the \d+ results$/]),
			contentClip: true
		},
		{
			file: 'tags/manage-desktop.png',
			url: '/settings/tags',
			assert: (page) => assertVisible(page, 'manage', ['Portugal 2026']),
			contentClip: true
		}
	],
	alerts: [
		{
			file: 'alerts/choose-desktop.png',
			url: '/settings/alerts',
			allowNotifications: true,
			assert: (page) => assertVisible(page, 'choose', ['Minimum amount', 'Turn on', 'Set up']),
			contentClip: true
		},
		{
			file: 'alerts/ntfy-desktop.png',
			url: '/settings/alerts',
			allowNotifications: true,
			before: async (page) => {
				await page.getByRole('button', { name: 'Set up' }).click();
				const topic = page.getByText(/^budgetpilot-[0-9a-f]{32}$/);
				await topic.waitFor();
				// The topic is what lets anyone read the messages, so none is ever printed, not even a
				// throwaway one.
				await topic.evaluate((node) => (node.textContent = 'budgetpilot-example-topic'));
				await page.waitForTimeout(400);
			},
			assert: (page) => assertVisible(page, 'ntfy', ['Send a test', 'budgetpilot-example-topic']),
			clipAround: 'Notifications',
			clipMinHeight: 200
		},
		{
			file: 'alerts/mail-code-desktop.png',
			url: '/settings/alerts',
			allowNotifications: true,
			before: async (page) => {
				await pretendCodeSent(page);
				const row = page.locator('form[action="?/mailCode"]');
				await row.getByRole('button', { name: 'Turn on' }).click();
				await page.getByLabel('Code received').waitFor();
			},
			assert: (page) => assertVisible(page, 'mail-code', ['Code received', 'Confirm']),
			clipAround: 'Notifications',
			clipMinHeight: 200
		},
		{
			// Before the list is opened by a later shot: opening it is what clears « New ».
			file: 'alerts/list-desktop.png',
			url: '/alerts',
			assert: (page) => assertVisible(page, 'list', ['Over budget: Dining out']),
			contentClip: true
		}
	],
	api: [
		{
			file: 'api/create-token-desktop.png',
			url: '/settings/api',
			before: async (page) => {
				await openTokenForm(page);
				await page
					.getByRole('dialog')
					.getByRole('button', { name: /^Transactions and rules/ })
					.click();
				await page.getByRole('combobox', { name: 'Receipts' }).click();
				await page.getByRole('option', { name: 'Read and change' }).click();
				await page.waitForTimeout(500);
			},
			assert: (page) =>
				assertVisible(page, 'create-token', ['Splits, natures and transfers', 'Expires']),
			element: '[role="dialog"]'
		},
		{
			// The token docs/using/ai-assistant.md asks for: read only, with **Reports** added.
			file: 'api/assistant-token-desktop.png',
			url: '/settings/api',
			before: async (page) => {
				await openTokenForm(page, 'Claude');
				await page
					.getByRole('dialog')
					.getByRole('button', { name: /^Budgets and tracking/ })
					.click();
				await page.getByRole('combobox', { name: 'Reports' }).click();
				await page.getByRole('option', { name: 'Read', exact: true }).click();
				await page.waitForTimeout(500);
			},
			assert: (page) => assertVisible(page, 'assistant-token', ['Reports', 'Expires']),
			element: '[role="dialog"]'
		},
		{
			file: 'api/token-created-desktop.png',
			url: '/settings/api',
			before: async (page) => {
				await openTokenForm(page);
				const dialog = page.getByRole('dialog');
				await dialog.locator('input[type="password"]').fill(PASSWORD);
				await dialog.getByRole('button', { name: 'Create', exact: true }).click();
				const created = page.getByRole('dialog', { name: 'Token created' });
				await created.waitFor();
				// The secret is replaced before the picture, in the token and in the example.
				await created.evaluate((node) => {
					for (const code of node.querySelectorAll('code')) {
						code.textContent = code.textContent
							.replace(/bp_pat_[A-Za-z0-9_-]+/, '<your-token>')
							.replace(/https?:\/\/[^/]+/, 'https://budget.example.com');
					}
				});
			},
			assert: async (page) => {
				await assertVisible(page, 'token-created', ['Shown only once. Copy it now.']);
				if ((await page.getByText(/bp_pat_/).count()) > 0) {
					throw new Error('[docs] token-created: a token is on the page');
				}
			},
			// The form it replaces stays in the page a moment longer, inert.
			element: '[role="dialog"]:not([inert])'
		},
		{
			file: 'api/deletions-desktop.png',
			url: '/settings/api/deletions',
			before: async (page) => {
				await page.goto(`${BASE_URL}/settings/api`);
				await askToDeleteWithAToken(page);
				await page.goto(`${BASE_URL}/settings/api/deletions`);
			},
			assert: (page) => assertVisible(page, 'deletions', ['Deletions asked for', 'Keep all']),
			contentClip: true
		}
	],
	admin: [
		{
			// The page the invited person opens, in a browser that is signed in to nothing.
			file: 'admin/join-desktop.png',
			anonymous: true,
			url: () => {
				if (!pendingInvite) throw new Error('[docs] join-desktop: no invitation was created');
				return `/register?invite=${pendingInvite}`;
			},
			// The logo folds itself in for a moment after the page opens.
			before: (page) => page.waitForTimeout(2500),
			assert: (page) => assertVisible(page, 'join', ['You are signing up via an invitation']),
			clip: SIGN_IN_CARD
		},
		{
			file: 'admin/settings-desktop.png',
			url: '/admin/settings',
			assert: (page) => assertVisible(page, 'settings', ['Account creation', 'Sign-in'])
		},
		{
			file: 'admin/mail-desktop.png',
			url: '/admin/settings/alerts',
			assert: (page) => assertVisible(page, 'mail', ['smtp.example.com:587', 'Send a test']),
			// By its heading: a switch above is named « Email » too.
			clip: async (page) => {
				const box = await page
					.getByRole('heading', { name: 'Email', exact: true })
					.locator('..')
					.boundingBox();
				return { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
			}
		},
		{
			file: 'admin/users-desktop.png',
			url: '/admin',
			contentClip: true
		},
		{
			file: 'admin/invitations-desktop.png',
			url: '/admin/invitations',
			assert: (page) => assertVisible(page, 'invitations', ['Create invitation', 'Revoke']),
			contentClip: true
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

/** Opens the token form with its name filled in. */
async function openTokenForm(page, name = 'Home Assistant') {
	await page.getByRole('button', { name: 'Create a token' }).first().click();
	await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill(name);
}

/**
 * A script that asks to delete a transaction and two rules, through the real form and the real API.
 * The token never leaves this process.
 */
async function askToDeleteWithAToken(page) {
	await page.getByRole('button', { name: 'Create a token' }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Name' }).fill('Spring cleaning');
	await dialog.getByRole('button', { name: /^Transactions and rules/ }).click();
	for (const subject of ['Transactions', 'Rules']) {
		const menu = page.getByRole('combobox', { name: subject, exact: true });
		await menu.click();
		await page.getByRole('option', { name: 'Read, change and delete' }).click();
		await page.getByRole('listbox').waitFor({ state: 'hidden' });
	}
	await dialog.locator('input[type="password"]').fill(PASSWORD);
	await dialog.getByRole('button', { name: 'Create', exact: true }).click();
	const created = page.getByRole('dialog', { name: 'Token created' });
	await created.waitFor();
	const token = (await created.locator('code').first().textContent()).trim();
	const ask = async (route, method = 'GET') => {
		const answer = await fetch(`${BASE_URL}/api/v1/${route}`, {
			method,
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
		});
		if (!answer.ok) throw new Error(`[docs] ${method} ${route}: ${answer.status}`);
		return (await answer.json()).data;
	};
	for (const [route, count] of [
		['transactions', 1],
		['rules', 2]
	]) {
		for (const { id } of (await ask(route)).slice(0, count)) await ask(`${route}/${id}`, 'DELETE');
	}
}

/** The pending invitation's token, left by `ARRANGE.admin` for the sign-up shot. */
let pendingInvite = null;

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
const LAST_GROUPS = [
	'net-worth-loan',
	'admin-prices',
	'net-worth-positions',
	'yearly-expenses',
	'statement-difference',
	'two-factor',
	'two-factor-verify',
	'two-factor-on',
	'two-factor-require',
	'two-factor-required',
	'two-factor-required-on'
];

/** Groups captured as the instance's administrator rather than as the demo user. */
const ADMIN_GROUPS = new Set(['admin', 'admin-prices', 'two-factor-require']);
/** The administrator's own key, which requiring two-factor asks for first. */
let adminTotpSecret = null;

/**
 * Groups captured as a SECOND member with a history of their own (#1392 follow-up): the forecast
 * card's two empty states need an account whose flows are absent or stale, which the demo member,
 * seeded with three healthy flows, can never show. The account is created from an invitation the
 * administrator issues, the way any member joins an admin-only instance.
 */
const FRESH_GROUPS = new Set([
	'forecast-not-enough',
	'forecast-dormant',
	'forecast-range',
	'two-factor-required'
]);
const FRESH_EMAIL = 'lea.petit@example.invalid';
const FRESH_PASSWORD = 'DemoForecastEmpty123!';

/** Creates the second member through an administrator's invitation, unless it already exists. */
async function ensureFreshMember() {
	const probe = await request.newContext({
		baseURL: BASE_URL,
		extraHTTPHeaders: { Origin: BASE_URL }
	});
	try {
		const res = await probe.post('/login', {
			form: { email: FRESH_EMAIL, password: FRESH_PASSWORD },
			maxRedirects: 0
		});
		const body = await res.json();
		if (body.type === 'redirect' || body.type === 'success') return;
	} finally {
		await probe.dispose();
	}
	const admin = await request.newContext({
		baseURL: BASE_URL,
		extraHTTPHeaders: { Origin: BASE_URL },
		storageState: await signIn(ADMIN_EMAIL, ADMIN_PASSWORD)
	});
	try {
		const res = await admin.post('/admin/invitations?/createInvitation', {
			form: { email: FRESH_EMAIL },
			maxRedirects: 0
		});
		const body = await res.json();
		const token = /\/register\?invite=([A-Za-z0-9_-]+)/.exec(String(body.data ?? ''))?.[1];
		if (body.type !== 'success' || !token) {
			throw new Error(
				`[docs] fresh member: invitation refused: ${JSON.stringify(body).slice(0, 200)}`
			);
		}
		const visitor = await request.newContext({
			baseURL: BASE_URL,
			extraHTTPHeaders: { Origin: BASE_URL }
		});
		try {
			const signUp = await visitor.post(`/register?invite=${token}`, {
				form: { email: FRESH_EMAIL, password: FRESH_PASSWORD },
				maxRedirects: 0
			});
			const signUpBody = await signUp.json();
			if (signUpBody.type !== 'redirect' && signUpBody.type !== 'success') {
				throw new Error(
					`[docs] fresh member: sign-up refused: ${JSON.stringify(signUpBody).slice(0, 200)}`
				);
			}
		} finally {
			await visitor.dispose();
		}
	} finally {
		await admin.dispose();
	}
}

/**
 * What a group needs on the instance beyond the demo seed, created through the real screens before
 * its first shot (#1392). Each one LOOKS FIRST and creates only what is missing, so a group named
 * again does not stack a third import or a second goal. A whole second run still needs a fresh
 * instance: two-factor is on by then, and `import-summary` refuses a file already imported.
 * The arrangements are the ones each group's README describes; they used to be done by hand.
 */
const ARRANGE = {
	// A second device signed in, so the sessions list has one to end.
	account: async (page) => {
		await page.goto(`${BASE_URL}/settings?view=account`);
		await page.waitForLoadState('networkidle');
		if ((await page.getByText('Safari on iOS').count()) > 0) return;
		await signIn(EMAIL, PASSWORD, false, IPHONE_SAFARI);
	},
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
		await page.getByRole('button', { name: 'New goal' }).first().click();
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
	// docs/screenshots/currencies/README.md: a net worth account held in USD, created through the
	// New account form, and a USD rate in force on /settings/exchange-rates. The rate comes from the
	// European Central Bank when the instance can reach it; otherwise one is typed through the form,
	// which is what a member does when the screen says no rate arrived.
	// docs/screenshots/split/README.md: the payment `split` photographs, added through the
	// dashboard's Add form when it is missing. Dated yesterday, in this month, where the list opens.
	// The second member's first statement: three one-off payments this month, no recurring flow.
	'forecast-not-enough': (page) => importOnce(page, 'this-month.csv', oneOffRows()),
	// Then three monthly flows that ran 8, 7 and 6 months ago and stopped.
	'forecast-dormant': async (page) => {
		await importOnce(page, 'this-month.csv', oneOffRows());
		await importOnce(page, 'last-spring.csv', staleFlowRows());
	},
	// Then a balance of today and sixteen months of steady movements, which a range is measured on.
	'forecast-range': async (page) => {
		await importOnce(page, 'current-account.csv', steadyRows());
		await page.goto(`${BASE_URL}/net-worth`);
		await page.waitForLoadState('networkidle');
		if ((await page.getByText('Current account', { exact: true }).count()) > 0) return;
		const res = await page.request.post(`${BASE_URL}/net-worth?/create`, {
			headers: { Origin: BASE_URL, 'x-sveltekit-action': 'true' },
			form: { name: 'Current account', type: 'checking', balance: '1480.00', currency: 'EUR' }
		});
		const body = await res.json();
		if (body.type !== 'success') throw new Error('[docs] forecast-range: no checking account');
	},
	split: async (page) => {
		await page.goto(`${BASE_URL}/transactions?q=SUPERMARKET`);
		await page.waitForLoadState('networkidle');
		if ((await page.getByRole('link', { name: /\bSUPERMARKET\b/i }).count()) > 0) return;
		await page.goto(`${BASE_URL}/`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Add', exact: true }).first().click();
		const dialog = page.getByRole('dialog');
		const now = new Date();
		const yesterday = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)
		);
		// Never in the previous month: on the 1st, the payment is dated today instead.
		const date = yesterday.getUTCMonth() === now.getUTCMonth() ? yesterday : now;
		await dialog.locator('input[name="date"]').fill(date.toISOString().slice(0, 10));
		await dialog.locator('input[name="label"]').fill('SUPERMARKET');
		await dialog.locator('input[name="amount"]').fill('80.00');
		const category = dialog.getByRole('combobox', { name: 'Category' });
		await category.click();
		await category.pressSequentially('Groc');
		await page.getByRole('option', { name: 'Groceries', exact: true }).click();
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await dialog.waitFor({ state: 'hidden' });
	},
	// The same payment, split 50.00 Groceries and 30.00 Shopping through the editor and saved.
	'split-saved': async (page) => {
		await page.goto(`${BASE_URL}/transactions`);
		await page.waitForLoadState('networkidle');
		await openSupermarket(page);
		if (
			(await page.getByText('Split · 2 parts', { exact: true }).locator('visible=true').count()) > 0
		)
			return;
		await page.getByRole('button', { name: 'Split across several categories' }).click();
		await setSplitPart(page, 0, null, '50.00');
		await setSplitPart(page, 1, 'Shopping', '30.00');
		await page.getByText('Fully allocated', { exact: true }).locator('visible=true').waitFor();
		await page
			.getByText('Fully allocated', { exact: true })
			.locator('xpath=ancestor::form[1]')
			.getByRole('button', { name: 'Save', exact: true })
			.click();
		await page.getByText('Split · 2 parts', { exact: true }).locator('visible=true').waitFor();
	},
	currencies: async (page) => {
		await page.goto(`${BASE_URL}/net-worth`);
		await page.waitForLoadState('networkidle');
		if ((await page.getByRole('button', { name: 'Actions for US brokerage' }).count()) === 0) {
			await page.getByRole('button', { name: 'New account' }).first().click();
			const dialog = page.getByRole('dialog');
			await dialog.getByRole('textbox', { name: 'Account name' }).fill('US brokerage');
			await dialog.getByRole('combobox', { name: 'Type' }).click();
			await page.getByRole('option', { name: 'Investment' }).click();
			await chooseCurrency(page, dialog, 'USD');
			await dialog.locator('input[name="balance"]').fill('2400');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await dialog.waitFor({ state: 'hidden' });
		}
		await page.goto(`${BASE_URL}/settings/exchange-rates`);
		await page.waitForLoadState('networkidle');
		// The European Central Bank fetch starts once a second currency is in use; give it a moment.
		for (let i = 0; i < 5 && !(await rateInForce(page)); i++) {
			await page.waitForTimeout(1000);
			await page.reload();
			await page.waitForLoadState('networkidle');
		}
		if (await rateInForce(page)) {
			console.log('[docs] currencies: a USD rate is in force');
			return;
		}
		console.log('[docs] currencies: no rate fetched, typing two through the form');
		// Two typed rates, an older one first: the newer is the one in force, and the older is listed
		// under « Other rates you typed », so the image shows both places a typed rate lands.
		const now = new Date();
		const firstOfLastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
		for (const [date, rate] of [
			[firstOfLastMonth, '1.0790'],
			[now, '1.0842']
		]) {
			await typeRateDate(page, date);
			await page.locator('#rate-value').fill(rate);
			// The save's own answer rather than its banner: the button now says « Saved » itself, for a
			// moment, and the banner only shows when it cannot.
			await Promise.all([
				page.waitForResponse((response) => response.request().method() === 'POST'),
				page.getByRole('button', { name: 'Save', exact: true }).click()
			]);
			await page.goto(`${BASE_URL}/settings/exchange-rates`);
			await page.waitForLoadState('networkidle');
		}
	},
	// The member the next group is captured as, invited while the administrator still signs in with a
	// password alone; then the administrator's own two-factor.
	'two-factor-require': async (page) => {
		await ensureFreshMember();
		await page.goto(`${BASE_URL}/settings?view=account`);
		await page.waitForLoadState('networkidle');
		await openTotpSetup(page);
		adminTotpSecret = await completeTotpSetup(page, ADMIN_PASSWORD);
	},
	// docs/screenshots/admin/README.md: one account created from an invitation and one invitation
	// left pending, so neither list is photographed empty. Run as the administrator.
	admin: async (page) => {
		await page.goto(`${BASE_URL}/admin`);
		await page.waitForLoadState('networkidle');
		const invite = async (email) => {
			const res = await page.request.post(`${BASE_URL}/admin/invitations?/createInvitation`, {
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
		await page.goto(`${BASE_URL}/admin/invitations`);
		await page.waitForLoadState('networkidle');
		if ((await page.getByText(pending, { exact: true }).count()) === 0) {
			pendingInvite = await invite(pending);
		}
	}
};

/**
 * What `transactions`, `receipts`, `tags` and `alerts` need: a statement of the current account, one
 * of a savings account with the other side of a transfer, two greengrocer lines filed by hand, and
 * a rule written after the import, so « To classify » shows each kind of proposal and none.
 */
async function arrangeStatements(page) {
	await importOnce(page, 'current-account.csv', currentAccountRows());

	await page.goto(`${BASE_URL}/settings/accounts`);
	await page.waitForLoadState('networkidle');
	const menu = page.getByRole('button', { name: 'Actions for CSV import', exact: true });
	if ((await menu.count()) > 0) {
		await menu.locator('visible=true').click();
		await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox').first().fill('Current account');
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		await page
			.getByRole('button', { name: 'Actions for Current account', exact: true })
			.locator('visible=true')
			.waitFor();
	}

	await page.goto(`${BASE_URL}/imports`);
	await page.waitForLoadState('networkidle');
	if ((await page.getByText('savings-book.csv', { exact: true }).count()) === 0) {
		await openSavingsColumns(page);
		for (const [role, column] of [
			['Date', 'Jour'],
			['Label', 'Intitule operation'],
			['Amount', 'Somme']
		]) {
			await page
				.getByRole('button', { name: new RegExp(`^${role},`) })
				.locator('visible=true')
				.first()
				.click();
			await page
				.getByRole('option', { name: new RegExp(column) })
				.locator('visible=true')
				.first()
				.click();
			await page.waitForTimeout(400);
		}
		await page
			.getByRole('button', { name: 'Account', exact: true })
			.locator('visible=true')
			.first()
			.click();
		await page.getByRole('button', { name: 'New account' }).click();
		await page.getByLabel('Account name').fill('Savings book');
		await page.getByRole('button', { name: 'Create and select' }).click();
		await page.waitForTimeout(600);
		await page
			.getByRole('button', { name: /^Import \d+ rows$/ })
			.locator('visible=true')
			.first()
			.click();
		await page.getByTestId('import-summary-figures').locator('visible=true').first().waitFor();
	}

	for (const day of [63, 35]) {
		await page.goto(
			`${BASE_URL}/transactions?q=GREENGROCER&from=${daysAgo(day)}&to=${daysAgo(day)}`
		);
		await page.waitForLoadState('networkidle');
		await openTransaction(page, 'Greengrocer');
		const field = page.getByRole('combobox', { name: 'Manual category' }).locator('visible=true');
		if ((await field.first().inputValue()) !== 'Groceries') await fileByHand(page, 'Groceries');
	}

	await page.goto(`${BASE_URL}/rules?q=bookshop`);
	await page.waitForLoadState('networkidle');
	if ((await page.getByText('Books are leisure', { exact: true }).count()) === 0) {
		await postForm(page, '/rules?/create', {
			name: 'Books are leisure',
			matchText: 'corner bookshop',
			targetCategory: 'Leisure',
			targetNature: ''
		});
	}
}

/** Posts one of the app's own form actions as the signed-in member, and fails on a refusal. */
async function postForm(page, action, form) {
	const response = await page.request.post(`${BASE_URL}${action}`, {
		form,
		headers: { Origin: BASE_URL },
		maxRedirects: 0
	});
	const body = await response.json();
	if (body.type !== 'success' && body.type !== 'redirect') {
		throw new Error(`[docs] POST ${action} refused: ${JSON.stringify(body).slice(0, 200)}`);
	}
}

ARRANGE.transactions = arrangeStatements;

ARRANGE['yearly-expenses'] = (page) =>
	importOnce(page, 'yearly.csv', [
		[daysAgo(760), 'NEWSSTAND', '-4.20'],
		[daysAgo(700), 'HOMECOVER INSURANCE', '-452.00'],
		[daysAgo(335), 'HOMECOVER INSURANCE', '-468.00'],
		[daysAgo(660), 'SAILING CLUB', '-189.00'],
		[daysAgo(295), 'SAILING CLUB', '-189.00'],
		[daysAgo(560), 'PHOTO STORAGE', '-69.90'],
		[daysAgo(195), 'PHOTO STORAGE', '-69.90']
	]);

/** Two receipts that wait, then one on the bike repair, attached through the details panel. */
ARRANGE.receipts = async (page) => {
	await arrangeStatements(page);
	await page.goto(`${BASE_URL}/receipts`);
	await page.waitForLoadState('networkidle');
	for (const [shop, line, price] of [
		['HARDWARE STORE', 'Wood drill bits x5', '12.90'],
		['SPORTS SHOP', 'Running shoes', '55.00']
	]) {
		const name = `${shop.toLowerCase().replaceAll(' ', '-')}.png`;
		if ((await page.getByText(name).count()) > 0) continue;
		const buffer = await receiptImage(page, { shop, line, price });
		const file = { name, mimeType: 'image/png', buffer };
		await page.locator('input[type="file"]').first().setInputFiles(file);
		await page.getByText(name).first().waitFor();
	}
	await page.goto(`${BASE_URL}/transactions?q=BIKE`);
	await page.waitForLoadState('networkidle');
	await openTransaction(page, 'Bike');
	const section = page.getByRole('region', { name: 'Receipts' }).locator('visible=true').first();
	if ((await section.getByText('bike-repair.png').count()) > 0) return;
	await section
		.locator('input[type="file"]')
		.first()
		.setInputFiles({
			name: 'bike-repair.png',
			mimeType: 'image/png',
			buffer: await receiptImage(page)
		});
	await section.getByText('bike-repair.png').first().waitFor();
};

/** One tag on one transaction, created the way the page describes. */
ARRANGE.tags = async (page) => {
	await page.goto(`${BASE_URL}/settings/tags`);
	await page.waitForLoadState('networkidle');
	if ((await page.getByText('Portugal 2026', { exact: true }).count()) > 0) return;
	await page.goto(`${BASE_URL}/transactions?q=AIRBNB`);
	await page.waitForLoadState('networkidle');
	await openTransaction(page, 'Airbnb');
	await typeTag(page, 'Portugal 2026');
	await page
		.getByRole('option', { name: /Portugal 2026/ })
		.locator('visible=true')
		.first()
		.click();
	await Promise.all([
		page.waitForResponse((response) => response.request().method() === 'POST'),
		page
			.getByRole('group', { name: 'Tags' })
			.locator('visible=true')
			.getByRole('button', { name: 'Save', exact: true })
			.click()
	]);
	await page.waitForTimeout(500);
};

/**
 * The code step of alerts by mail, with no mail: the demo instance's server is `smtp.example.com`,
 * which exists nowhere. The answer and the page data are what a server that took the mail gives.
 */
async function pretendCodeSent(page) {
	await page.route('**/settings/alerts?/mailCode', (route) =>
		route.fulfill({ json: { type: 'success', status: 204 } })
	);
	await page.route('**/settings/alerts/__data.json*', async (route) => {
		// One JSON value per line: the page data, then what the page waits for.
		const [first, ...later] = (await (await route.fetch()).text()).split('\n');
		const answer = JSON.parse(first);
		for (const { data } of answer.nodes.filter((node) => node?.data)) {
			// Each value is written once and named by its place in the list.
			const mail = data.find((value) => value && Object.hasOwn(value, 'pending'));
			if (mail) mail.pending = data.push('paul.mercier@example.com') - 1;
		}
		await route.fulfill({ body: [JSON.stringify(answer), ...later].join('\n') });
	});
}

/** The three alerts that start off, turned on, with the amounts the app proposes. */
ARRANGE.alerts = async (page) => {
	await page.goto(`${BASE_URL}/settings/alerts`);
	await page.waitForLoadState('networkidle');
	for (const name of ['Budget limit', 'Large expense', 'Low balance']) {
		const toggle = page.getByRole('switch', { name });
		if ((await toggle.getAttribute('aria-checked')) === 'true') continue;
		await toggle.click();
		await page.waitForLoadState('networkidle');
		await page.waitForTimeout(700);
	}
};

/**
 * The premise of the accounts image, checked before the file is written: a user who never imported
 * gets the page's EMPTY state, under a caption describing rows.
 */
async function assertDepictsAccounts(page) {
	const rows = await page.getByRole('table').locator('tbody tr').count();
	if (rows < 1) throw new Error('[docs] accounts-desktop: no account row on /settings/accounts');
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
async function completeTotpSetup(page, password = PASSWORD) {
	const secret = await page.locator('input[name="secretBase32"]').inputValue();
	const code = await nextTotpCode(secret);
	await page.getByLabel('Current password').fill(password);
	await page.locator('input[name="code"]').fill(code);
	// Until the enrolment's own response has landed, not for a fixed time: it carries the new session
	// cookie (#249), which the next shot is captured with, and it costs a dozen bcrypt rounds.
	await Promise.all([
		page.waitForResponse((response) => response.url().includes('confirmTotpSetup')),
		page.getByRole('button', { name: 'Enable', exact: true }).click()
	]);
	await page.waitForTimeout(600);
	return secret;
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
		const key = ADMIN_GROUPS.has(group) ? 'admin' : FRESH_GROUPS.has(group) ? 'fresh' : 'member';
		const credentials = {
			admin: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
			fresh: { email: FRESH_EMAIL, password: FRESH_PASSWORD },
			member: { email: EMAIL, password: PASSWORD }
		}[key];
		if (!sessions.has(key)) {
			if (key === 'fresh') await ensureFreshMember();
			sessions.set(key, await signIn(credentials.email, credentials.password, key !== 'admin'));
		}
		return { key, credentials };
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
async function signIn(email, password, adoptNames = false, userAgent = LINUX_FIREFOX) {
	const ctx = await request.newContext({
		baseURL: BASE_URL,
		userAgent,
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

/** No focus ring in any image: it draws the eye to whatever was clicked to get there (#1406). */
const SHOT_STYLE = `:focus, :focus-visible {
	outline: none !important;
	--tw-ring-shadow: 0 0 #0000 !important;
	--tw-ring-offset-shadow: 0 0 #0000 !important;
}`;

/**
 * The dialog and its backdrop alone. Some dialogs are drawn inside `main`, others beside it, so the
 * page is hidden and the dialog with the element that holds it shown again.
 */
const DIALOG_ONLY_STYLE = `
body * { visibility: hidden !important; }
:has(> [role='dialog']), :has(> [role='alertdialog']),
[role='dialog'], [role='dialog'] :not(.invisible, .invisible *),
[role='alertdialog'], [role='alertdialog'] :not(.invisible, .invisible *) {
	visibility: visible !important;
}`;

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
		deviceScaleFactor: 2,
		// The page's own policy refuses SHOT_STYLE otherwise.
		bypassCSP: true,
		locale: 'en-GB',
		extraHTTPHeaders: { 'Accept-Language': 'en' }
	});
	if (!foreign) {
		await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: BASE_URL }]);
	}
	const page = await context.newPage();
	// A headless browser answers « denied », so the screen would tell the reader notifications are
	// blocked. A browser that was never asked says « default ».
	if (shot.allowNotifications) {
		await page.addInitScript(() =>
			Object.defineProperty(Notification, 'permission', { get: () => 'default' })
		);
	}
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

		// A mouse left at the top-left corner hovers the sidebar logo, which then shows its collapse icon.
		if (!shot.keepPointer) {
			const corner = page.viewportSize();
			await page.mouse.move(corner.width - 1, corner.height - 1);
		}

		const file = path.join(SHOTS, shot.file);
		if (shot.element) {
			const target = page.locator(shot.element).first();
			if (shot.element.includes('dialog')) {
				// Framed with a margin, over the backdrop alone: the page beneath showed as marks along
				// the dialog's rounded corners (#1406).
				const found = await target.boundingBox();
				const view = page.viewportSize();
				const x = Math.max(0, found.x - MARGIN);
				const y = Math.max(0, found.y - MARGIN);
				const image = await page.screenshot({
					path: file,
					style: SHOT_STYLE + DIALOG_ONLY_STYLE,
					clip: {
						x,
						y,
						width: Math.min(view.width, found.x + found.width + MARGIN) - x,
						height: Math.min(view.height, found.y + found.height + MARGIN) - y
					}
				});
				// An empty frame compresses to almost nothing; a dialog never does.
				if (image.length < 20_000) throw new Error(`[docs] ${shot.file}: the dialog is not in it`);
			} else {
				const found = await target.boundingBox();
				const pad = shot.elementPad ?? 0;
				await page.screenshot({
					path: file,
					style: SHOT_STYLE,
					clip: {
						x: found.x - pad,
						y: found.y - pad,
						width: found.width + 2 * pad,
						height: found.height + 2 * pad
					}
				});
			}
			console.log(`[docs] ${shot.file}  element`);
		} else if (shot.clip) {
			const clip = typeof shot.clip === 'function' ? await shot.clip(page) : shot.clip;
			await page.screenshot({ path: file, clip, style: SHOT_STYLE });
			console.log(`[docs] ${shot.file}  ${Math.round(clip.width)}x${Math.round(clip.height)}`);
		} else if (shot.contentClip) {
			// `main` carries a min-height that fills the viewport, so clipping to it would keep
			// every empty pixel below the last card. Measure where the content actually stops.
			const bounds = await page.evaluate(() => {
				const root = document.querySelector('main') ?? document.body;
				let lowest = 0;
				for (const el of root.querySelectorAll('*')) {
					const box = el.getBoundingClientRect();
					if (box.width > 0 && box.height > 0) lowest = Math.max(lowest, box.bottom);
				}
				return {
					height: Math.ceil(lowest + window.scrollY + 24),
					left: Math.floor(root.getBoundingClientRect().left)
				};
			});
			// The shot's own viewport, not the desktop default: a narrower capture would otherwise
			// ask Playwright to clip a region wider than the page it rendered.
			const view = shot.viewport ?? DESKTOP;
			// From `main`'s left edge, so the left navigation is not in the frame: it is 100vh, and a
			// clip shorter than the viewport cut it off mid-list. On a phone `main` starts at 0.
			const clip = {
				x: bounds.left,
				y: 0,
				width: view.width - bounds.left,
				height: Math.min(view.height, bounds.height)
			};
			await page.screenshot({ path: file, clip, style: SHOT_STYLE });
			console.log(`[docs] ${shot.file}  ${clip.width}x${clip.height}`);
		} else if (shot.clipAround) {
			const found = await resolveCard(page, shot.clipAround, shot.clipMinHeight ?? 60);
			// `clipPad` is for a section drawn without a card of its own, which the walk frames edge
			// to edge on its text: a margin of page background reads as deliberate, a cut letter not.
			// The top stays tight: such a section usually sits right under the figure above it.
			const pad = shot.clipPad ?? 6;
			const top = Math.min(pad, 6);
			const box = {
				x: Math.max(0, found.x - pad),
				y: Math.max(0, found.y - top),
				width: found.width + 2 * pad,
				height: found.height + top + pad
			};
			// `fullPage` with `clip`, because the box is in PAGE coordinates and a card below the
			// fold is outside a viewport screenshot — Playwright then refuses with "clipped area
			// is either empty or outside the resulting image" rather than scrolling to it.
			await page.screenshot({ path: file, clip: box, fullPage: true, style: SHOT_STYLE });
			console.log(`[docs] ${shot.file}  ${Math.round(box.width)}x${Math.round(box.height)}`);
		} else {
			if (shot.fullPage) {
				// The left navigation is 100vh and sticky, so a full-page capture taller than the
				// viewport drew it halfway down a grey column. Growing the viewport to the page draws
				// it the whole height, the same fix scripts/demo-screenshots.mjs applies.
				const view = page.viewportSize();
				const height = await page.evaluate(() => document.documentElement.scrollHeight);
				if (height > view.height) {
					await page.setViewportSize({ width: view.width, height });
					await page.waitForTimeout(300);
				}
			}
			await page.screenshot({ path: file, fullPage: shot.fullPage === true, style: SHOT_STYLE });
			console.log(`[docs] ${shot.file}  ${shot.fullPage ? 'full page' : 'viewport'}`);
		}
		if (shot.after) await shot.after(page);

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

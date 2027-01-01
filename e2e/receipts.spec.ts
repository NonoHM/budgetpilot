import { readFile } from 'node:fs/promises';
import {
	request as apiRequest,
	type APIRequestContext,
	type BrowserContext,
	type Page
} from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from './fixtures';
import { E2E_API_HEADERS, E2E_BASE_URL, E2E_LOCALE } from './config';
import {
	E2E_BOOTSTRAP_ADMIN_EMAIL,
	E2E_BOOTSTRAP_ADMIN_PASSWORD,
	assertOk,
	createTransaction,
	submitForm
} from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * The receipts of a transaction (#1459) as a member meets them: attached from the panel and from the
 * phone's sheet, shown, deleted, unreachable from another account, and back after a restore.
 *
 * Its own member: the journey ends on a restore, which replaces everything its account holds.
 */
const MEMBER = {
	email: `receipts-${Date.now()}@example.test`,
	password: 'Receipts-Journey-2026!'
};
const LABEL = 'Librairie Du Port';

let admin: APIRequestContext;
let member: APIRequestContext;
let context: BrowserContext;
let page: Page;

const signedOut = () =>
	apiRequest.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		storageState: { cookies: [], origins: [] }
	});

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
	admin = await signedOut();
	assertOk(
		'admin login',
		await submitForm(admin, '/login', {
			email: E2E_BOOTSTRAP_ADMIN_EMAIL,
			password: E2E_BOOTSTRAP_ADMIN_PASSWORD
		})
	);
	assertOk('register member', await submitForm(admin, '/register', MEMBER));

	member = await signedOut();
	assertOk('member login', await submitForm(member, '/login', MEMBER));
	await createTransaction(member, {
		date: '2026-09-14',
		label: LABEL,
		amount: '-23.80',
		category: 'Alimentation'
	});
	context = await browser.newContext({
		baseURL: E2E_BASE_URL,
		storageState: await member.storageState(),
		viewport: { width: 1280, height: 900 }
	});
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: E2E_LOCALE, url: E2E_BASE_URL }]);
	page = await context.newPage();
});

test.afterAll(async () => {
	await context?.close();
	await member?.dispose();
	await admin?.dispose();
});

/** A picture the browser really encoded, so that drawing it back proves the bytes are whole.
 * Its name is on it: a transaction takes the same picture once. */
async function picture(name: string, type: 'image/jpeg' | 'image/png' | 'image/webp') {
	const base64 = await page.evaluate(
		({ mediaType, title }) => {
			const canvas = document.createElement('canvas');
			canvas.width = 320;
			canvas.height = 480;
			const ink = canvas.getContext('2d')!;
			ink.fillStyle = '#fafafa';
			ink.fillRect(0, 0, 320, 480);
			ink.fillStyle = '#18181b';
			ink.font = '28px sans-serif';
			ink.fillText('Total 23,80', 40, 240);
			ink.fillText(title, 40, 280);
			return canvas.toDataURL(mediaType).split(',')[1];
		},
		{ mediaType: type, title: name }
	);
	return { name, mimeType: type, buffer: Buffer.from(base64, 'base64') };
}

const receipts = () => page.getByTestId('receipts').filter({ visible: true });
const naturalWidth = (image: HTMLImageElement) => (image.complete ? image.naturalWidth : 0);

async function openTransaction() {
	await page.goto(`/transactions?q=${encodeURIComponent(LABEL)}&qMode=contains`);
	await page
		.getByRole('link', { name: new RegExp(LABEL) })
		.filter({ visible: true })
		.first()
		.click();
	await expect(receipts()).toBeVisible();
}

async function attach(files: Awaited<ReturnType<typeof picture>>[]) {
	await receipts().locator('input[type="file"][multiple]').first().setInputFiles(files);
}

test('several files are attached at once, and each picture is drawn', async () => {
	await openTransaction();
	await attach([
		await picture('ticket.jpg', 'image/jpeg'),
		await picture('garantie.png', 'image/png'),
		await picture('note é.webp', 'image/webp')
	]);
	await expect(receipts().getByRole('listitem')).toHaveCount(3);
	for (const name of ['ticket.jpg', 'garantie.png', 'note é.webp']) {
		await receipts()
			.getByRole('button', { name: m.receipts_open_aria({ name }) })
			.click();
		const dialog = page.getByRole('dialog', { name });
		await expect.poll(() => dialog.getByRole('img', { name }).evaluate(naturalWidth)).toBe(320);
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
	}
	// The panel stayed open behind, and the list says there is a receipt.
	await expect(receipts()).toBeVisible();
	await expect(page.getByTestId('receipt-mark').filter({ visible: true })).toHaveCount(1);
});

test('a file that is not a receipt is refused, whatever its name says', async () => {
	await attach([{ ...(await picture('page.png', 'image/png')), buffer: Buffer.from('<script>1') }]);
	await expect(receipts().getByRole('alert')).toContainText(m.receipts_error_format());
	await expect(receipts().getByRole('listitem')).toHaveCount(3);
});

test('a receipt is served as a download, to its owner alone', async () => {
	const url = await receipts().locator('img').first().getAttribute('src');
	expect(url).toMatch(/^\/receipts\//);
	const own = await context.request.get(url!);
	expect(own.status()).toBe(200);
	expect(own.headers()['content-disposition']).toMatch(/^attachment/);
	expect(own.headers()['x-content-type-options']).toBe('nosniff');
	expect(own.headers()['content-type']).toBe('image/jpeg');

	expect((await admin.get(url!)).status()).toBe(404);
	const id = url!.split('/').pop()!;
	const stolen = await submitForm(admin, '/transactions?/deleteReceipt', { receiptId: id });
	expect(stolen.type).toBe('failure');
	expect((await context.request.get(url!)).status()).toBe(200);

	const anonymous = await signedOut();
	expect((await anonymous.get(url!, { maxRedirects: 0 })).status()).not.toBe(200);
	await anonymous.dispose();
});

test('an export takes the receipts along in one ZIP once the box is ticked', async () => {
	await page.goto('/transactions');
	await page.getByRole('link', { name: m.transactions_export_button(), exact: true }).click();
	const dialog = page.getByRole('dialog', { name: m.transactions_export_button() });
	const box = dialog.getByRole('checkbox');
	await expect(box).not.toBeChecked();
	await dialog.getByText(m.export_format_csv_hint()).click();
	await dialog.getByText(m.export_receipts(), { exact: true }).click();
	await expect(box).toBeChecked();

	const saved = page.waitForEvent('download');
	await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
	const file = await saved;
	await expect(dialog).toBeHidden();
	expect(file.suggestedFilename()).toMatch(/\.zip$/);
	const names = Object.keys(unzipSync(await readFile(await file.path())));
	expect(names.filter((name) => name.endsWith('.csv'))).toHaveLength(1);
	expect(names.filter((name) => name.endsWith('.xlsx'))).toHaveLength(1);
	expect(names.filter((name) => /\.(jpg|png|webp)$/.test(name))).toHaveLength(3);
	await openTransaction();
});

test('a heavy photo is stored lighter with every pixel, and leaves an export as a JPEG', async () => {
	const base64 = await page.evaluate(() => {
		const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 2400 });
		const ink = canvas.getContext('2d')!;
		const grain = ink.createImageData(1600, 2400);
		let seed = 7;
		for (let at = 0; at < grain.data.length; at += 4) {
			seed = (seed * 16807) % 2147483647;
			grain.data.fill(214 + (seed % 36), at, at + 3);
			grain.data[at + 3] = 255;
		}
		ink.putImageData(grain, 0, 0);
		return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
	});
	const photo = Buffer.from(base64, 'base64');
	await attach([{ name: 'lourde.jpg', mimeType: 'image/jpeg', buffer: photo }]);
	await expect(receipts().getByRole('listitem')).toHaveCount(4);
	const shown = receipts().getByRole('listitem').filter({ hasText: 'lourde.webp' }).locator('img');
	await expect.poll(() => shown.evaluate(naturalWidth)).toBe(1600);
	const stored = await context.request.get((await shown.getAttribute('src'))!);
	expect(stored.headers()['content-type']).toBe('image/webp');
	expect((await stored.body()).length).toBeLessThan(photo.length * 0.8);

	await page.goto('/transactions');
	await page.getByRole('link', { name: m.transactions_export_button(), exact: true }).click();
	const dialog = page.getByRole('dialog', { name: m.transactions_export_button() });
	await dialog.getByText(m.export_receipts(), { exact: true }).click();
	await dialog.getByRole('combobox', { name: m.export_photos() }).click();
	await page.getByRole('option', { name: 'JPEG' }).click();
	const saved = page.waitForEvent('download');
	await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
	const files = unzipSync(await readFile(await (await saved).path()));
	const photos = Object.entries(files).filter(([name]) => name.includes('/'));
	expect(photos).toHaveLength(4);
	for (const [name, bytes] of photos) {
		expect(name).toMatch(/\.jpg$/);
		expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
	}
	// The list names the files that are really there.
	const list = Object.entries(files).find(([name]) => /^[^/]+\.xlsx$/.test(name) && name.startsWith(m.receipts_heading()))![1]; // prettier-ignore
	const sheet = strFromU8(unzipSync(list)['xl/worksheets/sheet1.xml']);
	for (const [name] of photos) expect(sheet).toContain(name.split('/')[1]);

	await openTransaction();
	await receipts()
		.getByRole('button', { name: m.receipts_delete_aria({ name: 'lourde.webp' }) })
		.click();
	await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
	await expect(receipts().getByRole('listitem')).toHaveCount(3);
});

test('a receipt is deleted after a confirmation', async () => {
	const name = 'garantie.png';
	await receipts()
		.getByRole('button', { name: m.receipts_delete_aria({ name }) })
		.click();
	const dialog = page.getByRole('dialog', { name: m.receipts_delete_title() });
	await expect(dialog).toContainText(name);
	await dialog.getByRole('button', { name: m.common_delete() }).click();
	await expect(dialog).toBeHidden();
	await expect(receipts().getByRole('listitem')).toHaveCount(2);
	await expect(receipts()).toBeFocused();
});

// #1759: a receipt that comes before its transaction.
const waiting = () => page.getByTestId('receipts-waiting');

test('receipts are kept without a transaction, then linked from the details of one', async () => {
	await openTransaction();
	const transactionId = new URL(page.url()).searchParams.get('selected')!;
	const before = await receipts().getByRole('listitem').count();

	await page.goto('/receipts');
	await expect(page.getByText(m.receipts_empty_title())).toBeVisible();
	await page
		.locator('input[type="file"][multiple]')
		.first()
		.setInputFiles([
			await picture('attente.png', 'image/png'),
			await picture('attente.jpg', 'image/jpeg')
		]);
	await expect(waiting().getByRole('listitem')).toHaveCount(2);
	const url = (await waiting().locator('img').first().getAttribute('src'))!;
	const receiptId = url.split('/').pop()!;

	// Another account neither reads, links nor deletes it.
	expect((await admin.get(url)).status()).toBe(404);
	for (const [path, fields] of [
		['/receipts?/delete', { receiptId }],
		['/transactions?/linkReceipts', { receiptId, transactionId }]
	] as [string, Record<string, string>][]) {
		const stolen = await submitForm(admin, path, fields);
		expect([path, stolen.type, stolen.status]).toEqual([path, 'failure', 404]);
	}
	expect(await (await admin.get('/receipts')).text()).not.toContain(receiptId);

	await openTransaction();
	await receipts()
		.getByRole('button', { name: m.receipts_pick({ count: 2 }) })
		.click();
	const dialog = page.getByRole('dialog', { name: m.receipts_pick_title() });
	await dialog.getByText('attente.png').click();
	await dialog.getByRole('button', { name: m.receipts_link_count({ count: 1 }) }).click();
	await expect(dialog).toBeHidden();
	await expect(receipts().getByRole('listitem')).toHaveCount(before + 1);
	await expect(receipts()).toBeFocused();

	await page.goto('/receipts');
	await expect(waiting().getByRole('listitem')).toHaveCount(1);
	await waiting()
		.getByRole('button', { name: m.receipts_delete_aria({ name: 'attente.jpg' }) })
		.click();
	await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
	await expect(page.getByText(m.receipts_empty_title())).toBeVisible();

	await openTransaction();
	await receipts()
		.getByRole('button', { name: m.receipts_delete_aria({ name: 'attente.png' }) })
		.click();
	await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
	await expect(receipts().getByRole('listitem')).toHaveCount(before);
});

test('a receipt finds its transaction by the amount, from its own page, and is let go again', async () => {
	const twin = 'Papeterie Des Halles';
	const same = { date: '2026-09-02', amount: '-23.80', category: 'Alimentation' };
	await createTransaction(member, { ...same, label: twin });
	await openTransaction();
	const transactionId = new URL(page.url()).searchParams.get('selected')!;
	const before = await receipts().getByRole('listitem').count();
	const name = 'trouve.png';

	await page.goto('/receipts');
	await page
		.locator('input[type="file"][multiple]')
		.first()
		.setInputFiles(await picture(name, 'image/png'));
	const url = (await waiting().locator('img').first().getAttribute('src'))!;
	const receiptId = url.split('/').pop()!;
	await waiting()
		.getByRole('button', { name: m.receipts_match_aria({ name }) })
		.click();
	const dialog = page.getByRole('dialog', { name: m.receipts_match_title() });
	await dialog.getByRole('searchbox', { name: m.receipts_match_search() }).fill('23,80');
	const found = dialog.getByTestId('receipt-matches').getByRole('button');
	await expect(found).toHaveCount(2);
	await expect(found.filter({ hasText: twin })).toBeVisible();
	// Two of the same amount: still waiting until one is pressed.
	expect(await (await context.request.get('/receipts')).text()).toContain(receiptId);
	await found.filter({ hasText: LABEL }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByText(m.receipts_empty_title())).toBeVisible();
	await expect(page.getByRole('main').getByText(LABEL)).toBeVisible();

	// Another account neither asks about it nor lets it go.
	for (const path of ['/receipts?/propose', '/transactions?/unlinkReceipt']) {
		const stolen = await submitForm(admin, path, { receiptId, transactionId, amount: '23.80' });
		expect([path, stolen.type, stolen.status]).toEqual([path, 'failure', 404]);
	}

	await openTransaction();
	await expect(receipts().getByRole('listitem')).toHaveCount(before + 1);
	const letGo = () =>
		receipts()
			.getByRole('button', { name: m.receipts_unlink_aria({ name }) })
			.click();
	await letGo();
	await expect(receipts().getByRole('listitem')).toHaveCount(before);
	await receipts().getByRole('button', { name: m.transactions_accepted_undo() }).click();
	await expect(receipts().getByRole('listitem')).toHaveCount(before + 1);
	await letGo();
	await expect(receipts().getByRole('listitem')).toHaveCount(before);

	await page.goto('/receipts');
	await waiting()
		.getByRole('button', { name: m.receipts_delete_aria({ name }) })
		.click();
	await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
	await expect(page.getByText(m.receipts_empty_title())).toBeVisible();
});

test('the phone offers the camera and a file, and opens a receipt over its sheet', async () => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openTransaction();
	const camera = receipts().locator('input[capture="environment"]');
	await expect(receipts().getByText(m.receipts_take_photo())).toBeVisible();
	await camera.setInputFiles(await picture('photo.jpg', 'image/jpeg'));
	await expect(receipts().getByRole('listitem')).toHaveCount(3);
	await camera.setInputFiles(await picture('photo.jpg', 'image/jpeg'));
	await expect(receipts().getByText(m.receipts_error_duplicate())).toBeVisible();
	await expect(receipts().getByRole('listitem')).toHaveCount(3);

	await receipts()
		.getByRole('button', { name: m.receipts_open_aria({ name: 'photo.jpg' }) })
		.click();
	const image = page.getByRole('dialog', { name: 'photo.jpg' }).getByRole('img');
	await expect(image).toBeVisible();
	// Nothing of the sheet lies over it.
	const onTop = await image.evaluate((element) => {
		const box = element.getBoundingClientRect();
		return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
	});
	expect(onTop).toBe(true);
	await page.keyboard.press('Escape');
	await expect(receipts()).toBeVisible();
	await page.setViewportSize({ width: 1280, height: 900 });
});

test('an exported backup brings the receipts back', async () => {
	const exported = await context.request.get('/settings/export');
	expect(exported.headers()['content-type']).toBe('application/zip');
	const backup = {
		name: 'backup.zip',
		mimeType: 'application/zip',
		buffer: await exported.body()
	};
	// Lost with its files: a restore over receipts still held keeps them, and has nothing to send.
	await openTransaction();
	const transactionId = new URL(page.url()).searchParams.get('selected')!;
	assertOk(
		'delete the transaction',
		await submitForm(member, '/transactions?/deleteTransaction', { transactionId })
	);

	await page.goto('/settings?view=data');
	await page
		.getByText(m.settings_restore_title(), { exact: true })
		.locator('xpath=../..')
		.getByRole('button', { name: m.settings_toggle_show() })
		.click();
	await page.locator('input[name="backupFile"]').setInputFiles(backup);
	await page
		.getByRole('button', { name: m.settings_restore_submit() })
		.filter({ visible: true })
		.click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel(m.settings_delete_confirm_password_label()).fill(MEMBER.password);
	await dialog.getByRole('button', { name: m.settings_restore_submit() }).click();

	await expect(page.getByText(m.receipts_restore_done_many({ count: 3 }))).toBeVisible();
	await expect(page.getByTestId('receipts-missing')).toHaveCount(0);

	await openTransaction();
	const restored = receipts().locator('img');
	await expect(restored).toHaveCount(3);
	for (const image of await restored.all()) {
		await expect.poll(() => image.evaluate(naturalWidth)).toBe(320);
	}
});

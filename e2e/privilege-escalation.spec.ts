import { request as httpRequest } from 'node:http';
import { request as apiRequest, type APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';
import { E2E_API_HEADERS, E2E_BASE_URL, E2E_LOCALE } from './config';
import { E2E_BOOTSTRAP_ADMIN_EMAIL, E2E_BOOTSTRAP_ADMIN_PASSWORD, submitForm } from './seed';

/**
 * Ways a member could become an administrator, or stay one after the role was taken back (#438),
 * against the built server: what depends on HTTP itself, which the database suites cannot send.
 * `v5.0.0-8.2.1` and `v5.0.0-8.3.1`, and `v5.0.0-8.3.2` and `v5.0.0-15.4.2`, above our level.
 * `idor-two-account.spec.ts` holds the list of every admin surface and the forms with a role in them.
 */

const PASSWORD = 'privilege-escalation-e2e-password';
const RUN = crypto.randomUUID();
const MEMBER = `escalation-${RUN}@budgetpilot.test`;

let admin: APIRequestContext;
let member: APIRequestContext;
let memberId: string;

const signedOut = () =>
	apiRequest.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		storageState: { cookies: [], origins: [] }
	});

const adminStatus = async (context: APIRequestContext) =>
	(await context.get('/admin', { maxRedirects: 0 })).status();

const setRole = (role: 'ADMIN' | 'USER') =>
	submitForm(admin, '/admin?/setRole', {
		targetUserId: memberId,
		role,
		currentPassword: E2E_BOOTSTRAP_ADMIN_PASSWORD
	});

const pendingInvitations = async () =>
	(await (await admin.get('/admin/invitations')).text()).split(`slow-${RUN}@budgetpilot.test`)
		.length - 1;

test.beforeAll(async () => {
	admin = await signedOut();
	await submitForm(admin, '/login', {
		email: E2E_BOOTSTRAP_ADMIN_EMAIL,
		password: E2E_BOOTSTRAP_ADMIN_PASSWORD
	});
	const invited = await submitForm(admin, '/admin/invitations?/createInvitation', {
		email: MEMBER
	});
	const token = /invite=([\w-]+)/.exec(JSON.stringify(invited))?.[1];
	member = await signedOut();
	await submitForm(member, `/register?invite=${token}`, {
		email: MEMBER,
		password: PASSWORD,
		role: 'ADMIN',
		isAdmin: 'true'
	});
	const page = await admin.get(`/admin/__data.json?q=${encodeURIComponent(MEMBER)}`);
	// What the page waited for is the first line; what it streams follows.
	const { nodes } = JSON.parse((await page.text()).split('\n')[0]) as {
		nodes: ({ data?: unknown[] } | null)[];
	};
	// SvelteKit writes each value once, and an object as the places of its values in that list.
	for (const values of nodes.map((node) => node?.data ?? [])) {
		const row = values.find(
			(value): value is { id: number; email: number } =>
				typeof value === 'object' &&
				value !== null &&
				'id' in value &&
				'email' in value &&
				values[value.email as number] === MEMBER
		);
		if (row) memberId = values[row.id] as string;
	}
	expect(memberId, 'the member is in the list of accounts').toBeTruthy();
});

test.afterAll(async () => {
	await admin.dispose();
	await member.dispose();
});

test('a sign-up that asks for the role gets an ordinary account', async () => {
	expect((await member.get('/settings', { maxRedirects: 0 })).status()).toBe(200);
	expect(await adminStatus(member)).toBe(403);
});

test('no spelling of the address, and no header, opens the panel to a member', async () => {
	const opened: string[] = [];
	const addresses = [
		'/admin',
		'/admin/',
		'/%61dmin',
		'/admin/__data.json',
		'/admin/__data.json?x-sveltekit-invalidated=01',
		'/admin/__data.json?x-sveltekit-invalidated=00',
		'/admin/invitations/__data.json',
		'/admin/settings/ai/__data.json',
		'/admin/pdf/__data.json',
		'/settings/../admin',
		'/admin%2f',
		'/admin;x',
		'/ADMIN'
	];
	const headers: Record<string, string>[] = [
		{},
		{ 'X-Original-URL': '/admin', 'X-Rewrite-URL': '/admin' },
		{ 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1' },
		{ 'X-User-Role': 'ADMIN', 'X-HTTP-Method-Override': 'GET' }
	];
	for (const address of addresses)
		for (const extra of headers) {
			const response = await member.get(address, { headers: extra, maxRedirects: 0 });
			const body = await response.text();
			const holds = [E2E_BOOTSTRAP_ADMIN_EMAIL, 'reauthAsksCode', 'panelOff', '"paging"'];
			if (response.ok() || holds.some((part) => body.includes(part)))
				opened.push(`${address} ${JSON.stringify(extra)} -> ${response.status()}`);
		}
	// SvelteKit loads the data of a page whatever the method.
	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
		const response = await member.fetch('/admin/__data.json', { method, form: { a: '1' } });
		if (response.status() !== 403) opened.push(`${method} -> ${response.status()}`);
	}
	expect(opened).toEqual([]);
	// Calibration: what this looks for is in what an administrator is sent.
	const sent = await (await admin.get('/admin/__data.json')).text();
	for (const part of [E2E_BOOTSTRAP_ADMIN_EMAIL, 'reauthAsksCode', '"paging"'])
		expect(sent).toContain(part);
	expect(await (await admin.get('/admin/pdf/__data.json')).text()).toContain('panelOff');
});

test('a member cannot give themselves the role, however it is asked', async () => {
	const fields = { targetUserId: memberId, role: 'ADMIN', currentPassword: PASSWORD };
	const query = new URLSearchParams(fields);
	const answers = [
		await member.post('/admin?/setRole', { form: fields, maxRedirects: 0 }),
		await member.post('/admin?/setRole', { data: fields, maxRedirects: 0 }),
		await member.post('/admin?/setRole', { multipart: fields, maxRedirects: 0 }),
		await member.post(`/admin?/setRole&${query}`, { maxRedirects: 0 }),
		await member.get(`/admin?/setRole&${query}`, { maxRedirects: 0 }),
		await member.put('/admin?/setRole', { form: fields, maxRedirects: 0 }),
		await member.patch('/admin?/setRole', { form: fields, maxRedirects: 0 })
	].map((response) => response.status());
	expect(answers.filter((status) => status < 400)).toEqual([]);
	expect(await adminStatus(member)).toBe(403);
});

test('another site cannot make an administrator act', async () => {
	const fields = {
		targetUserId: memberId,
		role: 'ADMIN',
		currentPassword: E2E_BOOTSTRAP_ADMIN_PASSWORD
	};
	const forged = await admin.post('/admin?/setRole', {
		form: fields,
		headers: { Origin: 'https://evil.example' },
		maxRedirects: 0
	});
	expect(forged.status()).toBe(403);
	// Nor does a link: a GET changes nothing.
	await admin.get(`/admin?/setRole&${new URLSearchParams(fields)}`);
	expect(await adminStatus(member)).toBe(403);
});

test('the role counts from the next request, given or taken back, on a session already open', async () => {
	expect((await setRole('ADMIN')).type).toBe('success');
	expect(await adminStatus(member)).toBe(200);
	expect((await setRole('USER')).type).toBe('success');
	expect(await adminStatus(member)).toBe(403);
	expect((await member.get('/settings', { maxRedirects: 0 })).status()).toBe(200);
});

test('a tab left open on the panel says so, inside the application, once the role was taken back', async ({
	browser
}) => {
	await setRole('ADMIN');
	const context = await browser.newContext({ storageState: await member.storageState() });
	await context.addCookies([
		{ name: 'PARAGLIDE_LOCALE', value: E2E_LOCALE, url: E2E_BASE_URL, sameSite: 'Lax' }
	]);
	const page = await context.newPage();
	const title = page.getByRole('main').getByRole('heading', { level: 1 });
	await page.goto('/admin', { waitUntil: 'networkidle' });
	await expect(title).not.toHaveText(m.error_generic_title());
	await setRole('USER');
	// A link of the application, so its script asks for the data and not for the page.
	await page.locator('a[href="/admin/invitations"]').first().click();
	await expect(title).toHaveText(m.error_generic_title());
	await expect(page.locator('a[href="/transactions"]').first()).toBeVisible();
	await context.close();
});

/** A form whose last byte waits: the server has read the headers, and judged the role, before it. */
async function slowInvitation(between: () => Promise<unknown>): Promise<number> {
	const { cookies } = await member.storageState();
	const body = `email=${encodeURIComponent(`slow-${RUN}@budgetpilot.test`)}`;
	return new Promise((answer, fail) => {
		const sent = httpRequest(
			`${E2E_BASE_URL}/admin/invitations?/createInvitation`,
			{
				method: 'POST',
				headers: {
					...E2E_API_HEADERS,
					'Content-Type': 'application/x-www-form-urlencoded',
					'Content-Length': Buffer.byteLength(body),
					Cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; ')
				}
			},
			(response) => {
				response.resume();
				answer(response.statusCode ?? 0);
			}
		);
		sent.on('error', fail);
		sent.write(body.slice(0, -1));
		// Long enough for the server to have called the action, which the test below calibrates.
		setTimeout(() => between().then(() => sent.end(body.slice(-1)), fail), 1_000);
	});
}

test('a form sent slowly does nothing once the role was taken back', async () => {
	await setRole('ADMIN');
	expect(await slowInvitation(() => setRole('USER'))).toBe(403);
	expect(await pendingInvitations()).toBe(0);

	// Calibration: the same slow form, its sender an administrator to the end, makes the invitation.
	await setRole('ADMIN');
	expect(await slowInvitation(async () => {})).toBe(200);
	expect(await pendingInvitations()).toBeGreaterThan(0);
	await setRole('USER');
});

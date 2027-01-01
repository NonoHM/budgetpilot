import { createServer, type Server } from 'node:http';
import type { APIRequestContext, Browser } from '@playwright/test';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	expectAction,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * The assistant on the built app (#1575), with a model server this file plays. What only a browser on
 * a running server shows: the answer streamed line by line under the app's security policy, the
 * conversation kept from page to page, and the switch that takes the bubble away.
 */
test.describe.configure({ retries: 0 });

const NAME = 'assistant';
const OWNER = 'assistant-owner@budgetpilot.test';
const MODEL_PORT = 4194;
const MODEL = 'gemma4:e4b';
const QUESTION = 'Which budgets need watching?';
const SENTENCE = 'Nothing to change this month.';

let model: Server;
let instance: OwnInstance | undefined;
let client: APIRequestContext | undefined;
/** Everything the app sent to the model. */
let sent = '';

function answer(body: string): unknown {
	const { messages } = JSON.parse(body) as { messages: { role: string }[] };
	const looked = messages.at(-1)!.role === 'tool';
	return {
		model: MODEL,
		created_at: '2026-08-30T10:00:00Z',
		message: looked
			? { role: 'assistant', content: SENTENCE }
			: {
					role: 'assistant',
					content: '',
					tool_calls: [{ function: { name: 'get_budgets', arguments: {} } }]
				},
		done: true,
		done_reason: 'stop',
		prompt_eval_count: 9,
		eval_count: 9
	};
}

test.beforeAll(async () => {
	const answers = new Map<string | undefined, (body: string) => unknown>([
		['/api/version', () => ({ version: '0.32.5' })],
		[
			'/api/tags',
			() => ({
				models: [
					{
						name: MODEL,
						model: MODEL,
						modified_at: '2026-08-30T10:00:00Z',
						size: 1,
						digest: 'a'.repeat(64),
						details: { parent_model: '', format: 'gguf', family: 'gemma' },
						capabilities: ['completion', 'tools']
					}
				]
			})
		],
		['/api/chat', answer]
	]);
	model = createServer(async (request, response) => {
		let body = '';
		for await (const part of request) body += part;
		const found = answers.get(request.url);
		if (request.url === '/api/chat') sent += body;
		response.writeHead(found ? 200 : 404, { 'content-type': 'application/json' });
		response.end(found && JSON.stringify(found(body)));
	});
	await new Promise<void>((resolve) => model.listen(MODEL_PORT, '127.0.0.1', resolve));
	instance = await bootOwnInstance({
		name: NAME,
		port: 4195,
		env: {
			LLM_ENABLED: 'true',
			LLM_BASE_URL: `http://127.0.0.1:${MODEL_PORT}`,
			LLM_MODEL: MODEL
		}
	});
	client = await registerOwner(instance, OWNER);
	const row = await client.post('/?/createTransaction', {
		form: {
			date: new Date().toISOString().slice(0, 10),
			label: 'GROCERIES PROBE ONE',
			amount: '-50.00',
			category: 'Groceries Probe',
			direction: 'expense'
		}
	});
	await expectAction(row, 'success', 'the transaction');
	const budget = await client.post('/budgets?/create', {
		form: { category: 'Groceries Probe', amount: '100' }
	});
	await expectAction(budget, 'success', 'the budget');
});

test.afterAll(async () => {
	await client?.dispose();
	await instance?.stop();
	await new Promise((resolve) => model.close(resolve));
});

async function signIn(browser: Browser, width: number) {
	const context = await browser.newContext({
		baseURL: instance!.baseUrl,
		locale: 'en-US',
		viewport: { width, height: 844 }
	});
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	const refused: string[] = [];
	page.on('console', (line) => {
		if (/Content Security Policy/i.test(line.text())) refused.push(line.text());
	});
	page.on('pageerror', (error) => refused.push(error.message));
	await page.goto('/login');
	await page.locator('input[name="email"]').fill(OWNER);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await page.locator('form button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));
	await page.waitForLoadState('networkidle');
	return { context, page, refused };
}

test('on a phone: a question from the bubble, its figures, and back to the page', async ({
	browser
}) => {
	const { context, page, refused } = await signIn(browser, 390);
	const bubble = page.getByRole('button', { name: 'AI assistant', exact: true });
	await bubble.click();
	const assistant = page.getByRole('dialog', { name: 'AI assistant' });
	await assistant.getByRole('button', { name: QUESTION }).click();
	await expect(assistant.locator('figure').getByText('Groceries Probe')).toBeVisible();
	await expect(assistant.getByText(SENTENCE).first()).toBeVisible();

	// A link of the answer shows its page, and the conversation waits for the next opening.
	await assistant.getByRole('link', { name: 'See the budgets' }).click();
	await expect(page).toHaveURL(/\/budgets/);
	await expect(assistant).toHaveCount(0);
	await bubble.click();
	await expect(assistant.getByRole('heading', { name: QUESTION })).toBeVisible();
	expect(refused).toEqual([]);
	expect(sent).not.toContain(OWNER);
	await context.close();
});

test('on a computer: a question from the search, beside a page that stays usable', async ({
	browser
}) => {
	const { context, page, refused } = await signIn(browser, 1280);
	await page.keyboard.press('Control+k');
	await page.getByRole('combobox').fill('Which budgets are over?');
	await page.getByRole('option', { name: /Ask the AI/ }).waitFor();
	await page.keyboard.press('Enter');
	const assistant = page.getByRole('complementary', { name: 'AI assistant' });
	await expect(assistant.getByText(SENTENCE).first()).toBeVisible();
	const figure = assistant.locator('figure');
	await expect(figure).toContainText(/€\d/);

	await page.getByRole('navigation').getByRole('link', { name: 'Rules', exact: true }).click();
	await expect(page).toHaveURL(/\/rules/);
	await expect(assistant.getByText(SENTENCE).first()).toBeVisible();

	// Discreet mode reaches it too.
	await page.getByRole('button', { name: 'Discreet mode' }).first().click();
	await expect(figure).not.toContainText(/€\d/);
	await expect(figure).toContainText('Groceries Probe');
	expect(refused).toEqual([]);
	await context.close();
});

test('switched off in the settings: no bubble, and a question sent anyway is refused', async ({
	browser
}) => {
	const { context, page } = await signIn(browser, 1280);
	const bubble = page.getByRole('button', { name: 'AI assistant', exact: true });
	await expect(bubble).toBeVisible();
	await page.goto('/settings#assistant');
	const toggle = page.getByRole('switch', { name: 'AI assistant' });
	await toggle.click();
	await expect(bubble).toHaveCount(0);
	await page.reload();
	await page.waitForLoadState('networkidle');
	await expect(toggle).not.toBeChecked();

	const before = sent;
	const answered = await page.evaluate(async () => {
		const response = await fetch('/assistant', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ question: 'Anyone there?' })
		});
		return response.text();
	});
	expect(answered).toContain('"off"');
	expect(sent).toBe(before);

	await toggle.click();
	await expect(bubble).toBeVisible();
	await context.close();
});

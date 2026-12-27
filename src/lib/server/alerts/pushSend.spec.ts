import { afterEach, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('$lib/server/logging', () => ({ log: (line: unknown) => logged.push(line) }));

import { PUSH_TIMEOUT_MS, sendPush } from './pushSend';
import type { PushTarget } from './pushTarget';

const NTFY: PushTarget = {
	service: 'ntfy',
	origin: 'https://ntfy.sh',
	topic: 'home',
	authorization: null
};
const GOTIFY: PushTarget = { service: 'gotify', origin: 'http://gotify:8080', token: 'AbC' };
const APPRISE: PushTarget = { service: 'apprise', origin: 'https://apprise.test', key: 'k' };
const MESSAGE = { title: 'BudgetPilot', body: 'Dépensé : élan 💶', url: 'https://bp.test/alerts' };

/** One answer, and what was asked for it. */
function answering(response: Response | Error) {
	const calls: Array<{ url: string; init: RequestInit; json: unknown }> = [];
	const fetchImpl = (async (url: string, init: RequestInit) => {
		calls.push({ url, init, json: JSON.parse(String(init.body)) });
		if (response instanceof Error) throw response;
		return response;
	}) as unknown as typeof fetch;
	return { calls, fetchImpl };
}

afterEach(() => {
	logged.length = 0;
	vi.useRealTimers();
});

describe('sendPush', () => {
	it('speaks to each service as it documents', async () => {
		const asked = async (target: PushTarget, message = MESSAGE) => {
			const { calls, fetchImpl } = answering(new Response('{}'));
			expect(await sendPush(target, message, { fetchImpl })).toBe('sent');
			const [{ url, init, json }] = calls;
			return { url, json, method: init.method, headers: init.headers };
		};
		const headers = { 'Content-Type': 'application/json' };
		expect(await asked(NTFY)).toEqual({
			url: 'https://ntfy.sh/',
			method: 'POST',
			headers,
			json: { topic: 'home', title: 'BudgetPilot', message: MESSAGE.body, click: MESSAGE.url }
		});
		const locked = await asked({ ...NTFY, authorization: 'Bearer tk_1' });
		expect(locked.url).toBe('https://ntfy.sh/');
		expect(locked.headers).toMatchObject({ Authorization: 'Bearer tk_1' });
		// The token in a header and not the address, so no access log on the way keeps it.
		expect(await asked(GOTIFY)).toEqual({
			url: 'http://gotify:8080/message',
			method: 'POST',
			headers: { ...headers, 'X-Gotify-Key': 'AbC' },
			json: {
				title: 'BudgetPilot',
				message: MESSAGE.body,
				extras: { 'client::notification': { click: { url: MESSAGE.url } } }
			}
		});
		expect(await asked(APPRISE)).toEqual({
			url: 'https://apprise.test/notify/k',
			method: 'POST',
			headers,
			json: { title: 'BudgetPilot', body: `${MESSAGE.body}\n${MESSAGE.url}`, format: 'text' }
		});
	});

	it.each([NTFY, GOTIFY, APPRISE])(
		'sends no link where there is none: $service',
		async (target) => {
			const { calls, fetchImpl } = answering(new Response('{}'));
			await sendPush(target, { ...MESSAGE, url: null }, { fetchImpl });
			expect(JSON.stringify(calls[0].json)).not.toMatch(/click|bp\.test/);
		}
	);

	// 424 is Apprise's « nobody got it », 204 an empty yes.
	it.each([
		[200, 'sent'],
		[204, 'status'],
		[403, 'status'],
		[424, 'status'],
		[500, 'status']
	])('reads %i as %s', async (status, outcome) => {
		const { fetchImpl } = answering(new Response(status === 204 ? null : 'x', { status }));
		expect(await sendPush(NTFY, MESSAGE, { fetchImpl })).toBe(outcome);
	});

	// Even to its own origin: an answer elsewhere is a request nobody asked for.
	it.each(['http://127.0.0.1/', 'https://ntfy.sh/other'])(
		'follows no redirect, to %s',
		async (location) => {
			const { calls, fetchImpl } = answering(
				new Response(null, { status: 307, headers: { location } })
			);
			expect(await sendPush(NTFY, MESSAGE, { fetchImpl })).toBe('redirect');
			expect(calls).toHaveLength(1);
		}
	);

	it('reads nothing of the answer', async () => {
		const response = new Response('x'.repeat(1000));
		const cancel = vi.spyOn(response.body!, 'cancel');
		await sendPush(NTFY, MESSAGE, { fetchImpl: answering(response).fetchImpl });
		expect(cancel).toHaveBeenCalledOnce();
	});

	it('gives up on a server that does not answer', async () => {
		const signal = vi.spyOn(AbortSignal, 'timeout');
		const { calls, fetchImpl } = answering(new TypeError('fetch failed'));
		expect(await sendPush(NTFY, MESSAGE, { fetchImpl })).toBe('network');
		expect(signal).toHaveBeenCalledWith(PUSH_TIMEOUT_MS);
		expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
	});

	it('logs the service and the outcome, and nothing of the address or the message', async () => {
		await sendPush(GOTIFY, MESSAGE, { fetchImpl: answering(new Error('x')).fetchImpl });
		expect(logged).toEqual([
			{
				event: 'budgetpilot.alerts.push',
				attributes: {
					'budgetpilot.alerts.push_service': 'gotify',
					'budgetpilot.alerts.push_outcome': 'network'
				}
			}
		]);
	});
});

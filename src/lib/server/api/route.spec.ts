import { describe, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';
import type { ApiCaller } from '$lib/server/auth/accessTokens';

const { verify, log } = vi.hoisted(() => ({ verify: vi.fn(), log: vi.fn() }));
vi.mock('$lib/server/auth/accessTokens', () => ({ verifyAccessToken: verify }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log
}));

const { apiRoute } = await import('./route');
const { handleApi } = await import('./gate');

/** A failure is answered in JSON with nothing of its cause, which goes to the log instead. */
const failure = new Error('connect postgres://budget:hunter2@db');
const url = new URL('http://localhost/api/v1/accounts');

async function expectGeneric500(answer: Response) {
	expect(answer.status).toBe(500);
	expect(answer.headers.get('content-type')).toBe('application/problem+json');
	expect(await answer.text()).not.toMatch(/postgres|hunter2/);
	expect(log).toHaveBeenCalledOnce();
}

describe('an unexpected failure', () => {
	it('in a reader', async () => {
		log.mockClear();
		const caller: ApiCaller = {
			userId: 'someone',
			tokenId: 'token',
			tokenName: 'script',
			client: 'other',
			scopes: ['accounts:read']
		};
		const route = apiRoute('/api/v1/accounts', () => Promise.reject(failure));
		const event = requestEvent({ url });
		event.locals.api = caller;
		await expectGeneric500(await route(event));
	});

	it('while the token is judged', async () => {
		log.mockClear();
		verify.mockRejectedValueOnce(failure);
		const request = new Request(url, { headers: { authorization: 'Bearer anything' } });
		const event = requestEvent({ url, request, route: { id: '/api/v1/accounts' } });
		await expectGeneric500(await handleApi({ event, resolve: async () => new Response('never') }));
	});

	it('leaves a reader with no caller unread', async () => {
		const read = vi.fn();
		const answer = await apiRoute('/api/v1/accounts', read)(requestEvent({ url }));
		expect(answer.status).toBe(401);
		expect(read).not.toHaveBeenCalled();
	});
});

describe('an answer', () => {
	it('drops what the contract does not name, whatever the reader returned', async () => {
		const row = { id: 'a', name: 'Current', currency: 'EUR', archived: false };
		const route = apiRoute('/api/v1/accounts', async () => ({
			data: [{ ...row, accountHint: '4417' }]
		}));
		const event = requestEvent({ url });
		event.locals.api = {
			userId: 'someone',
			tokenId: 'token',
			tokenName: 'script',
			client: 'other',
			scopes: ['accounts:read']
		};
		expect(await (await route(event)).json()).toEqual({ data: [row] });
	});
});

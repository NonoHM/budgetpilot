import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as routes from './+server';

/**
 * The assistant's route (#1995, A3): what reaches the model, in which order, and what is sent back.
 * The answer and the database are faked here; `assistant.db-smoke.ts` runs both.
 */

const order = vi.hoisted((): string[] => []);
const answer = vi.hoisted(() => ({
	answerQuestion: vi.fn(),
	assistantEpoch: vi.fn(),
	cancelAssistant: vi.fn()
}));
vi.mock('$lib/server/assistant/answer', async (original) => ({
	...(await original<typeof import('$lib/server/assistant/answer')>()),
	...answer
}));
const user = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn() }));
vi.mock('$lib/server/db', () => ({ prisma: { user } }));
const logged = vi.hoisted((): { event: string }[] => []);
vi.mock('$lib/server/logging', async (original) => ({
	...(await original<typeof import('$lib/server/logging')>()),
	log: (line: { event: string }) => void logged.push(line)
}));

const REMOTE = 'models.example.test';
const text = { kind: 'text', segments: [{ kind: 'text', text: 'Fine.' }] };
/** Zod's length checks raise on it instead of refusing it (#1608). */
const HOSTILE = { length: { toString: 1, valueOf: 1 } };
let member = 0;
const body = (more = {}) => ({ question: 'What did I spend?', ...more });
const lines = async (response: Response) =>
	(await response.text())
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));

const event = (request: Request, signedIn = true) =>
	({ locals: { user: signedIn ? { id: `member-${member}` } : null }, request }) as never;
async function send(
	method: 'POST' | 'PUT',
	sent: unknown,
	{
		type = 'application/json',
		signal,
		signedIn
	}: { type?: string; signal?: AbortSignal; signedIn?: boolean } = {}
): Promise<Response> {
	const raw = typeof sent === 'string' ? sent : JSON.stringify(sent);
	const request = new Request('http://localhost/assistant', {
		method,
		body: raw,
		signal,
		headers: { 'content-type': type, 'content-length': String(new Blob([raw]).size) }
	});
	return routes[method](event(request, signedIn));
}

beforeEach(() => {
	member++;
	order.length = logged.length = 0;
	vi.stubEnv('LLM_ENABLED', 'true');
	answer.assistantEpoch.mockReset().mockImplementation(() => (order.push('epoch'), 7));
	answer.cancelAssistant.mockReset().mockImplementation(() => void order.push('cancel'));
	answer.answerQuestion.mockReset().mockImplementation(async () => (order.push('answer'), text));
	user.findUnique
		.mockReset()
		.mockImplementation(async () => (order.push('choice'), { assistantChoice: null }));
	user.updateMany.mockReset().mockImplementation(async () => (order.push('write'), { count: 1 }));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});
const remote = () => {
	vi.stubEnv('LLM_BASE_URL', `https://${REMOTE}`);
	vi.stubEnv('LLM_ALLOWED_HOSTS', REMOTE);
};

describe('a question', () => {
	it('streams each card as it comes, then the answer', async () => {
		let finish = () => {};
		answer.answerQuestion.mockImplementation(async (_asked, onCard) => {
			onCard({ tool: 'get_goals' });
			await new Promise<void>((resolve) => (finish = resolve));
			return text;
		});
		const response = await send('POST', body());
		expect(response.headers.get('content-type')).toBe('application/x-ndjson');
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		expect((await reader.read()).value).toBe('{"card":{"tool":"get_goals"}}\n');
		finish();
		expect((await reader.read()).value).toBe(`${JSON.stringify({ answer: text })}\n`);
		expect((await reader.read()).done).toBe(true);
	});

	it('is asked for the member of the session, with the epoch read before their choice', async () => {
		await lines(await send('POST', body({ history: [{ question: 'Before?', calls: [] }] })));
		expect(order).toEqual(['epoch', 'choice', 'answer']);
		expect(answer.answerQuestion.mock.calls[0][0]).toMatchObject({
			userId: `member-${member}`,
			epoch: 7,
			question: 'What did I spend?',
			history: [{ question: 'Before?', calls: [] }]
		});
	});

	it.each([
		['turned off', 'off', { kind: 'off' }],
		['never agreed to', null, { kind: 'ask', host: REMOTE }],
		['agreed for another host', 'host:old.example.test', { kind: 'ask', host: REMOTE }]
	])('never reaches a model %s', async (_what, assistantChoice, said) => {
		remote();
		user.findUnique.mockResolvedValue({ assistantChoice });
		expect(await lines(await send('POST', body()))).toEqual([{ answer: said }]);
		expect(answer.answerQuestion).not.toHaveBeenCalled();
	});

	it('reaches the remote host agreed to', async () => {
		remote();
		user.findUnique.mockResolvedValue({ assistantChoice: `host:${REMOTE}` });
		expect(await lines(await send('POST', body()))).toEqual([{ answer: text }]);
	});

	it('reminds a remote host only of what was asked of it, whoever agreed to it since', async () => {
		remote();
		user.findUnique.mockResolvedValue({ assistantChoice: `host:${REMOTE}` });
		const history = [{ question: 'Before?', calls: [] }];
		for (const [host, reminded] of [
			[{}, undefined],
			[{ host: 'old.example.test' }, undefined],
			[{ host: REMOTE }, history]
		]) {
			await lines(await send('POST', body({ history, ...host })));
			expect(answer.answerQuestion.mock.lastCall![0].history).toEqual(reminded);
		}
	});

	it("takes the operator's word for a host declared local, and asks nobody (#967)", async () => {
		vi.stubEnv('LLM_BASE_URL', 'http://nas:11434');
		vi.stubEnv('LLM_ALLOWED_HOSTS', 'nas');
		vi.stubEnv('LLM_HTTP_PERMITTED_HOSTS', 'nas');
		expect(await lines(await send('POST', body()))).toEqual([{ answer: text }]);
	});

	it('says so when no model is connected, and when the account is gone', async () => {
		user.findUnique.mockResolvedValue(null);
		expect(await lines(await send('POST', body()))).toEqual([{ answer: { kind: 'off' } }]);
		vi.stubEnv('LLM_ENABLED', 'false');
		expect(await lines(await send('POST', body()))).toEqual([{ answer: { kind: 'disabled' } }]);
		expect(answer.answerQuestion).not.toHaveBeenCalled();
	});

	it('is refused past twelve attempts in a minute, for that member alone', async () => {
		for (let i = 0; i < 12; i++) await lines(await send('POST', body()));
		const [{ answer: refused }] = await lines(await send('POST', body()));
		expect(refused).toMatchObject({ kind: 'too_fast' });
		expect(refused.seconds).toBeGreaterThan(0);
		expect(answer.answerQuestion).toHaveBeenCalledTimes(12);
		member++;
		expect(await lines(await send('POST', body()))).toEqual([{ answer: text }]);
	});

	it.each([
		['not sent as JSON', body(), { type: 'text/plain' }, 415],
		['broken JSON', '{', {}, 400],
		['not the shape', { question: 3 }, {}, 400],
		['a question the validator raises on', { question: HOSTILE }, {}, 400],
		['naming a member', { ...body(), userId: 'someone' }, {}, 400],
		['larger than the window ever sends', { ...body(), question: 'a'.repeat(40_000) }, {}, 413]
	])('is refused before anything is read: %s', async (_what, sent, options, status) => {
		await expect(send('POST', sent, options)).rejects.toMatchObject({ status });
		expect(order).toEqual([]);
	});

	it('needs a session', async () => {
		await expect(send('POST', body(), { signedIn: false })).rejects.toMatchObject({ status: 303 });
		await expect(send('PUT', { use: 'off' }, { signedIn: false })).rejects.toMatchObject({
			status: 303
		});
	});

	it('is stopped when the member leaves, by either way the server learns of it', async () => {
		const signals: AbortSignal[] = [];
		answer.answerQuestion.mockImplementation(({ signal }) => {
			signals.push(signal);
			return new Promise((resolve) =>
				signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }))
			);
		});
		const left = new AbortController();
		const first = await send('POST', body(), { signal: left.signal });
		left.abort();
		expect(await lines(first)).toEqual([{ answer: { kind: 'cancelled' } }]);
		const second = await send('POST', body());
		await vi.waitFor(() => expect(signals).toHaveLength(2));
		await second.body!.cancel();
		expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
	});

	it('keeps the connection alive under a slow model, with lines that say nothing', async () => {
		vi.useFakeTimers();
		let finish = () => {};
		answer.answerQuestion.mockImplementation(async () => {
			await new Promise<void>((resolve) => (finish = resolve));
			return text;
		});
		const response = await send('POST', body());
		await vi.advanceTimersByTimeAsync(31_000);
		finish();
		const said = await response.text();
		expect(said).toBe(`\n\n${JSON.stringify({ answer: text })}\n`);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('ends with a failure nobody can read more in, and logs its cause', async () => {
		answer.answerQuestion.mockRejectedValue(new Error('SELECT secret label'));
		const said = await (await send('POST', body())).text();
		expect(said).toBe('{"answer":{"kind":"error"}}\n');
		expect(logged).toMatchObject([{ event: 'budgetpilot.request.failed' }]);
		expect(JSON.stringify(logged)).not.toContain('secret label');
	});
});

describe("the member's choice", () => {
	const written = () => user.updateMany.mock.calls.map(([call]) => call);

	it('turns off: written first, then the running question stops', async () => {
		const response = await send('PUT', { use: 'off' });
		expect(response.status).toBe(204);
		expect(written()).toEqual([
			{ where: { id: `member-${member}` }, data: { assistantChoice: 'off' } }
		]);
		expect(order).toEqual(['write', 'cancel']);
		expect(answer.cancelAssistant).toHaveBeenCalledWith(`member-${member}`);
	});

	it('turns on for a model on this machine, with nothing to agree to', async () => {
		expect((await send('PUT', { use: 'on' })).status).toBe(204);
		expect(written()).toMatchObject([{ data: { assistantChoice: null } }]);
		expect(answer.cancelAssistant).not.toHaveBeenCalled();
	});

	it('keeps an agreement for the remote host the screen named, and for no other', async () => {
		remote();
		for (const sent of [{ use: 'on' }, { use: 'on', host: 'old.example.test' }])
			expect((await send('PUT', sent)).status).toBe(409);
		expect(written()).toEqual([]);
		expect((await send('PUT', { use: 'on', host: REMOTE })).status).toBe(204);
		expect(written()).toMatchObject([{ data: { assistantChoice: `host:${REMOTE}` } }]);
	});

	it('is refused outside its two values, or not as JSON', async () => {
		await expect(send('PUT', { use: 'maybe' })).rejects.toMatchObject({ status: 400 });
		await expect(send('PUT', { use: 'off' }, { type: 'text/plain' })).rejects.toMatchObject({
			status: 415
		});
		await expect(send('PUT', { use: 'on', host: HOSTILE })).rejects.toMatchObject({ status: 400 });
		expect(written()).toEqual([]);
	});
});

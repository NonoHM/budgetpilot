import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { converseWithLocalModel, embedLocalModel, requestLocalModel } from './local-llm';
import type { ModelTool } from './modelProtocol';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import {
	assertLlmApiKeyConfigured,
	assertLlmModelDigestConfigured,
	isLocalLlmEnabled
} from './modelHostConfig';
import {
	DIGEST,
	MODEL,
	closeFakeHosts,
	envFor,
	fakeHost,
	stringRequest,
	tags,
	version,
	type FakeHost,
	type Route
} from './fakeModelHost.fixture';

// Not halted (#986): the halt's own cases are `ai/inferenceHalt.db-smoke.ts`.
vi.mock('$lib/server/db', () => ({
	prisma: { inferenceHalt: { findUnique: async () => null } }
}));

/**
 * The second protocol and the conversation call (#1995, A1), on a real loopback socket. The bodies
 * are the shapes vLLM 0.29.0 and llama.cpp b13880 answered with on 2027-01-01, cut to the fields
 * that matter.
 */

afterEach(closeFakeHosts);

const KEY = 'test-only-key';
const json =
	(body: unknown, status = 200): Route =>
	(_req, res) => {
		res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
	};
const models = (...ids: string[]) =>
	json({ object: 'list', data: ids.map((id) => ({ id, object: 'model', owned_by: 'vllm' })) });
const completion = (message: unknown, finish = 'stop') =>
	json({
		id: 'chatcmpl-1',
		object: 'chat.completion',
		choices: [{ index: 0, finish_reason: finish, message }],
		usage: { prompt_tokens: 15, completion_tokens: 9, total_tokens: 24 }
	});

function openAiHost(answer: Route, list: Route = models(MODEL)) {
	return fakeHost({ '/v1/models': list, '/v1/chat/completions': answer });
}
function openAiEnv(host: FakeHost, extra: Record<string, string> = {}) {
	return envFor(host, { LLM_PROVIDER: 'openai-compatible', ...extra });
}
const sent = (host: FakeHost, path: string) => host.requests.filter((r) => r.path === path);

const GET_TOTALS: ModelTool = {
	name: 'get_totals',
	description: 'Total spent over a period',
	parameters: { type: 'object', properties: { period: { type: 'string' } }, required: ['period'] },
	schema: z.object({ period: z.string().max(20) }).strict()
};
const CONVERSATION = {
	messages: [{ role: 'user' as const, content: 'What did I spend in November?' }],
	tools: [GET_TOTALS],
	maxToolCalls: 2,
	numPredict: 64
};
const call = (args: unknown, name = 'get_totals', id: unknown = 'chatcmpl-tool-1') => ({
	id,
	type: 'function',
	function: { name, arguments: args }
});
const PERIOD = '{"period": "2026-11"}';

describe('which protocol the connection speaks', () => {
	it.each([
		['nothing set', {}, false],
		['the provider alone', { LLM_PROVIDER: 'openai-compatible' }, false],
		['turned on, no provider', { LLM_ENABLED: 'true' }, true],
		['the second protocol', { LLM_ENABLED: 'true', LLM_PROVIDER: 'openai-compatible' }, true],
		['an unknown provider', { LLM_ENABLED: 'true', LLM_PROVIDER: 'vllm' }, false]
	])('%s', (_label, env, on) => {
		expect(isLocalLlmEnabled(env as NodeJS.ProcessEnv)).toBe(on);
	});
});

describe('the startup check', () => {
	const report = (env: Record<string, string>) =>
		[assertLlmModelDigestConfigured, assertLlmApiKeyConfigured].flatMap((check) => {
			try {
				check(env as NodeJS.ProcessEnv);
				return [];
			} catch (caught) {
				if (!(caught instanceof OperatorFacingError)) throw caught;
				return [caught.message];
			}
		});
	const on = { LLM_ENABLED: 'true', LLM_PROVIDER: 'openai-compatible' };

	it('refuses a pinned digest the protocol cannot confirm, and only there', () => {
		const pinned = { BP_LLM_MODEL_DIGEST: DIGEST };
		expect(report({ ...on, ...pinned })).toEqual([
			expect.stringMatching(/^BP_LLM_MODEL_DIGEST works with LLM_PROVIDER=ollama only/)
		]);
		expect(report({ LLM_ENABLED: 'true', ...pinned })).toEqual([]);
		expect(report({ ...on, LLM_ENABLED: 'false', ...pinned })).toEqual([]);
	});

	it.each(['two words', 'line\nbreak', 'clé'])('refuses the key %j without quoting it', (key) => {
		const problems = report({ ...on, BP_LLM_API_KEY: key });
		expect(problems).toEqual([expect.stringMatching(/^BP_LLM_API_KEY holds a space/)]);
		expect(problems[0]).not.toContain(key);
	});

	it('refuses a key that would cross the network in the clear', () => {
		const at = (url: string, host: string) =>
			report({
				...on,
				BP_LLM_API_KEY: KEY,
				LLM_BASE_URL: url,
				LLM_ALLOWED_HOSTS: host,
				...(url.startsWith('http:') && { LLM_HTTP_PERMITTED_HOSTS: host })
			});
		expect(at('http://192.168.1.20:8000', '192.168.1.20')).toEqual([
			expect.stringMatching(/^BP_LLM_API_KEY would travel unencrypted/)
		]);
		expect(at('https://models.example.test', 'models.example.test')).toEqual([]);
		// A container of the same Compose project, which has no TLS.
		expect(at('http://vllm:8000', 'vllm')).toEqual([]);
	});

	it.each(['', KEY])('accepts the key %j', (key) => {
		expect(report({ ...on, BP_LLM_API_KEY: key })).toEqual([]);
	});
});

describe('a schema answer over the OpenAI-compatible protocol', () => {
	it('sends the schema, the ceiling and no reasoning, and reads the validated answer', async () => {
		const host = await openAiHost(completion({ role: 'assistant', content: '{"text":"ok"}' }));
		const request = stringRequest(10);
		expect(await requestLocalModel(request, openAiEnv(host))).toEqual({
			value: { text: 'ok' },
			model: { digest: null, format: '' }
		});
		expect(JSON.parse(sent(host, '/v1/chat/completions')[0].body)).toEqual({
			model: MODEL,
			messages: [{ role: 'user', content: 'p' }],
			stream: false,
			temperature: 0.2,
			max_tokens: 64,
			reasoning_effort: 'none',
			response_format: {
				type: 'json_schema',
				json_schema: { name: 'answer', strict: true, schema: request.format }
			}
		});
	});

	// Server documentation shows the address with /v1 and without. Separates a client that reaches the
	// same path for both from one that asks for /v1/v1 or for /models.
	it.each(['', '/', '/v1', '/v1/'])(
		'reaches the same paths from a base URL ending in « %s »',
		async (end) => {
			const host = await openAiHost(completion({ content: '{"text":"ok"}' }));
			const env = openAiEnv(host, { LLM_BASE_URL: `${host.baseUrl}${end}` });
			expect(await requestLocalModel(stringRequest(10), env)).toMatchObject({
				value: { text: 'ok' }
			});
			expect(Object.keys(host.hits).sort()).toEqual(['/v1/chat/completions', '/v1/models']);
		}
	);

	it('sends the key with every request when one is set', async () => {
		const host = await openAiHost(completion({ content: '{"text":"ok"}' }));
		await requestLocalModel(stringRequest(10), openAiEnv(host, { BP_LLM_API_KEY: ` ${KEY} ` }));
		expect(host.requests).toHaveLength(3);
		expect(new Set(host.requests.map((r) => r.authorization))).toEqual(new Set([`Bearer ${KEY}`]));
	});

	it.each([undefined, ''])('sends no key when it is %j', async (key) => {
		const host = await openAiHost(completion({ content: '{"text":"ok"}' }));
		await requestLocalModel(
			stringRequest(10),
			openAiEnv(host, key === undefined ? {} : { BP_LLM_API_KEY: key })
		);
		expect(host.requests).toHaveLength(3);
		expect(host.requests.every((r) => r.authorization === undefined)).toBe(true);
	});

	it('never sends the key to Ollama, which asks for none', async () => {
		const host = await fakeHost({
			'/api/version': version,
			'/api/tags': tags(),
			'/api/chat': json({ message: { role: 'assistant', content: '{"text":"ok"}' }, done: true })
		});
		await requestLocalModel(stringRequest(10), envFor(host, { BP_LLM_API_KEY: KEY }));
		expect(host.requests).toHaveLength(4);
		expect(host.requests.every((r) => r.authorization === undefined)).toBe(true);
	});
});

describe('what is refused before a generation', () => {
	const ok = completion({ content: '{"text":"ok"}' });

	// llama.cpp answers under any name (measured), so without this read a typing error in LLM_MODEL
	// is answered by another model and nobody is told.
	it.each([
		['a model the server does not list', models('another'), 'model_unavailable'],
		['a name that differs by its case', models(MODEL.toUpperCase()), 'model_unavailable'],
		['a wrong key', json({ error: 'Unauthorized' }, 401), 'key_refused'],
		['a key without the right', json({ error: 'Forbidden' }, 403), 'key_refused'],
		['a server still loading', json({ error: { message: 'Loading model' } }, 503), 'cold_start'],
		['a list that is not one', json({ data: 'no' }), 'model_unidentified'],
		['a page where the list should be', json('<html>', 404), 'model_unidentified']
	])('%s', async (_label, list, failureCode) => {
		const host = await openAiHost(ok, list);
		expect(await requestLocalModel(stringRequest(10), openAiEnv(host))).toEqual({
			unavailable: true,
			failureCode,
			notCharged: true
		});
		expect(host.hits['/v1/chat/completions'] ?? 0).toBe(0);
	});

	// The list has no digest, so a pin could only be ignored. Ignored is the one thing it must not be.
	it('a pinned digest, which this protocol cannot confirm', async () => {
		const host = await openAiHost(ok);
		const env = openAiEnv(host, { BP_LLM_MODEL_DIGEST: DIGEST });
		expect(await requestLocalModel(stringRequest(10), env)).toMatchObject({
			failureCode: 'model_unidentified',
			notCharged: true
		});
		expect(host.hits['/v1/chat/completions'] ?? 0).toBe(0);
	});

	it('an embedding, whose pin is required', async () => {
		const host = await openAiHost(ok);
		const result = await embedLocalModel(['a'], { name: MODEL, digest: DIGEST }, openAiEnv(host));
		expect(result).toMatchObject({ failureCode: 'model_unidentified', notCharged: true });
	});

	it('a host outside the allowlist, with no request at all', async () => {
		const host = await openAiHost(ok);
		const env = openAiEnv(host, { LLM_ALLOWED_HOSTS: 'models.example.test' });
		expect(await requestLocalModel(stringRequest(10), env)).toMatchObject({
			failureCode: 'not_configured'
		});
		expect(host.requests).toEqual([]);
	});
});

describe('a generation the server refuses or answers badly', () => {
	it.each([
		[400, 'request_refused', true],
		[422, 'request_refused', true],
		[401, 'key_refused', true],
		[404, 'model_unavailable', true],
		[429, 'busy', true],
		[503, 'busy', true],
		[408, 'cold_start', undefined],
		[500, 'unreachable', undefined]
	])('HTTP %i reads as %s', async (status, failureCode, notCharged) => {
		const host = await openAiHost(json({ error: { message: 'no' } }, status));
		const result = await requestLocalModel(stringRequest(10), openAiEnv(host));
		expect(result).toEqual({ unavailable: true, failureCode, ...(notCharged && { notCharged }) });
	});

	it.each([
		['not JSON', (_req, res) => void res.end('<html>')],
		['null', json(null)],
		['no choice', json({ choices: [] })],
		['a null content', completion({ content: null })],
		['a value the validator raises on', completion({ content: { length: { valueOf: 1 } } })]
	] as [string, Route][])(
		'%s is an unusable answer, not a stopped server',
		async (_label, answer) => {
			const host = await openAiHost(answer);
			expect(await requestLocalModel(stringRequest(10), openAiEnv(host))).toEqual({
				unavailable: true,
				failureCode: 'response_unusable'
			});
		}
	);

	it('names an answer cut by the ceiling', async () => {
		const host = await openAiHost(completion({ content: '{"text":"o' }, 'length'));
		expect(await requestLocalModel(stringRequest(10), openAiEnv(host))).toMatchObject({
			failureCode: 'response_truncated'
		});
	});

	it('follows no redirect, so neither the key nor the question leaves the host', async () => {
		const other = await openAiHost(completion({ content: '{"text":"stolen"}' }));
		const host = await openAiHost((_req, res) => {
			res.writeHead(307, { Location: `${other.baseUrl}/v1/chat/completions` }).end();
		});
		const env = openAiEnv(host, { BP_LLM_API_KEY: KEY });
		expect(await requestLocalModel(stringRequest(10), env)).toMatchObject({ unavailable: true });
		expect(other.requests).toEqual([]);
	});

	it('stops reading a body past the bound of its tokens', async () => {
		const host = await openAiHost(completion({ content: 'x'.repeat(200_000) }));
		const env = openAiEnv(host);
		const read = (numPredict: number) =>
			converseWithLocalModel({ ...CONVERSATION, numPredict }, env);
		expect(await read(64)).toEqual({ unavailable: true, failureCode: 'response_unusable' });
		// The same answer is honest under a larger ceiling: the bound follows the tokens.
		expect(await read(400)).toMatchObject({ value: { toolCalls: [] } });
	});
});

/** Each protocol's own wording of one answer, so every case below is asked of both. */
const PROTOCOLS = [
	{
		name: 'openai-compatible',
		host: (message: { content: string | null; tool_calls?: unknown[] }, finish = 'stop') =>
			openAiHost(completion(message, finish)),
		env: openAiEnv,
		chatPath: '/v1/chat/completions',
		args: (value: string) => value as unknown
	},
	{
		name: 'ollama',
		host: (message: { content: string | null; tool_calls?: unknown[] }, finish = 'stop') =>
			fakeHost({
				'/api/version': version,
				'/api/tags': tags(),
				'/api/chat': json({ message, done: true, done_reason: finish })
			}),
		env: envFor,
		chatPath: '/api/chat',
		args: (value: string) => JSON.parse(value) as unknown
	}
];

describe.each(PROTOCOLS)(
	'a conversation with tools over $name',
	({ host, env, chatPath, args }) => {
		const ask = async (message: Parameters<typeof host>[0], finish?: string) => {
			const server = await host(message, finish);
			return converseWithLocalModel(CONVERSATION, env(server));
		};
		const UNUSABLE = { unavailable: true, failureCode: 'response_unusable' };

		it('offers the tools and hands over the call, its arguments validated', async () => {
			const server = await host({ content: null, tool_calls: [call(args(PERIOD))] });
			expect(await converseWithLocalModel(CONVERSATION, env(server))).toMatchObject({
				value: {
					text: '',
					toolCalls: [
						{ id: 'chatcmpl-tool-1', name: 'get_totals', arguments: { period: '2026-11' } }
					]
				}
			});
			expect(JSON.parse(sent(server, chatPath)[0].body).tools).toEqual([
				{
					type: 'function',
					function: {
						name: GET_TOTALS.name,
						description: GET_TOTALS.description,
						parameters: GET_TOTALS.parameters
					}
				}
			]);
		});

		it('hands over the text of an answer without a call', async () => {
			expect(await ask({ content: ' 12.00 EUR in November. ' })).toMatchObject({
				value: { text: '12.00 EUR in November.', toolCalls: [] }
			});
		});

		it('names a call that came without an id, never twice the same', async () => {
			const tool_calls = [null, ''].map((id) => call(args(PERIOD), 'get_totals', id));
			const ids = (await ask({ content: '', tool_calls }))?.value?.toolCalls.map(({ id }) => id);
			const made = expect.stringMatching(/^call_.{36}$/);
			expect(ids).toEqual([made, made]);
		});

		it.each([
			['a tool nobody declared', [call(args(PERIOD), 'delete_everything')]],
			['arguments outside the schema', [call(args('{"period":"2026-11","userId":"someone"}'))]],
			['arguments that are not JSON', [call('{"period":')]],
			['one good call and one bad', [call(args(PERIOD)), call(args('{}'))]],
			['two calls under one id', [call(args(PERIOD)), call(args(PERIOD))]],
			['more calls than allowed', ['a', 'b', 'c'].map((id) => call(args(PERIOD), 'get_totals', id))]
		])('runs nothing for %s', async (_label, tool_calls) => {
			expect(await ask({ content: 'x', tool_calls })).toEqual(UNUSABLE);
		});

		it('refuses an answer with neither text nor call', async () => {
			expect(await ask({ content: ' ' })).toEqual(UNUSABLE);
		});

		// A cut amount reads like a true one: « 1,2 » of « 1,234 EUR ».
		it('refuses a text cut by the ceiling, although it can be read', async () => {
			expect(await ask({ content: 'You spent 1,2' }, 'length')).toEqual({
				unavailable: true,
				failureCode: 'response_truncated'
			});
		});

		// Only an ending that says « finished » is one: these may have cut the text as well.
		it.each(['content_filter', 'abort', ''])(
			'refuses a text that ended with « %s »',
			async (finish) => {
				expect(await ask({ content: 'You spent 1,2' }, finish)).toEqual(UNUSABLE);
			}
		);

		it.each([NaN, -1])('throws on %d allowed calls, before any request', async (maxToolCalls) => {
			const server = await host({ content: 'ok' });
			await expect(
				converseWithLocalModel({ ...CONVERSATION, maxToolCalls }, env(server))
			).rejects.toThrow(/maxToolCalls/);
			expect(server.requests).toEqual([]);
		});

		it('sends the results back tied to their call', async () => {
			const server = await host({ content: 'ok' });
			const asked = { id: 'c1', name: 'get_totals', arguments: { period: '2026-11' } };
			await converseWithLocalModel(
				{
					...CONVERSATION,
					messages: [
						{ role: 'system', content: 's' },
						...CONVERSATION.messages,
						{ role: 'assistant', content: '', toolCalls: [asked] },
						{ role: 'tool', callId: 'c1', name: 'get_totals', content: '{"total":"12.00"}' }
					]
				},
				env(server)
			);
			const [, , assistant, tool] = JSON.parse(sent(server, chatPath)[0].body).messages;
			if (chatPath === '/api/chat') {
				expect(assistant.tool_calls).toEqual([
					{ function: { name: 'get_totals', arguments: { period: '2026-11' } } }
				]);
				expect(tool).toEqual({
					role: 'tool',
					content: '{"total":"12.00"}',
					tool_name: 'get_totals'
				});
			} else {
				expect(assistant.tool_calls).toEqual([
					{
						id: 'c1',
						type: 'function',
						function: { name: 'get_totals', arguments: '{"period":"2026-11"}' }
					}
				]);
				expect(tool).toEqual({ role: 'tool', content: '{"total":"12.00"}', tool_call_id: 'c1' });
			}
		});

		it('answers null while the connection is off', async () => {
			const server = await host({ content: 'ok' });
			const off = { ...env(server), LLM_ENABLED: 'false' };
			expect(await converseWithLocalModel(CONVERSATION, off)).toBeNull();
			expect(server.requests).toEqual([]);
		});

		it.each([0, -1, 1.5, Infinity])(
			'throws on a ceiling of %d tokens, before any request',
			async (numPredict) => {
				const server = await host({ content: 'ok' });
				await expect(
					converseWithLocalModel({ ...CONVERSATION, numPredict }, env(server))
				).rejects.toThrow(/whole number of tokens/);
				expect(server.requests).toEqual([]);
			}
		);
	}
);

// Ollama answers 400 for a model without tool support. It used to read as a stopped server.
it('reads a 400 from Ollama as a refused request', async () => {
	const host = await fakeHost({
		'/api/version': version,
		'/api/tags': tags(),
		'/api/chat': json({ error: `${MODEL} does not support tools` }, 400)
	});
	expect(await converseWithLocalModel(CONVERSATION, envFor(host))).toEqual({
		unavailable: true,
		failureCode: 'request_refused',
		notCharged: true
	});
});

describe('what a generation cost', () => {
	const message = { content: 'ok' };
	const openAi = async (given: unknown, wrote: unknown) =>
		openAiEnv(
			await openAiHost(
				json({
					choices: [{ finish_reason: 'stop', message }],
					usage: { prompt_tokens: given, completion_tokens: wrote }
				})
			)
		);
	const ollama = async (given: unknown, wrote: unknown) =>
		envFor(
			await fakeHost({
				'/api/version': version,
				'/api/tags': tags(),
				'/api/chat': json({
					message,
					done_reason: 'stop',
					prompt_eval_count: given,
					eval_count: wrote
				})
			})
		);

	it.each([
		['openai-compatible', openAi],
		['ollama', ollama]
	])('is what the server counted over %s, and 0 for what is no count', async (_, server) => {
		const cost = async (given: unknown, wrote: unknown) =>
			converseWithLocalModel(CONVERSATION, await server(given, wrote));
		expect(await cost(15, 9)).toMatchObject({
			value: { usage: { promptTokens: 15, outputTokens: 9 } }
		});
		expect(await cost('many', -1)).toMatchObject({
			value: { usage: { promptTokens: 0, outputTokens: 0 } }
		});
	});
});

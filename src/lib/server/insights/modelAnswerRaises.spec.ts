import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { embedLocalModel, requestLocalModel } from './local-llm';
import {
	DIGEST,
	MODEL,
	chat,
	closeFakeHosts,
	envFor,
	fakeHost,
	goJson,
	tags,
	version,
	type Route
} from './fakeModelHost.fixture';

// Not halted (#986): the halt's own cases are `ai/inferenceHalt.db-smoke.ts`.
vi.mock('$lib/server/db', () => ({
	prisma: { inferenceHalt: { findUnique: async () => null } }
}));

/**
 * #1610: an answer that makes the validator RAISE is still an answer that could not be read.
 *
 * Zod 4's length checks (`.min`, `.max`, `.length`) still run after the type check failed when the
 * value has a `length` (#1608). `JSON.parse` builds `{"length":{"toString":1,"valueOf":1}}`, whose
 * own `toString` and `valueOf` shadow the callable ones, so `length <= maximum` raises `TypeError:
 * Cannot convert object to primitive value` out of `safeParse`. Before the fix that raise reached
 * the shared door's catch and came out as the transport fallback, `unreachable`, whose advice
 * (« check that it is running ») points at a host that answered.
 *
 * On a real socket, so the hostile value travels the same `JSON.parse` the host's answer does.
 */

afterEach(closeFakeHosts);

const HOSTILE = { length: { toString: 1, valueOf: 1 } };

function chatHost(content: unknown) {
	return fakeHost({
		'/api/version': version,
		'/api/tags': tags(),
		'/api/chat': chat(JSON.stringify(content))
	});
}

function request<T>(schema: z.ZodType<T>) {
	// The format bounds the read only; the schema is what decides, and is what is under test.
	return {
		prompt: 'p',
		format: { type: 'object', properties: { text: { type: 'string', maxLength: 200 } } },
		schema,
		numPredict: 64
	};
}

const refused = { unavailable: true, failureCode: 'response_unusable' };

describe('a model answer the validator raises on is refused as unusable (#1610)', () => {
	// The measured shape: a bounded string field. Red before the fix with `unreachable`.
	it('refuses the hostile value in a bounded string field', async () => {
		const host = await chatHost({ text: HOSTILE });
		const result = await requestLocalModel(
			request(z.object({ text: z.string().max(40) })),
			envFor(host)
		);
		expect(result).toStrictEqual(refused);
	});

	// Nested one level down: the raise comes from wherever the bounded field sits, not only the root.
	it('refuses the hostile value in a bounded string inside an array', async () => {
		const host = await chatHost({ picks: [{ kind: HOSTILE }] });
		const schema = z.object({ picks: z.array(z.object({ kind: z.string().min(1) })).max(3) });
		expect(await requestLocalModel(request(schema), envFor(host))).toStrictEqual(refused);
	});

	// A bounded ARRAY field raises too in a model answer (measured: red before the fix with
	// `unreachable`), although the root array of a backup did not (#1609).
	it('refuses the hostile value in a bounded array field', async () => {
		const host = await chatHost({ picks: HOSTILE });
		const schema = z.object({ picks: z.array(z.string()).max(3) });
		expect(await requestLocalModel(request(schema), envFor(host))).toStrictEqual(refused);
	});

	// Sibling guard: an unbounded string field, which Zod refuses without raising (green before the
	// fix). It must keep the same code, so the fix does not change what an ordinary refusal earns.
	it('keeps refusing the hostile value in an unbounded string field', async () => {
		const host = await chatHost({ text: HOSTILE });
		const schema = z.object({ text: z.string() });
		expect(await requestLocalModel(request(schema), envFor(host))).toStrictEqual(refused);
	});

	// The same class one step earlier: valid JSON whose envelope is `null`. Reading `done_reason` off
	// it raised a TypeError, which reached the same catch and came out as `unreachable`.
	it('refuses a chat envelope that is JSON null', async () => {
		const host = await fakeHost({
			'/api/version': version,
			'/api/tags': tags(),
			'/api/chat': (_req, res) => {
				res.writeHead(200, { 'Content-Type': 'application/json' }).end('null');
			}
		});
		const result = await requestLocalModel(request(z.object({ text: z.string() })), envFor(host));
		expect(result).toStrictEqual(refused);
	});

	// The truncated/unusable rule holds for a raise too: cut off by the ceiling reads as truncated.
	it('names a raising answer truncated when the generation hit the ceiling', async () => {
		const host = await fakeHost({
			'/api/version': version,
			'/api/tags': tags(),
			'/api/chat': (_req, res) => {
				res.writeHead(200, { 'Content-Type': 'application/json' }).end(
					goJson({
						model: MODEL,
						message: { role: 'assistant', content: JSON.stringify({ text: HOSTILE }) },
						done_reason: 'length',
						done: true
					})
				);
			}
		});
		const result = await requestLocalModel(
			request(z.object({ text: z.string().max(40) })),
			envFor(host)
		);
		expect(result).toStrictEqual({ unavailable: true, failureCode: 'response_truncated' });
	});
});

describe('an embedding answer the validator raises on is refused as unusable (#1610)', () => {
	const embedder = { name: MODEL, digest: DIGEST };
	const embed =
		(embeddings: unknown): Route =>
		(_req, res) => {
			res
				.writeHead(200, { 'Content-Type': 'application/json' })
				.end(goJson({ model: MODEL, embeddings }));
		};

	// The embedding schema bounds both the outer list (`.length`) and each vector (`.min`, `.max`).
	it.each([
		['the list of vectors', HOSTILE, ['a', 'b']],
		['one vector', [HOSTILE], ['a']]
	])('refuses the hostile value as %s', async (_name, embeddings, texts) => {
		const host = await fakeHost({
			'/api/version': version,
			'/api/tags': tags(),
			'/api/embed': embed(embeddings)
		});
		expect(await embedLocalModel(texts, embedder, envFor(host))).toStrictEqual(refused);
	});

	it('refuses an embedding envelope that is JSON null', async () => {
		const host = await fakeHost({
			'/api/version': version,
			'/api/tags': tags(),
			'/api/embed': (_req, res) => {
				res.writeHead(200, { 'Content-Type': 'application/json' }).end('null');
			}
		});
		expect(await embedLocalModel(['a'], embedder, envFor(host))).toStrictEqual(refused);
	});
});

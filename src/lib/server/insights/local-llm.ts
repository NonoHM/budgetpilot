import { randomUUID } from 'node:crypto';
import { Ollama } from 'ollama';
import { z, type ZodType } from 'zod';
import { LOCAL_LLM_FALLBACK_CODE } from '$lib/domain/failureCodes';
import { failureCode, isTimeoutError } from '$lib/server/errors';
import { fetchWithRedirectGuard, SsrfRedirectError } from '$lib/server/net/redirectGuard';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { enterInference, isInferenceHalted } from '$lib/server/ai/inferenceHalt';
import { SETTINGS } from '$lib/server/env/settings';
import {
	DEFAULT_BASE_URL,
	getLocalBaseUrl,
	isLocalLlmEnabled,
	llmApiKey,
	llmProvider,
	MODEL_DIGEST,
	modelDigestPin
} from './modelHostConfig';
import {
	ModelHostStatusError,
	type ModelMessage,
	type ModelTool,
	type ModelToolCall,
	type ModelTurn,
	type ModelUsage,
	type RawModelAnswer
} from './modelProtocol';
import {
	openAiChatBody,
	openAiHeaders,
	openAiUrl,
	readOpenAiAnswer,
	readOpenAiModels
} from './openaiProtocol';
import type { LocalLlmFailureCode, LocalLlmResult, ModelIdentity } from './types';

/**
 * TWO BUDGETS, NOT ONE, and the split is the fix for #524 rather than a bigger number.
 *
 * One `AbortSignal.timeout` used to cover connect, model load and generation together, so the
 * single number had to be sized for the slowest of the three while being spent on the fastest. A
 * cold Ollama loads a model into VRAM before it emits anything, which took longer than the budget
 * the Docker overlay was handing us, and the abort killed the load that would have made the budget
 * sufficient. The screen then said « Assistant IA indisponible », which is the transient-sounding
 * sentence for the one state that would have resolved itself.
 *
 * Raising the single number fixes that case and makes EVERY real failure slower to report: a
 * genuinely stopped Ollama would cost the full generation budget before the card appeared. So the
 * connect leg gets its own budget, spent before any model work begins:
 *
 * - `LLM_CONNECT_TIMEOUT_MS` (2s) asks only whether something is listening and speaking HTTP. A
 *   stopped service is refused in about two seconds, which is FASTER than the ten it used to cost.
 * - `LLM_TIMEOUT_MS` (45s) then covers load and generation, and is spent only once the service has
 *   answered, which is exactly the path where waiting is the right answer.
 *
 * The measurement behind 45s is in #59, whose commit message reads "The 10s default timeout was
 * below what a cold Ollama needs just to load a model".
 */
export const LOCAL_LLM_ENV_DEFAULTS = {
	LLM_TIMEOUT_MS: SETTINGS.LLM_TIMEOUT_MS.default,
	LLM_CONNECT_TIMEOUT_MS: SETTINGS.LLM_CONNECT_TIMEOUT_MS.default
} as const;

/** The model tag this instance asks for. */
export function localLlmModel(env: NodeJS.ProcessEnv = process.env): string {
	return env.LLM_MODEL ?? SETTINGS.LLM_MODEL.default;
}

/** One shape for every giving-up path, so a code can never be omitted where `unavailable` is set. */
function unavailable(code: LocalLlmFailureCode, noWork = false): LocalLlmResult<never> {
	return {
		unavailable: true,
		failureCode: code,
		...(noWork ? { notCharged: true as const } : {})
	};
}

/**
 * The server answered on an endpoint that never touches a model (`/api/version` on Ollama,
 * `/v1/models` on the other protocol), within the connect budget. ANY HTTP status counts as reachable, deliberately: the question this leg answers is
 * whether a socket accepted us and spoke HTTP, not whether that particular path exists. Treating a
 * 404 here as unreachable would report a stopped service on an Ollama build that simply moved the
 * endpoint, which is the comfortable-direction failure AGENTS.md warns about.
 *
 * A redirect is an HTTP answer too, so it counts as reachable, and it is not followed: the model host
 * gets no redirect (`NO_REDIRECT`), so this request reaches the base URL's host and no other.
 */
async function probeLocalLlmReachable(
	baseUrl: string,
	env: NodeJS.ProcessEnv,
	signal?: AbortSignal
): Promise<boolean> {
	const budget = AbortSignal.timeout(readIntegerSetting('LLM_CONNECT_TIMEOUT_MS', env));
	const openAi = llmProvider(env) === 'openai-compatible';
	try {
		const response = await fetchWithRedirectGuard(
			openAi ? openAiUrl(baseUrl, 'models') : `${baseUrl}/api/version`,
			{
				method: 'GET',
				headers: openAi ? openAiHeaders(llmApiKey(env)) : {},
				signal: signal ? AbortSignal.any([budget, signal]) : budget
			},
			NO_REDIRECT
		);
		// Nothing here reads the body, so it is cancelled rather than bounded: zero bytes read is the
		// tightest bound, and a declared length is no reason to call a listening host unreachable.
		await response.body?.cancel();
		return true;
	} catch (caught) {
		// The guard throws on a 3xx it refuses to follow, after the host has answered it.
		return caught instanceof SsrfRedirectError;
	}
}

/**
 * The recogniser for this subsystem, in the sense `$lib/server/errors` defines: it maps a caught
 * error to a code the interface owns a sentence for, or null when it does not know.
 *
 * `cold_start` is sound HERE and would not be at the top of the function: the probe has already
 * answered by the time this runs, so a budget that expires afterwards means something IS listening
 * and is slow, which is a model load. The ordering is what makes the code true, so the probe is not
 * an optimisation that can be removed later without moving this.
 */
const recogniseLocalLlmFailure = (caught: unknown): LocalLlmFailureCode | null => {
	if (isTimeoutError(caught)) return 'cold_start';
	const status = httpStatusOf(caught);
	// A gateway whose model took too long: slow, like a budget of ours that ran out.
	if (status === 408) return 'cold_start';
	// On either protocol, a 404 on a generation means the model is not there.
	if (status === 404) return 'model_unavailable';
	// Ollama answers 503 when its own queue is full (`OLLAMA_MAX_QUEUE`; `ErrMaxQueue` maps to
	// `http.StatusServiceUnavailable` in its server). The service is up and occupied, so this is
	// `busy` rather than the fallback's « not running » (#535). 429 is the same answer elsewhere.
	if (status === 503 || status === 429) return 'busy';
	if (status === 401 || status === 403) return 'key_refused';
	if (isClientError(status)) return 'request_refused';
	return null;
};

/**
 * The HTTP status a generation was refused with, or `null`. Ollama's client throws a `ResponseError`
 * with a `status_code`, matched structurally rather than with `instanceof`, because the class is
 * internal to the package and not exported from its entry point: importing it would couple us to a
 * path outside the public surface, and the shape is the stable part.
 */
function httpStatusOf(caught: unknown): number | null {
	if (caught instanceof ModelHostStatusError) return caught.status;
	if (typeof caught !== 'object' || caught === null) return null;
	const { name, status_code: status } = caught as { name?: unknown; status_code?: unknown };
	return name === 'ResponseError' && typeof status === 'number' ? status : null;
}

function isClientError(status: number | null): boolean {
	return status !== null && status >= 400 && status < 500;
}

/**
 * The server refused before the model did any work. A 500 can come after a whole generation (#535),
 * and so can a 408.
 */
function refusedBeforeWork(caught: unknown): boolean {
	const status = httpStatusOf(caught);
	return status === 503 || (status !== 408 && isClientError(status));
}

/**
 * The connect leg alone: `null` when something answered at an allowlisted address inside the connect
 * budget, otherwise the failure. Exported so a caller holding a cache can ask it BEFORE reading the
 * cache, so a stopped model stops cached answers too (#535, spec F5).
 *
 * `requestLocalModel` runs it again, on purpose: a request may have waited in an admission room
 * since the caller's probe, and the ordering argument for `cold_start` below needs a probe that
 * answered for THIS generation.
 */
export async function probeLocalLlm(
	env: NodeJS.ProcessEnv = process.env
): Promise<LocalLlmResult<never> | null> {
	// A halted instance answers as halted rather than reachable (#986, design pass F6c): a caller
	// that serves something it kept would otherwise go on serving it while inference is halted.
	// Registered before the read, like the door, so a halt during the probe's socket counts too.
	const halt = enterInference();
	try {
		if (await isInferenceHalted()) return unavailable('halted', true);
		const reached = await probeModelHost(env, halt.signal);
		return halt.signal.aborted ? unavailable('halted', true) : reached;
	} finally {
		halt.leave();
	}
}

/** The reachability half of `probeLocalLlm`, which the door calls after its own halt read. */
async function probeModelHost(
	env: NodeJS.ProcessEnv,
	signal?: AbortSignal
): Promise<LocalLlmResult<never> | null> {
	const baseUrl = getLocalBaseUrl(env.LLM_BASE_URL ?? DEFAULT_BASE_URL, env);
	// Refused by the host allowlist, before any socket is opened. Distinct from "nothing answered":
	// no amount of waiting fixes a base URL the allowlist will not accept.
	if (!baseUrl) return unavailable('not_configured', true);
	return (await probeLocalLlmReachable(baseUrl, env, signal))
		? null
		: unavailable('unreachable', true);
}

/**
 * THE MODEL HOST GETS NO REDIRECT (#967; #215 allowed one to an allowlisted host). Ollama answers its
 * endpoints directly and never redirects, and a followed redirect breaks the one thing the model list
 * is read for: a 307 from `/api/chat` to another port of an allowlisted host carries the prompt to a
 * server whose model nobody listed, while the answer comes back under the first server's digest
 * (contradiction pass on the final code). So every request to the host refuses every 3xx, which also
 * keeps the data on the base URL's host and nowhere else on the allowlist.
 */
const NO_REDIRECT = { isRedirectTargetAllowed: () => false, upstream: 'model_host' } as const;

/** Raised by the capped reader: the model host sent more than the bound its request earned. */
class ModelHostResponseTooLarge extends Error {
	override name = 'ModelHostResponseTooLarge';
}

/**
 * THE ONE READER FOR A BODY FROM THE MODEL HOST (#967). Before it, `/api/chat` was read whole by the
 * `ollama` client's `response.json()`: a fake host answering 200 MB raised the server's memory from
 * 319 MB to 1.17 GB, and a 64 MiB answer was read to its last byte (measured in
 * `modelHostBounds.spec.ts`). `num_predict` bounds what an honest model WRITES; nothing bounded what a
 * server SENDS.
 *
 * The body handed on errors the moment it passes `maxBytes`, which cancels the socket, whatever
 * length the host declared: a check on `Content-Length` first was break-checked and changed nothing
 * observable, since the count stops a declared body at the same bound. `overflow.hit` records
 * that it happened, because the `ollama` client swallows a body error on a non-2xx status and reports
 * only the status (`checkOk`), so the error alone would read as « model not pulled » on a 404.
 *
 * Every body the app reads from the model host passes here: the model list and the generation (the
 * client's injected `fetch`). The probe reads no body and cancels it instead.
 */
async function fetchModelHost(
	url: string,
	init: RequestInit,
	maxBytes: number,
	overflow: { hit: boolean }
): Promise<Response> {
	const response = await fetchWithRedirectGuard(url, init, NO_REDIRECT);
	if (response.body === null) return response;
	let read = 0;
	const capped = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				read += chunk.byteLength;
				if (read > maxBytes) {
					overflow.hit = true;
					controller.error(
						new ModelHostResponseTooLarge(`the model host sent more than ${maxBytes} bytes`)
					);
					return;
				}
				controller.enqueue(chunk);
			}
		})
	);
	return new Response(capped, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers
	});
}

/**
 * HOW MANY BYTES AN HONEST ANSWER TO `format` CAN TAKE, derived from the schema and never a literal
 * (#967; the same rule `num_predict` was held to after #524).
 *
 * Counted in GRAMMAR CHARACTERS, then multiplied by the most bytes one of them can cost on the wire:
 *
 * - Ollama compiles `format` with llama.cpp's converter. A string of `maxLength` N is N grammar
 *   characters, and the grammar lets each be written as a `\uXXXX` escape.
 * - Ollama's Go encoder then escapes that escape's backslash (2 bytes) and writes `<`, `>`, `&` as
 *   `<` and kin (6 bytes; measured on 0.32.5). So one grammar character costs at most 7 bytes:
 *   `\uXXXX` becomes `\\uXXXX`. A raw astral character is 4.
 * - Every slot the grammar's space rule fills takes up to 22 characters: `| " " | "\n"{1,2} [ \t]{0,20}`,
 *   the only space rule in the 0.32.5 image (found in `libllama-common.so`). A slot follows `{`, `[`,
 *   `:`, `,`, every key and every value.
 *
 * Throws on a node it cannot bound (a string with neither `maxLength` nor `enum`, an array without
 * `maxItems` and `items`, an object open to extra keys, any other type), because sizing it as zero
 * refuses every answer and sizing it as infinity is no bound (F7 in the gateway design).
 */
const GRAMMAR_SPACE_CHARS = 22;
const WORST_BYTES_PER_GRAMMAR_CHAR = 7;
/**
 * The chat envelope around `message.content`: measured at 308 bytes with a 12-character model name on
 * Ollama 0.32.5 (eleven fields, all numbers, dates and fixed words). 2048 covers it six times over;
 * the model name, which Ollama echoes, is counted separately at 6 bytes per byte.
 */
const CHAT_ENVELOPE_BYTES = 2048;
/**
 * The model list is the one body whose size the request cannot derive: it grows with the models the
 * operator pulled. One entry measured 410 bytes on 0.32.5, so 1 MiB lists about 2500 models.
 */
export const MODEL_LIST_MAX_BYTES = 1024 * 1024;

type JsonSchemaNode = {
	type?: unknown;
	enum?: unknown;
	maxLength?: unknown;
	maxItems?: unknown;
	items?: unknown;
	properties?: unknown;
	additionalProperties?: unknown;
};

/** A bound read from a schema is a count: Infinity never stops reading, a negative refuses all. */
function isCount(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) >= 0;
}

function maxGrammarChars(node: JsonSchemaNode): number {
	const space = GRAMMAR_SPACE_CHARS;
	if (node.type === 'string') {
		if (Array.isArray(node.enum)) {
			if (node.enum.length === 0) throw new Error('answerByteBound: an enum with no member');
			return Math.max(...node.enum.map((member) => JSON.stringify(member).length)) + space;
		}
		if (!isCount(node.maxLength)) {
			throw new Error('answerByteBound: a string node needs maxLength or enum');
		}
		return node.maxLength + 2 + space;
	}
	if (node.type === 'array') {
		if (!isCount(node.maxItems) || typeof node.items !== 'object' || !node.items) {
			throw new Error('answerByteBound: an array node needs maxItems and items');
		}
		const item = maxGrammarChars(node.items as JsonSchemaNode);
		// `[` space, the items with `,` space between them, `]` space.
		return (
			1 + space + node.maxItems * item + Math.max(0, node.maxItems - 1) * (1 + space) + 1 + space
		);
	}
	if (node.type === 'object') {
		if (node.additionalProperties !== undefined && node.additionalProperties !== false) {
			throw new Error('answerByteBound: an object node open to extra keys has no bound');
		}
		// llama.cpp closes an object only when it names `properties` or `additionalProperties`: a
		// bare `{type: 'object'}` compiles to its generic rule, which admits any object.
		if (node.properties === undefined && node.additionalProperties !== false) {
			throw new Error('answerByteBound: an object node with no properties admits any object');
		}
		const entries = Object.entries((node.properties ?? {}) as Record<string, JsonSchemaNode>);
		// Each `"key"` space `:` space value; `,` space between entries; `{` space and `}` space around.
		const body = entries.reduce(
			(total, [key, value]) =>
				total + JSON.stringify(key).length + space + 1 + space + maxGrammarChars(value),
			0
		);
		return 1 + space + body + Math.max(0, entries.length - 1) * (1 + space) + 1 + space;
	}
	throw new Error(`answerByteBound: cannot bound a ${JSON.stringify(node.type)} node`);
}

function answerByteBound(format: Record<string, unknown>, model: string): number {
	return (
		maxGrammarChars(format) * WORST_BYTES_PER_GRAMMAR_CHAR +
		CHAT_ENVELOPE_BYTES +
		Buffer.byteLength(model) * 6
	);
}

/**
 * How many bytes `numPredict` tokens can take, for an answer with no schema to measure, and for the
 * OpenAI-compatible protocol, whose grammars do not share Ollama's space rule. Generous by design: it
 * stops a server that sends without end, and never cuts an honest answer.
 *
 * - One token is at most `MAX_CHARS_PER_TOKEN` characters: the longest entries of the vocabularies
 *   measured (Qwen3) are runs of 128 spaces.
 * - One character costs at most `WORST_BYTES_PER_GRAMMAR_CHAR`, counted above, tool arguments written
 *   as JSON inside a string included.
 */
const MAX_CHARS_PER_TOKEN = 128;

function tokenByteBound(numPredict: number, model: string): number {
	if (!Number.isSafeInteger(numPredict) || numPredict < 1) {
		throw new Error('tokenByteBound: numPredict must be a whole number of tokens, 1 or more');
	}
	return (
		numPredict * MAX_CHARS_PER_TOKEN * WORST_BYTES_PER_GRAMMAR_CHAR +
		CHAT_ENVELOPE_BYTES +
		Buffer.byteLength(model) * 6
	);
}

/**
 * A model name as Ollama reads it, so the configured name and the listed one compare as Ollama
 * compares them: the default registry and the `library` namespace dropped (as `ollama list` prints
 * them), `:latest` added when the LAST path segment carries no tag (a registry port is not a tag),
 * and case folded (Ollama's own name equality ignores case).
 */
function ollamaShortName(name: string): string {
	const tagged = name.slice(name.lastIndexOf('/') + 1).includes(':') ? name : `${name}:latest`;
	return tagged
		.replace(/^registry\.ollama\.ai\//i, '')
		.replace(/^library\//i, '')
		.toLowerCase();
}

const modelListSchema = z.object({
	models: z.array(
		z.object({
			name: z.string(),
			model: z.string().optional(),
			digest: z.string(),
			remote_host: z.string().optional(),
			remote_model: z.string().optional(),
			details: z.object({ format: z.string().optional() }).optional()
		})
	)
});

/** One bounded read of the host's model list, as text, or why it cannot be read. */
async function readModelList(
	url: string,
	headers: Record<string, string>,
	env: NodeJS.ProcessEnv,
	signal: AbortSignal | undefined
): Promise<{ status: number; text: string } | LocalLlmFailureCode> {
	const budget = AbortSignal.timeout(readIntegerSetting('LLM_CONNECT_TIMEOUT_MS', env));
	const overflow = { hit: false };
	try {
		const response = await fetchModelHost(
			url,
			{ method: 'GET', headers, signal: signal ? AbortSignal.any([budget, signal]) : budget },
			MODEL_LIST_MAX_BYTES,
			overflow
		);
		return { status: response.status, text: await response.text() };
	} catch (caught) {
		// Over the bound, or a redirect where the list should be, is an answer that is not a list;
		// anything else (the budget, a reset) is the host not answering, as the probe reads it.
		return overflow.hit || caught instanceof SsrfRedirectError
			? 'model_unidentified'
			: 'unreachable';
	}
}

/**
 * Which model would answer, by the protocol in use. The OpenAI-compatible list names models and no
 * weights, so its digest is `null`: what is checked there is that the model is listed at all.
 */
async function readModelIdentity(
	baseUrl: string,
	model: string,
	env: NodeJS.ProcessEnv,
	signal: AbortSignal | undefined
): Promise<ModelIdentity | LocalLlmFailureCode> {
	if (llmProvider(env) !== 'openai-compatible') {
		return readOllamaIdentity(baseUrl, model, env, signal);
	}
	const list = await readModelList(
		openAiUrl(baseUrl, 'models'),
		openAiHeaders(llmApiKey(env)),
		env,
		signal
	);
	if (typeof list === 'string') return list;
	return readOpenAiModels(list.status, list.text, model) ?? { digest: null, format: '' };
}

/**
 * Which model would answer, read from `/api/tags` (the only Ollama endpoint carrying a digest;
 * `/api/show` carries none, measured on 0.32.5). A failure code when it cannot be known. Within the
 * CONNECT budget, because listing loads no model: a list that never comes is a host not answering.
 */
async function readOllamaIdentity(
	baseUrl: string,
	model: string,
	env: NodeJS.ProcessEnv,
	signal: AbortSignal | undefined
): Promise<ModelIdentity | LocalLlmFailureCode> {
	const list = await readModelList(`${baseUrl}/api/tags`, {}, env, signal);
	if (typeof list === 'string') return list;
	const { status, text } = list;
	if (status < 200 || status > 299) return 'model_unidentified';
	let parsed: ReturnType<typeof modelListSchema.safeParse>;
	try {
		parsed = modelListSchema.safeParse(JSON.parse(text));
	} catch {
		return 'model_unidentified';
	}
	if (!parsed.success) return 'model_unidentified';
	const listed = parsed.data;
	const wanted = ollamaShortName(model);
	const entry = listed.models.find(
		(candidate) =>
			ollamaShortName(candidate.name) === wanted ||
			(candidate.model !== undefined && ollamaShortName(candidate.model) === wanted)
	);
	if (!entry) return 'model_unavailable';
	// An Ollama `-cloud` tag: listed here, generated on ollama.com (measured on 0.32.5). The prompt
	// would leave for a host no allowlist names.
	if (entry.remote_host || entry.remote_model) return 'model_remote';
	if (!MODEL_DIGEST.test(entry.digest)) return 'model_unidentified';
	return { digest: entry.digest, format: entry.details?.format ?? '' };
}

/** One generation: what the caller asks, and the two things that bound what may come back. */
export interface LocalModelRequest<T> {
	prompt: string;
	/**
	 * The answer's JSON schema, sent as Ollama's `format`, which compiles it into a grammar. Bounds an
	 * honest model only: `schema` below is what decides, because a hostile one follows no grammar.
	 */
	format: Record<string, unknown>;
	/** Validates the parsed answer; anything it refuses is `response_unusable` or `_truncated`. */
	schema: ZodType<T>;
	/**
	 * The generation ceiling, sent as `num_predict`. DERIVED by the caller from the largest answer its
	 * schema admits, never a literal: a literal 512 outlived the schema it was sized for and cut every
	 * full answer short (#524).
	 */
	numPredict: number;
}

/**
 * THE MODEL CALL, with no caller in 1.3 (decision record #1009): the dashboard advice that used it
 * was removed (#1010), and the connection is kept as a library for the next feature to name one.
 *
 * `signal` is the caller's: a newer request, an opt-out, or a closed tab (#535). It joins the
 * generation budget rather than replacing it, so either one ends the fetch, and Ollama stops
 * generating when the connection closes. An abort from it reads as `cold_start` here, because
 * `isTimeoutError` accepts `AbortError`; a caller checks its own signal BEFORE reading the result
 * for exactly that reason.
 */
export async function requestLocalModel<T>(
	request: LocalModelRequest<T>,
	env: NodeJS.ProcessEnv = process.env,
	signal?: AbortSignal
): Promise<LocalLlmResult<T> | null> {
	if (!isLocalLlmEnabled(env)) return null;

	const model = localLlmModel(env);
	// Before any socket: a format the transport cannot bound is the caller's mistake, said as a throw
	// rather than as a failure code the reader would be told to act on.
	const schemaBound = answerByteBound(request.format, model);
	const answerBound =
		llmProvider(env) === 'openai-compatible'
			? tokenByteBound(request.numPredict, model)
			: schemaBound;

	return throughModelHost(env, model, modelDigestPin(env), answerBound, signal, async (host) => {
		const answer = await askModelHost(host, {
			model,
			messages: [{ role: 'user', content: request.prompt }],
			format: request.format,
			temperature: 0.2,
			// The caller's, derived from its schema: see `LocalModelRequest.numPredict`.
			numPredict: request.numPredict
		});
		if (!answer?.content) return unreadable(answer?.truncated ?? false);
		return parseLocalLlmContent(answer.content, request.schema, answer.truncated);
	});
}

/** One turn of a conversation: everything said so far, and the tools the model may ask for. */
export interface LocalConversation {
	messages: readonly ModelMessage[];
	tools: readonly ModelTool[];
	/** More calls than this in one answer make it `response_unusable`: nothing is run. */
	maxToolCalls: number;
	/** The generation ceiling in tokens, and through it the bytes read. */
	numPredict: number;
	/** The context window the conversation needs, in tokens, where the protocol can ask for one. */
	contextTokens?: number;
}

/** What the model answered: text to show as plain text, tools to run, or both. Never neither. */
export interface LocalReply {
	text: string;
	toolCalls: ModelToolCall[];
	usage: ModelUsage;
}

/**
 * THE CONVERSATION CALL (#1995, A1), for the assistant (`assistant/answer.ts`): tools go out, text or tool calls come back,
 * on both protocols and through the same door as the call above. The app runs the tools. This only
 * says which ones were asked for, once each name is one the caller declared and each set of
 * arguments passed that tool's schema (AISVS 1.0 C7.1.1).
 *
 * ONE CUT ANSWER IS REFUSED WHOLE, unlike a schema answer (half 2 of the rule beside `unreadable`):
 * nothing says free text is complete, and « 1,2 » cut from « 1,234 EUR » is a false amount that reads
 * like a true one.
 */
export async function converseWithLocalModel(
	conversation: LocalConversation,
	env: NodeJS.ProcessEnv = process.env,
	signal?: AbortSignal
): Promise<LocalLlmResult<LocalReply> | null> {
	if (!isLocalLlmEnabled(env)) return null;

	const model = localLlmModel(env);
	const bound = tokenByteBound(conversation.numPredict, model);
	if (!isCount(conversation.maxToolCalls)) {
		throw new Error('converseWithLocalModel: maxToolCalls must be a whole number');
	}

	return throughModelHost(env, model, modelDigestPin(env), bound, signal, async (host) => {
		const answer = await askModelHost(host, {
			model,
			messages: conversation.messages,
			tools: conversation.tools,
			temperature: 0,
			numPredict: conversation.numPredict,
			contextTokens: conversation.contextTokens
		});
		if (!answer?.finished) return unreadable(answer?.truncated ?? false);
		if (answer.toolCalls.length > conversation.maxToolCalls) return unreadable(false);

		const toolCalls: ModelToolCall[] = [];
		for (const raw of answer.toolCalls) {
			const call = readToolCall(raw, conversation.tools);
			if (!call) return unreadable(false);
			toolCalls.push(call);
		}
		// Two calls under one id would let a result be read as the other's: a true figure, misplaced.
		if (new Set(toolCalls.map(({ id }) => id)).size < toolCalls.length) return unreadable(false);
		const text = answer.content.trim();
		const usage = {
			promptTokens: countOr0(answer.usage?.promptTokens),
			outputTokens: countOr0(answer.usage?.outputTokens)
		};
		return text || toolCalls.length > 0 ? { value: { text, toolCalls, usage } } : unreadable(false);
	});
}

const countOr0 = (value: unknown): number => (isCount(value) ? value : 0);

const TOOL_CALL_ID_MAX_CHARS = 200;

/** One tool call, or `null` when its name is not declared or its arguments are not the tool's. */
function readToolCall(
	raw: RawModelAnswer['toolCalls'][number],
	tools: readonly ModelTool[]
): ModelToolCall | null {
	const tool = tools.find((candidate) => candidate.name === raw.name);
	if (!tool) return null;
	let given = raw.arguments;
	// The OpenAI-compatible protocol writes the arguments as JSON inside a string, Ollama as an object.
	if (typeof given === 'string') {
		try {
			given = JSON.parse(given);
		} catch {
			return null;
		}
	}
	const parsed = readAnswer(tool.schema, given);
	if (!parsed.success) return null;
	const named =
		typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= TOOL_CALL_ID_MAX_CHARS;
	return {
		id: named ? (raw.id as string) : `call_${randomUUID()}`,
		name: tool.name,
		arguments: parsed.data
	};
}

/** One generation in the protocol in use. `null` when what came back is not an answer at all. */
function askModelHost(host: ModelHost, turn: ModelTurn): Promise<RawModelAnswer | null> {
	return host.openAi ? askOpenAi(host, turn) : askOllama(host, turn);
}

async function askOpenAi(host: ModelHost, turn: ModelTurn): Promise<RawModelAnswer | null> {
	const response = await host.fetch(openAiUrl(host.baseUrl, 'chat/completions'), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(openAiChatBody(turn))
	});
	if (!response.ok) {
		// The body can quote the question, so it is dropped unread.
		await response.body?.cancel();
		throw new ModelHostStatusError(response.status);
	}
	return readOpenAiAnswer(await response.text());
}

async function askOllama(host: ModelHost, turn: ModelTurn): Promise<RawModelAnswer | null> {
	const response = await ollamaClient(host).chat({
		model: turn.model,
		messages: turn.messages.map((message) => {
			if (message.role === 'tool') {
				return { role: 'tool', content: message.content, tool_name: message.name };
			}
			if (message.role === 'assistant' && message.toolCalls?.length) {
				return {
					role: 'assistant',
					content: message.content,
					tool_calls: message.toolCalls.map((call) => ({
						function: {
							name: call.name,
							arguments: call.arguments as Record<string, unknown>
						}
					}))
				};
			}
			return { role: message.role, content: message.content };
		}),
		...(turn.format && { format: turn.format }),
		...(turn.tools?.length && {
			tools: turn.tools.map(({ name, description, parameters }) => ({
				type: 'function',
				function: { name, description, parameters }
			}))
		}),
		// UNCONDITIONAL, and the absence of a capability gate is the decision rather than the
		// shortcut. A reasoning model spends its reasoning tokens out of the same `num_predict`
		// budget as the answer, so the ceiling below can be correctly sized for the schema and
		// still leave nothing for the JSON. Measured in #527 on qwen3.5:4b-q8_0 over a prompt built
		// from this module's own builders: without this field, `done_reason: length`, 1060 tokens
		// and ZERO characters of content; with it, `stop`, 282 tokens and complete French JSON.
		// So on a model that reasons this is not an optimisation, it is the only measured
		// configuration in which an answer arrives at all.
		//
		// Sent to every model because a model with no thinking capability accepts it and generates
		// normally, measured on qwen2.5:0.5b and ministral-3:3b: HTTP 200, no error field. A gate
		// is therefore available and buys nothing, at the cost of a request per generation and a
		// second thing to keep true. Where it would read from was checked against a running server
		// rather than against the client's types, because the two disagree: Ollama 0.32.5 returns
		// `capabilities` per model on `/api/tags`, carrying `thinking` for qwen3.5:4b-q8_0 and not
		// for qwen2.5:0.5b, while `ollama@0.6.3` declares that field only on `ShowResponse`. So the
		// endpoint sends something the typed client cannot see, and reading the `.d.ts` alone gives
		// the wrong answer about whether the gate is even buildable.
		//
		// It does NOT replace the ceiling. A model that ignores `think` reasons anyway, and no
		// model measured here ignores it, so that branch is untested rather than handled.
		think: false,
		options: {
			temperature: turn.temperature,
			num_predict: turn.numPredict,
			...(turn.contextTokens !== undefined && { num_ctx: turn.contextTokens })
		},
		// A CONVERSATION TOO LONG IS REFUSED, NOT CUT. Without this Ollama drops the OLDEST messages
		// until the rest fits and answers 200 (measured on 0.40.26: a secret given in the first turn was
		// gone), so the question or a tool's figures could be missing from an answer that looks whole.
		// With it: HTTP 400, `request_refused`. The server reads the field; the client's type lacks it.
		...({ truncate: false } as object)
	});
	// `done_reason` has always been on this response and nothing read it. It is the one field that
	// separates "the ceiling cut the answer off" from "the model produced something unreadable",
	// which are the same broken JSON string and opposite advice to the person reading the card.
	// `?.` on the envelope too, whatever its type says: a host answering JSON `null` would
	// otherwise raise here and come out as `unreachable` (#1610).
	const message = response?.message;
	const calls: unknown = message?.tool_calls;
	return {
		content: typeof message?.content === 'string' ? message.content : '',
		toolCalls: Array.isArray(calls)
			? calls.map((call) => ({
					id: call?.id,
					name: call?.function?.name,
					arguments: call?.function?.arguments
				}))
			: [],
		truncated: response?.done_reason === 'length',
		finished: response?.done_reason === 'stop',
		usage: { promptTokens: response?.prompt_eval_count, outputTokens: response?.eval_count }
	};
}

/** The Ollama client, whose every request goes through the door's own bounded fetch. */
function ollamaClient(host: ModelHost): Ollama {
	return new Ollama({
		host: host.baseUrl,
		fetch: (input, init) =>
			host.fetch(
				typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
				init ?? {}
			)
	});
}

/**
 * THE EMBEDDING READER (#1015, B3): one vector per text, through Ollama's `/api/embed`, with no
 * caller in the application. Defined here, beside the chat call, rather than under `ai/` as the
 * issue drafted it, because the guards it must share are this module's and the model door
 * (`eslint.config.js`) admits importers of this module by name: a second module would either copy
 * them or export them past the door.
 *
 * The same door as the chat call, by construction rather than by copy: `throughModelHost` holds the
 * host allowlist, the kill switch, the no-redirect capped reader and the digest read before and
 * after. One difference, deliberate: the pin is REQUIRED here, because the embedding model is not
 * `LLM_MODEL` and no setting names it yet; the caller passes the weights it measured.
 *
 * Bounded before any socket: at most `EMBED_MAX_TEXTS` texts of `EMBED_MAX_TEXT_CHARS` characters
 * (a normalised label or a header, never a row), refused by a throw because exceeding them is the
 * caller's mistake. Ollama only: the other protocol lists no digest, so the required pin refuses it
 * as `model_unidentified`. The answer is refused unless it holds exactly one finite vector per text, all
 * of one width no wider than `EMBED_MAX_DIMENSIONS`.
 */
export const EMBED_MAX_TEXTS = 64;
export const EMBED_MAX_TEXT_CHARS = 256;
/** qwen3-embedding:8b answers 4096, the widest embedding model the Ollama library lists. */
export const EMBED_MAX_DIMENSIONS = 4096;
/** Go writes a float32 in at most 15 characters (`-1.2345678e-38`); 24 leaves room, plus a comma. */
const WORST_BYTES_PER_EMBED_NUMBER = 25;
/** The envelope around `embeddings`: model, three durations and a count, like the chat one. */
const EMBED_ENVELOPE_BYTES = 2048;

export interface EmbedModel {
	/** The Ollama tag, such as `nomic-embed-text:latest`. */
	name: string;
	/** The 64-hex digest `/api/tags` lists for it. Required: an embedder runs pinned or not at all. */
	digest: string;
}

export async function embedLocalModel(
	texts: readonly string[],
	embedder: EmbedModel,
	env: NodeJS.ProcessEnv = process.env,
	signal?: AbortSignal
): Promise<LocalLlmResult<number[][]> | null> {
	if (!isLocalLlmEnabled(env)) return null;
	if (texts.length === 0 || texts.length > EMBED_MAX_TEXTS) {
		throw new Error(`embedLocalModel: between 1 and ${EMBED_MAX_TEXTS} texts per call`);
	}
	if (texts.some((text) => text.length === 0 || text.length > EMBED_MAX_TEXT_CHARS)) {
		throw new Error(`embedLocalModel: each text holds 1 to ${EMBED_MAX_TEXT_CHARS} characters`);
	}
	if (!MODEL_DIGEST.test(embedder.digest)) {
		throw new Error('embedLocalModel: the embedder digest must be 64 lowercase hexadecimal');
	}
	const answerBound =
		texts.length * EMBED_MAX_DIMENSIONS * WORST_BYTES_PER_EMBED_NUMBER +
		EMBED_ENVELOPE_BYTES +
		Buffer.byteLength(embedder.name) * 6;
	const answer = embedAnswerSchema(texts.length);

	return throughModelHost(
		env,
		embedder.name,
		embedder.digest,
		answerBound,
		signal,
		async (host) => {
			// `truncate: false`: a text the model cannot hold is an error, never a vector of its prefix.
			const response = await ollamaClient(host).embed({
				model: embedder.name,
				input: [...texts],
				truncate: false
			});
			// `?.`: a JSON `null` envelope is an unusable answer, not a dropped connection (#1610).
			const parsed = readAnswer(answer, response?.embeddings);
			return parsed.success ? { value: parsed.data } : unavailable('response_unusable');
		}
	);
}

function embedAnswerSchema(count: number) {
	return z
		.array(z.array(z.number().finite()).min(1).max(EMBED_MAX_DIMENSIONS))
		.length(count)
		.refine((vectors) => vectors.every((vector) => vector.length === vectors[0].length), {
			message: 'every vector has the same width'
		});
}

/** The host a generation may use: its address, and the only way to reach it. */
interface ModelHost {
	baseUrl: string;
	openAi: boolean;
	fetch: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * THE DOOR EVERY CALL GOES THROUGH: everything between « may this run » and « these weights
 * answered », so the chat calls and the embedding reader cannot come to disagree about a guard.
 * `generate` does only the call and the reading of its own answer; a failure it returns is passed
 * on, and a value is handed over only once the weights are confirmed unchanged.
 */
async function throughModelHost<T>(
	env: NodeJS.ProcessEnv,
	model: string,
	pin: string | null,
	answerBound: number,
	signal: AbortSignal | undefined,
	generate: (
		host: ModelHost
	) => Promise<{ value: T; unavailable?: undefined } | LocalLlmResult<never>>
): Promise<LocalLlmResult<T>> {
	// The kill switch (#986). Registered BEFORE the halt is read, so a halt written after this line
	// aborts this call and one written before it is read below: `ai/inferenceHalt.ts` says why the
	// two orders together leave no gap. Every early return below sits inside this try, so `leave`
	// runs for each of them.
	const halt = enterInference();
	try {
		if (await isInferenceHalted()) return unavailable('halted', true);
		const callSignal = signal ? AbortSignal.any([signal, halt.signal]) : halt.signal;

		const refused = await probeModelHost(env, callSignal);
		// After EVERY await, before reading what it answered (design pass F4): a halt aborts the
		// fetch, and the reader below would otherwise name that abort `unreachable`, whose advice
		// (« check that it is running ») is false. No generation has started, so not charged.
		if (halt.signal.aborted) return unavailable('halted', true);
		if (refused) return refused;
		// Non-null: the probe above returned null only after this same call accepted the address.
		const baseUrl = getLocalBaseUrl(env.LLM_BASE_URL ?? DEFAULT_BASE_URL, env)!;

		// Which weights would answer, before asking them anything (#967). Each refusal here is before
		// any generation, so none is charged.
		const before = await readModelIdentity(baseUrl, model, env, callSignal);
		if (halt.signal.aborted) return unavailable('halted', true);
		if (typeof before === 'string') return unavailable(before, true);
		// A pin nothing can be compared with is not a pin that matched. The boot check says it first.
		if (pin !== null && before.digest === null) return unavailable('model_unidentified', true);
		if (pin !== null && before.digest !== pin) return unavailable('model_mismatch', true);

		// Refused rather than replaced by the default (#754): `0x10` used to read as 16 ms. The boot
		// checks refuse the same values before any request reaches this.
		const timeoutMs = readIntegerSetting('LLM_TIMEOUT_MS', env);
		const overflow = { hit: false };

		const openAi = llmProvider(env) === 'openai-compatible';
		const host: ModelHost = {
			baseUrl,
			openAi,
			// Through `fetchModelHost`, which follows no redirect (#215 kept the fetch on the allowlist;
			// #967 keeps it on the base URL's host) and bounds the body read. The key joins here, so no
			// redirect carries it away and no protocol function handles it.
			fetch: (url, init) =>
				fetchModelHost(
					url,
					{
						...init,
						...(openAi && {
							headers: { ...(init.headers as object), ...openAiHeaders(llmApiKey(env)) }
						}),
						signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), callSignal])
					},
					answerBound,
					overflow
				)
		};

		try {
			const generated = await generate(host);
			// A halt landing after the body was read and before the client resolved aborts nothing,
			// and the checks below would name the answer instead (code pass, item 4). Charged: the
			// generation ran. No deterministic test reaches that window; the line is kept because it
			// is real, not because a break reddens.
			if (halt.signal.aborted) return unavailable('halted');
			if (generated.unavailable) return generated;
			// Confirmed AFTER the answer, because a pull finishing between the first read and the
			// generation runs other weights under the first read's record. The generation ran, so charged.
			// Not on the other protocol: its list holds nothing that a swap would change.
			if (before.digest === null) return { value: generated.value, model: before };
			const after = await readModelIdentity(baseUrl, model, env, callSignal);
			// Charged: the generation ran. C9.6.1's « outputs » is why a complete answer is still not
			// handed over. A halt landing during this read is caught here; one landing just after the
			// chat answered is caught by the check right after it.
			if (halt.signal.aborted) return unavailable('halted');
			if (typeof after === 'string') return unavailable(after);
			if (after.digest !== before.digest) return unavailable('model_mismatch');
			return { value: generated.value, model: before };
		} catch (caught) {
			// First: the halt's abort reaches the client as an AbortError, which the codes below would
			// read as a dropped connection. Charged: the generation had been sent.
			if (halt.signal.aborted) return unavailable('halted');
			// Before the status: the client reports a body error on a non-2xx answer as that status alone.
			if (overflow.hit) return unavailable('response_unusable');
			// `unreachable` is the fallback rather than a catch-all sentence: the probe answered, so
			// anything unrecognised here is the connection having failed since, which is the honest
			// reading and the one whose advice ("check that it is running") stays true.
			// No work done only where it is KNOWN (a 4xx, or a 503 before generating); the catch-all is not,
			// because a 500 or a reset can arrive after the GPU did the whole generation (#535).
			return unavailable(
				failureCode(caught, recogniseLocalLlmFailure, LOCAL_LLM_FALLBACK_CODE),
				refusedBeforeWork(caught)
			);
		}
	} finally {
		halt.leave();
	}
}

/**
 * The single place the truncated/unusable rule is expressed, so the three call sites cannot come to
 * disagree about which code an unreadable answer earns.
 *
 * THE RULE HAS TWO HALVES AND ONLY ONE OF THEM IS A FUNCTION, so both are stated here rather than
 * one here and one wherever it happens to be executed.
 *
 * 1. An answer that could NOT be read earns `response_truncated` when `done_reason` was `length`,
 *    and `response_unusable` otherwise. That is this function.
 * 2. An answer that COULD be read is KEPT, whatever stopped the generation. That is the accept path
 *    at the end of `parseLocalLlmContent`, and it is implemented as the ABSENCE of a branch, which
 *    is exactly why it is written down here: there is no line at that site for a reader to find.
 *
 * Half 2 is a decision and not an oversight. `done_reason` says how generation ENDED; the schema
 * says whether what arrived IS an answer, and those are different questions. Refusing a
 * schema-valid answer because of how it stopped would discard a good result to honour a symptom,
 * and would show the reader « le modèle a manqué de place … le conseil n'a pas pu être lu » over
 * advice that could be read perfectly well.
 *
 * Pinned by a test, because nothing checks a comment. The existing pair in `local-llm.spec.ts`
 * varies `done_reason` over the SAME broken content, so it separates the two CODES and is blind to
 * half 2 entirely; the third case, `length` over VALID content, is the only one that can see it.
 * Recorded at #531.
 */
function unreadable(truncated: boolean): LocalLlmResult<never> {
	return unavailable(truncated ? 'response_truncated' : 'response_unusable');
}

/**
 * The two answer readers' one call into their schema: `safeParse`, but it REFUSES where Zod raises
 * (#1610). Zod 4's length checks (`.min`, `.max`, `.length`) run even after the type check
 * failed when the value has a `length`, so `{"length":{"toString":1,"valueOf":1}}`, which `JSON.parse`
 * builds, raises `Cannot convert object to primitive value` out of `safeParse` (#1608). Uncaught, the
 * raise reached `throughModelHost`'s catch and came out as `unreachable`, whose advice is false: the
 * host answered. A raise is an answer that could not be read, so it is a failed parse like any other.
 *
 * `readModelIdentity` keeps its own `try`, which already names a raise `model_unidentified`. The
 * catch is whole on purpose: a raise from a caller's own refinement, or an async refinement in this
 * sync parse, is read as an unusable answer too. Rethrowing it would not surface it either, since
 * `throughModelHost`'s catch would name it `unreachable`. Nothing is logged, so the host's answer
 * never reaches a log from here.
 */
function readAnswer<T>(
	schema: ZodType<T>,
	value: unknown
): { success: true; data: T } | { success: false } {
	try {
		return schema.safeParse(value);
	} catch {
		return { success: false };
	}
}

function parseLocalLlmContent<T>(
	content: string,
	schema: ZodType<T>,
	truncated: boolean
): { value: T; unavailable?: undefined } | LocalLlmResult<never> {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(content);
	} catch {
		// The reported shape: a 200 in 4.7 s whose JSON stops mid-object because the generation ran out
		// of tokens. Valid JSON up to the cut, and `JSON.parse` fails on the last character.
		return unreadable(truncated);
	}

	const parsed = readAnswer(schema, parsedJson);
	if (!parsed.success) return unreadable(truncated);

	// Half 2 of the rule stated beside `unreadable`: a schema-valid answer is kept whatever stopped
	// the generation, so `truncated` is deliberately not read from here on.
	return { value: parsed.data };
}

import { z } from 'zod';
import type { LocalLlmFailureCode } from '$lib/domain/failureCodes';
import type { ModelMessage, ModelTurn, RawModelAnswer } from './modelProtocol';

/**
 * THE OPENAI-COMPATIBLE PROTOCOL (#1995, A1): Chat Completions, as vLLM, llama.cpp's server and
 * others speak it. Wording and reading only. The sockets, the host allowlist, the halt and the byte
 * bounds stay in `local-llm.ts`, which both protocols go through.
 *
 * Measured on vLLM 0.29.0 and llama.cpp b13880 (2027-01-01).
 */

/** `LLM_BASE_URL` with or without its `/v1`: server documentation shows both. */
export function openAiUrl(baseUrl: string, path: 'models' | 'chat/completions'): string {
	return `${baseUrl.replace(/\/v1$/, '')}/v1/${path}`;
}

/**
 * The key goes in the one header these servers read. `null` sends none: a server started without a
 * key asks for none.
 */
export function openAiHeaders(apiKey: string | null): Record<string, string> {
	return apiKey === null ? {} : { Authorization: `Bearer ${apiKey}` };
}

const modelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

/**
 * Whether the server lists `model`, or the failure. The names compare exactly: this protocol has no
 * tags. llama.cpp answers a generation under ANY name with the one model it loaded (measured), so
 * this read is what refuses a wrong `LLM_MODEL` there.
 */
export function readOpenAiModels(
	status: number,
	text: string,
	model: string
): LocalLlmFailureCode | null {
	if (status === 401 || status === 403) return 'key_refused';
	// llama.cpp listens while it loads, and answers the list with 503 « Loading model ».
	if (status === 503) return 'cold_start';
	if (status < 200 || status > 299) return 'model_unidentified';
	let parsed: ReturnType<typeof modelsSchema.safeParse>;
	try {
		parsed = modelsSchema.safeParse(JSON.parse(text));
	} catch {
		return 'model_unidentified';
	}
	if (!parsed.success) return 'model_unidentified';
	return parsed.data.data.some((entry) => entry.id === model) ? null : 'model_unavailable';
}

function toOpenAiMessage(message: ModelMessage): Record<string, unknown> {
	if (message.role === 'tool') {
		return { role: 'tool', tool_call_id: message.callId, content: message.content };
	}
	if (message.role === 'assistant' && message.toolCalls?.length) {
		return {
			role: 'assistant',
			content: message.content,
			tool_calls: message.toolCalls.map((call) => ({
				id: call.id,
				type: 'function',
				function: { name: call.name, arguments: JSON.stringify(call.arguments) }
			}))
		};
	}
	return { role: message.role, content: message.content };
}

/** The body of one generation. */
export function openAiChatBody(turn: ModelTurn): Record<string, unknown> {
	return {
		model: turn.model,
		messages: turn.messages.map(toOpenAiMessage),
		stream: false,
		temperature: turn.temperature,
		// Not `max_completion_tokens`: LM Studio documents this name and not the newer one.
		max_tokens: turn.numPredict,
		// `think: false` in this protocol, and sent to every model for the reason given there (#527):
		// reasoning is spent from the same ceiling as the answer. Both measured servers honour it.
		reasoning_effort: 'none',
		...(turn.format && {
			response_format: {
				type: 'json_schema',
				json_schema: { name: 'answer', strict: true, schema: turn.format }
			}
		}),
		...(turn.tools?.length && {
			tools: turn.tools.map(({ name, description, parameters }) => ({
				type: 'function',
				function: { name, description, parameters }
			}))
		})
	};
}

const answerSchema = z.object({
	usage: z
		.object({ prompt_tokens: z.unknown(), completion_tokens: z.unknown() })
		.nullish()
		.catch(null),
	choices: z.array(
		z.object({
			finish_reason: z.string().nullish(),
			message: z.object({
				content: z.string().nullish(),
				tool_calls: z
					.array(
						z.object({
							id: z.unknown(),
							function: z.object({ name: z.unknown(), arguments: z.unknown() })
						})
					)
					.nullish()
			})
		})
	)
});

/** The first choice of an answer, or `null` when the body is not one. Never raises. */
export function readOpenAiAnswer(text: string): RawModelAnswer | null {
	let parsed: ReturnType<typeof answerSchema.safeParse>;
	try {
		parsed = answerSchema.safeParse(JSON.parse(text));
	} catch {
		return null;
	}
	const choice = parsed.success ? parsed.data.choices[0] : undefined;
	if (!choice) return null;
	const usage = parsed.data?.usage;
	return {
		content: choice.message.content ?? '',
		toolCalls: (choice.message.tool_calls ?? []).map((call) => ({
			id: call.id,
			name: call.function.name,
			arguments: call.function.arguments
		})),
		truncated: choice.finish_reason === 'length',
		// An allow-list: `content_filter`, vLLM's `abort` or no reason at all may have cut the text.
		finished: choice.finish_reason === 'stop' || choice.finish_reason === 'tool_calls',
		usage: { promptTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens }
	};
}

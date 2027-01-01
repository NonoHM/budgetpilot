import type { ZodType } from 'zod';

/**
 * What the app says to a model and what it reads back, in words neither protocol owns (#1995, A1).
 * `local-llm.ts` turns a `ModelTurn` into Ollama's request or the OpenAI-compatible one, so a caller
 * never learns which server answers. Types and one error class; nothing here opens a socket.
 */

/** A tool the model may ask for. The app runs it: the model only names it. */
export interface ModelTool {
	name: string;
	description: string;
	/** The JSON schema of the arguments, as the model is shown it. */
	parameters: Record<string, unknown>;
	/** What decides: arguments it refuses make the whole answer `response_unusable`. */
	schema: ZodType;
}

/** One tool the model asked for, its name declared and its arguments validated. */
export interface ModelToolCall {
	/** Ties the result to the call, unique in its answer. The server's own where it gave one. */
	id: string;
	name: string;
	arguments: unknown;
}

export type ModelMessage =
	| { role: 'system' | 'user'; content: string }
	| { role: 'assistant'; content: string; toolCalls?: readonly ModelToolCall[] }
	| { role: 'tool'; callId: string; name: string; content: string };

/** One generation, before a protocol words it. */
export interface ModelTurn {
	model: string;
	messages: readonly ModelMessage[];
	/** A JSON schema the whole answer follows. Never with `tools`. */
	format?: Record<string, unknown>;
	tools?: readonly ModelTool[];
	numPredict: number;
	temperature: number;
	/** The context window to ask for, in tokens. Ollama only: the other protocol cannot carry one. */
	contextTokens?: number;
}

/** What a generation cost, as the server counted it. Numbers only, for the log. */
export interface ModelUsage {
	promptTokens: number;
	outputTokens: number;
}

/** What a protocol read, untrusted: a tool call is whatever the server sent. */
export interface RawModelAnswer {
	content: string;
	toolCalls: { id?: unknown; name?: unknown; arguments?: unknown }[];
	/** The token ceiling ended the answer. */
	truncated: boolean;
	/** The server said the model finished on its own. False for every other ending, and for none given. */
	finished: boolean;
	/** As the server sent it, so untrusted too: anything that is no count is left out. */
	usage?: { promptTokens?: unknown; outputTokens?: unknown };
}

/** The server answered a generation with an HTTP error. Only the status is kept, never the body. */
export class ModelHostStatusError extends Error {
	override name = 'ModelHostStatusError';
	constructor(readonly status: number) {
		super(`the model host answered HTTP ${status}`);
	}
}

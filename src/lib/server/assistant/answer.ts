import { z } from 'zod';
import type { LocalLlmFailureCode } from '$lib/domain/failureCodes';
import type { Locale } from '$lib/paraglide/runtime';
import { createAdmission, type Admission, type Ticket } from '$lib/server/ai/admission';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { converseWithLocalModel, localLlmModel } from '$lib/server/insights/local-llm';
import { isLocalLlmEnabled, llmProvider } from '$lib/server/insights/modelHostConfig';
import type { ModelMessage, ModelToolCall } from '$lib/server/insights/modelProtocol';
import { logAssistantQuestion, type AssistantRun } from '$lib/server/logging/assistant';
import { refusingParse } from '$lib/server/refusingParse';
import { CardWriter, visible, type CardValue } from './card';
import type { Chart } from './chart';
import { instructions, memberLine } from './prompt';
import { checkSentence, type Segment } from './sentence';
import { createReader, isToolName, runTool, TOOLS, toolsFor, type ToolName } from './tools';

/**
 * ONE QUESTION, ANSWERED WITH THE MEMBER'S OWN DATA (#1995, A2). The one file the model door
 * (`eslint.config.js`) lets call the model. Its one caller is the route `/assistant`, which reads the
 * member's switch and consent (`access.ts`) first.
 *
 * The model chooses tools; the app runs them on the data of `userId`, hands each card over as soon as
 * it is ready, and shows the model's sentence only once every figure in it is checked.
 *
 * BOUNDED, from its turn on: one generation at a time for the whole instance and `BP_LLM_USER_HOURLY`
 * questions an hour for a member (`ai/admission.ts`), `MAX_GENERATIONS` generations and `MAX_CALLS`
 * tool calls a question, and twice `LLM_TIMEOUT_MS` for all of it, reads included. A read already begun
 * when a question stops finishes on its own, and its result is dropped. A question the model did no
 * work on is not charged, so the route bounds how often a member may try.
 *
 * NOTHING IS STORED. Sent twice, a question is answered twice and charged twice; sent again while the
 * first runs, the newer one takes its place; cut halfway, it leaves nothing behind and frees its place.
 */
export const QUESTION_MAX_CHARS = 500;
/** Questions before this one that the model is reminded of. */
export const HISTORY_MAX_TURNS = 3;
export const MAX_CALLS = 4;
/** One for each call at worst, and one to write. */
const MAX_GENERATIONS = MAX_CALLS + 1;
/** One sentence, or four tool calls. */
const ANSWER_TOKENS = 400;
/** What the instructions, the tools, four results and the answer fit in, and what was measured. */
const CONTEXT_TOKENS = 8192;
/** A digit costs a token, so this bounds a result on any model. The lists are cut far below it. */
const RESULT_MAX_CHARS = 4000;

/** Bounded before it is cleaned and after: what nobody sees in a question, the model does not read. */
const text = z
	.string()
	.max(QUESTION_MAX_CHARS)
	.transform(visible)
	.pipe(z.string().min(1).max(QUESTION_MAX_CHARS));
/**
 * What the window keeps and sends back: the questions and the calls, never a figure, a label or an
 * answer. A claim like any other, so a call is checked again before the model reads it.
 */
const historySchema = z
	.array(
		z.strictObject({
			question: text,
			calls: z.array(z.strictObject({ tool: z.string(), arguments: z.unknown() })).max(MAX_CALLS)
		})
	)
	.max(HISTORY_MAX_TURNS);
export type AssistantHistory = z.input<typeof historySchema>;

export interface AssistantQuestion {
	/** From the session, never from what was posted. */
	userId: string;
	/** `assistantEpoch(userId)`, read BEFORE the member's switch: see `Admission.acquire`. */
	epoch: number;
	question: string;
	history?: AssistantHistory;
	locale: Locale;
	/** Aborted when the member leaves. */
	signal: AbortSignal;
}

export interface AssistantCard {
	tool: ToolName;
	arguments: Record<string, unknown>;
	data: CardValue;
	/** What only the app draws. Never in a message to the model: see `chart.ts`. */
	chart?: Chart;
	/** The page to look further on. It counts as it always does: Transactions adds own transfers up. */
	href: string;
}

export type AssistantAnswer =
	| { kind: 'text'; segments: Segment[] }
	/** The sentence held something no tool gave. The cards stand on their own. */
	| { kind: 'withheld' }
	| { kind: 'failed'; code: LocalLlmFailureCode }
	/** Too long, empty, or a history the app did not write. Nothing was charged. */
	| { kind: 'invalid' }
	| { kind: 'disabled' }
	| { kind: 'busy' | 'quota_reached' | 'cancelled' };

let admission: Admission | undefined;
const admitted = () =>
	(admission ??= createAdmission({
		queueDepth: readIntegerSetting('BP_LLM_QUEUE_DEPTH'),
		hourlyQuota: readIntegerSetting('BP_LLM_USER_HOURLY'),
		now: Date.now
	}));

export const assistantEpoch = (userId: string): number => admitted().epoch(userId);
/** Stops the member's question, running or waiting: for the switch turned off and the account deleted. */
export const cancelAssistant = (userId: string): void => admitted().cancelUser(userId);

export async function answerQuestion(
	asked: AssistantQuestion,
	onCard: (card: AssistantCard) => void,
	env: NodeJS.ProcessEnv = process.env
): Promise<AssistantAnswer> {
	if (!isLocalLlmEnabled(env)) return { kind: 'disabled' };
	const question = refusingParse(text, asked.question);
	const history = refusingParse(historySchema, asked.history ?? []);
	if (!question.success || !history.success) return { kind: 'invalid' };

	const ticket = await admitted().acquire(asked.userId, asked.signal, asked.epoch);
	if (typeof ticket === 'string') return { kind: ticket };

	const run: AssistantRun = {
		outcome: 'error',
		provider: llmProvider(env) ?? 'ollama',
		model: localLlmModel(env),
		generations: 0,
		tools: [],
		promptTokens: 0,
		outputTokens: 0
	};
	try {
		const answer = await converse(
			{ ...asked, question: question.data, history: history.data },
			ticket,
			onCard,
			env,
			run
		);
		run.outcome = answer.kind === 'text' ? 'answered' : answer.kind;
		if (answer.kind === 'failed') run.failure = answer.code;
		return answer;
	} finally {
		ticket.release();
		logAssistantQuestion(run);
	}
}

type Ended =
	Extract<AssistantAnswer, { kind: 'text' | 'withheld' | 'failed' }> | { kind: 'cancelled' };

async function converse(
	asked: AssistantQuestion & { history: z.output<typeof historySchema> },
	ticket: Ticket,
	onCard: (card: AssistantCard) => void,
	env: NodeJS.ProcessEnv,
	run: AssistantRun
): Promise<Ended> {
	const budget = AbortSignal.timeout(2 * readIntegerSetting('LLM_TIMEOUT_MS', env));
	const signal = AbortSignal.any([ticket.signal, budget]);
	/** Who stopped it, asked before any result is read: an abort looks like a slow model there. */
	const stopped = (): Ended | null =>
		ticket.signal.aborted
			? { kind: 'cancelled' }
			: budget.aborted
				? { kind: 'failed', code: 'cold_start' }
				: null;

	const reader = await orStopped(
		createReader(asked.userId, asked.question, asked.locale, { signal }),
		signal
	);
	if (!reader) return stopped()!;
	const line = memberLine(asked.userId);
	// Twice: the model's own template decides which it reads first, the instructions or the tools.
	const tools = toolsFor(reader).map((tool, index) =>
		index === 0 ? { ...tool, description: `${line} ${tool.description}` } : tool
	);
	const writer = new CardWriter(reader.today);
	const messages: ModelMessage[] = [
		{
			role: 'system',
			content: `${line}\n${instructions(reader.today, reader.base, asked.locale)}`
		},
		...asked.history.flatMap((turn, index) => remembered(turn, index)),
		{ role: 'user', content: asked.question }
	];
	const results = new Map<string, string>();
	let calls = 0;

	for (let generation = 1; generation <= MAX_GENERATIONS; generation++) {
		// The last one has to write: with no tool to ask for, a model that keeps calling stops here.
		const mayCall = generation < MAX_GENERATIONS && calls < MAX_CALLS;
		const reply = await converseWithLocalModel(
			{
				messages,
				tools: mayCall ? tools : [],
				maxToolCalls: mayCall ? MAX_CALLS - calls : 0,
				numPredict: ANSWER_TOKENS,
				contextTokens: CONTEXT_TOKENS
			},
			env,
			signal
		);
		run.generations = generation;
		const halted = stopped();
		if (halted) return halted;
		// Switched off since the question came in.
		if (!reply) return { kind: 'failed', code: 'not_configured' };
		if (reply.unavailable) {
			if (generation === 1 && reply.notCharged) ticket.refund();
			return { kind: 'failed', code: reply.failureCode };
		}
		const { text: written, toolCalls, usage } = reply.value;
		run.promptTokens += usage.promptTokens;
		run.outputTokens += usage.outputTokens;

		if (toolCalls.length === 0) {
			const questions = [...asked.history.map((turn) => turn.question), asked.question];
			const segments = checkSentence(written, writer.facts, questions);
			return segments ? { kind: 'text', segments } : { kind: 'withheld' };
		}

		// What it wrote beside its calls came before any figure, so it is dropped.
		messages.push({ role: 'assistant', content: '', toolCalls });
		for (const call of toolCalls) {
			calls++;
			const key = `${call.name} ${JSON.stringify(call.arguments)}`;
			// The same call again is the same result, and no second card.
			let result = results.get(key);
			if (result === undefined) {
				const answer = await orStopped(answerCall(call, reader), signal);
				if (!answer) return stopped()!;
				if (answer.card) {
					run.tools = [...run.tools, answer.card.tool];
					// Measured apart: a figure the model was not given is no fact its answer may state.
					const isTooLong =
						new CardWriter(reader.today).write(answer.card.data).length > RESULT_MAX_CHARS;
					result = isTooLong
						? '{"error":"too long to read here: the member sees the list"}'
						: writer.write(answer.card.data);
					onCard(answer.card);
				} else {
					result = JSON.stringify({ error: answer.error });
				}
				results.set(key, result);
			}
			messages.push({ role: 'tool', callId: call.id, name: call.name, content: result });
		}
	}
	// Unreachable while the last generation has no tool: the transport refuses a call to one.
	return { kind: 'failed', code: 'response_unusable' };
}

async function answerCall(
	call: ModelToolCall,
	reader: Parameters<typeof runTool>[2]
): Promise<{ card: AssistantCard; error?: undefined } | { card?: undefined; error: string }> {
	if (!isToolName(call.name)) return { error: 'no such tool' };
	const answer = await runTool(call.name, call.arguments, reader);
	if ('error' in answer) return { error: answer.error };
	const { data, href, chart, arguments: given = {} } = answer;
	return { card: { tool: call.name, arguments: given, data, href, ...(chart && { chart }) } };
}

/** A question before this one, and what was looked up for it, without what was found. */
function remembered(
	{ question, calls }: z.output<typeof historySchema>[number],
	turn: number
): ModelMessage[] {
	const toolCalls = calls.flatMap(({ tool, arguments: given }, index): ModelToolCall[] => {
		if (!isToolName(tool)) return [];
		const checked = refusingParse<Record<string, unknown>>(TOOLS[tool].arguments, given);
		return checked.success
			? [{ id: `earlier_${turn}_${index}`, name: tool, arguments: checked.data }]
			: [];
	});
	return [
		{ role: 'user', content: question },
		...(toolCalls.length > 0
			? [
					{ role: 'assistant' as const, content: '', toolCalls },
					...toolCalls.map(({ id, name }) => ({
						role: 'tool' as const,
						callId: id,
						name,
						content: '{"shown":"The member saw it. Call the tool again for a figure."}'
					}))
				]
			: []),
		{ role: 'assistant', content: 'OK.' }
	];
}

/**
 * `work`, or `null` once the question is stopped. A database read cannot be cut short, so it finishes
 * on its own and its result is dropped: the next member's question does not wait for it.
 */
async function orStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
	if (signal.aborted) {
		work.catch(() => {});
		return null;
	}
	let stop = () => {};
	const stopped = new Promise<null>((resolve) => {
		stop = () => resolve(null);
		signal.addEventListener('abort', stop, { once: true });
	});
	try {
		return await Promise.race([work, stopped]);
	} finally {
		signal.removeEventListener('abort', stop);
		work.catch(() => {});
	}
}

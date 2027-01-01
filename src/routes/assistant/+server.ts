import { error, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { getLocale } from '$lib/paraglide/runtime';
import { refusingParse } from '$lib/server/refusingParse';
import { logServerError } from '$lib/server/api/problem';
import { createApiRateLimiter } from '$lib/server/api/rateLimit';
import { chooseAssistant, readAssistantAccess } from '$lib/server/assistant/access';
import {
	answerQuestion,
	assistantEpoch,
	type AssistantAnswer,
	type AssistantCard,
	type AssistantHistory
} from '$lib/server/assistant/answer';
import { requireUser } from '$lib/server/auth';

/** A question, three before it and their calls are under 8 KB. */
const BODY_MAX_BYTES = 32 * 1024;
/**
 * A question the model did no work on is not charged to the hour (`answer.ts`), so this bounds how
 * often a member may try, in windows of a minute. Above what anyone types, and far above one answer every few seconds.
 */
const ATTEMPTS_A_MINUTE = 12;
const attempt = createApiRateLimiter();
/** Under the 60 s a proxy such as nginx waits for the next byte, whatever the model takes. */
const KEEP_ALIVE_MS = 15_000;

const questionSchema = z.strictObject({
	question: z.string(),
	// Checked where it is read: `answerQuestion` refuses what the app did not write.
	history: z.custom<AssistantHistory>(Array.isArray).optional(),
	/** The host the earlier questions were asked under: see `POST`. */
	host: z.string().max(253).optional()
});
const choiceSchema = z.strictObject({
	use: z.enum(['on', 'off']),
	host: z.string().max(253).optional()
});

/** One line of the answer. A blank line says nothing, and only keeps the connection open. */
export type _AssistantLine =
	| { card: AssistantCard }
	| {
			answer:
				| AssistantAnswer
				| { kind: 'off' }
				| { kind: 'ask'; host: string }
				| { kind: 'too_fast'; seconds: number }
				/** A defect on this side, whose cause is in the log. */
				| { kind: 'error' };
	  };

/**
 * ONE QUESTION TO THE ASSISTANT (#1995, A3), answered line by line: each card as soon as it is ready,
 * then the answer. Nothing is stored, so a question sent twice is answered twice, and a cut connection
 * closes the request to the model.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	const user = requireUser(locals.user);
	const { question, history, host } = await readBody(request, questionSchema);
	const locale = getLocale();
	const left = new AbortController();
	const signal = AbortSignal.any([request.signal, left.signal]);

	async function answer(onCard: (card: AssistantCard) => void): Promise<_AssistantLine> {
		const seconds = attempt(user.id, ATTEMPTS_A_MINUTE);
		if (seconds !== null) return { answer: { kind: 'too_fast', seconds } };
		// Before the choice is read: see `AssistantQuestion.epoch`.
		const epoch = assistantEpoch(user.id);
		const access = await readAssistantAccess(user.id);
		if (!access) return { answer: { kind: 'disabled' } };
		if (access.state === 'off') return { answer: { kind: 'off' } };
		if (access.state === 'ask') return { answer: { kind: 'ask', host: access.host } };
		// What was asked while the AI ran somewhere else was not meant for this host, whichever tab agreed
		// to it since.
		const meant = access.host === null || host === access.host;
		return {
			answer: await answerQuestion(
				{ userId: user.id, epoch, locale, signal, question, ...(meant && history && { history }) },
				onCard
			)
		};
	}

	const encoder = new TextEncoder();
	let keepAlive: ReturnType<typeof setInterval> | undefined;
	const lines = new ReadableStream<Uint8Array>({
		async start(controller) {
			const write = (line: string) => {
				// The stream is closed to writing once its reader has left.
				if (!left.signal.aborted) controller.enqueue(encoder.encode(`${line}\n`));
			};
			keepAlive = setInterval(() => write(''), KEEP_ALIVE_MS);
			let last: _AssistantLine;
			try {
				last = await answer((card) => write(JSON.stringify({ card } satisfies _AssistantLine)));
			} catch (caught) {
				logServerError(caught);
				last = { answer: { kind: 'error' } };
			} finally {
				clearInterval(keepAlive);
			}
			write(JSON.stringify(last));
			if (!left.signal.aborted) controller.close();
		},
		cancel() {
			left.abort();
			clearInterval(keepAlive);
		}
	});
	return new Response(lines, {
		// nginx would hold the cards back until the whole answer is there.
		headers: { 'content-type': 'application/x-ndjson', 'x-accel-buffering': 'no' }
	});
};

/** The member's switch, and their agreement to a model host that is not on this machine. */
export const PUT: RequestHandler = async ({ locals, request }) => {
	const user = requireUser(locals.user);
	const kept = await chooseAssistant(user.id, await readBody(request, choiceSchema));
	// The operator changed the host since the screen named it: the screen reads it again and asks.
	return new Response(null, { status: kept ? 204 : 409 });
};

async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
	// What another site can send without asking first is never JSON.
	if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
		error(415, 'Unsupported Media Type');
	}
	// Declared, or `handleAuth` refused it; and never more than declared.
	if (!(Number(request.headers.get('content-length') ?? NaN) <= BODY_MAX_BYTES)) {
		error(413, 'Content Too Large');
	}
	const read = refusingParse(schema, await request.json().catch(() => null));
	if (!read.success) error(400, 'Bad Request');
	return read.data;
}

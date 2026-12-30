import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ASSISTANT_CLIENT } from '$lib/domain/accessTokens';
import { APP_VERSION } from '$lib/server/appVersion';
import type { ApiMethod } from '$lib/server/api/contract';
import type { Settings } from './settings';

/**
 * The only way out of the MCP server (#1636): requests to `/api/v1` of one instance, with the
 * member's own token. The API decides what the token can do; nothing here does.
 */

/** Twice this is under the minute an assistant's app usually waits: it gets to read what happened. */
const TIMEOUT_MS = 25_000;
/** About 100,000 tokens: past it, an answer pushes the rest of the conversation out. */
const MAX_ANSWER_CHARS = 400_000;

const MAY_BE_MADE =
	'The change may have been made: read the data again before sending it another time.';

/** A failure whose message is for the assistant and its member. */
export class ApiFailure extends Error {
	constructor(
		message: string,
		/** What the instance said, which can repeat a name: read as data, like any answer. */
		readonly detail?: string,
		readonly status?: number
	) {
		super(message);
	}
}

export interface ApiCall {
	method: ApiMethod;
	path: string;
	query?: Record<string, unknown>;
	body?: Record<string, unknown>;
	/** Adds one thing: it takes a key, so sending it twice adds it once. */
	adds?: boolean;
}

export interface Rights {
	scopes: readonly string[];
	changes: boolean;
}

const rightsAnswer = z.object({
	data: z.object({ scopes: z.array(z.string()), changes: z.boolean() })
});
const problemAnswer = z.object({ detail: z.string() });

export interface Answered {
	value: unknown;
	/** An addition made while the outcome of the same one was not known: it can be that one. */
	repeated: boolean;
}

/** The answer never came, so whether the request was carried out is not known. */
interface Lost {
	/** What stopped it, such as `ENOTFOUND` or a certificate, in brackets. Empty when not known. */
	lost: string;
}
/** `text` is null for an answer past the limit. */
type Answer = { status: number; location: string | null; text: string | null };

/** Read no further than the limit, whoever answers. */
async function textOf({ body }: Response): Promise<string | null> {
	const decoder = new TextDecoder();
	let text = '';
	for await (const chunk of body ?? []) {
		text += decoder.decode(chunk, { stream: true });
		if (text.length > MAX_ANSWER_CHARS) return null;
	}
	return text + decoder.decode();
}

/** Node's own name for a failure, never its message, which can hold a path. */
function codeOf(caught: unknown): string {
	const { code } = ((caught as Error).cause ?? {}) as { code?: unknown };
	return typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code) ? ` (${code})` : '';
}

export function createApi({ origin, token }: Settings, fetch: typeof globalThis.fetch) {
	const NOT_BUDGETPILOT = `${origin} did not answer as BudgetPilot. Check the address.`;

	/**
	 * The key of each addition, from before it leaves until its outcome is known: asked again
	 * meanwhile, it is still added once.
	 */
	const inDoubt = new Map<string, string>();

	async function send(
		{ method, path, query = {}, body }: ApiCall,
		key: string
	): Promise<Answer | Lost> {
		const url = new URL(path, origin);
		for (const [name, value] of Object.entries(query)) {
			if (value !== undefined) url.searchParams.set(name, String(value));
		}
		const changes = method !== 'GET';
		try {
			const response = await fetch(url, {
				method,
				headers: {
					accept: 'application/json',
					authorization: `Bearer ${token}`,
					'user-agent': `${ASSISTANT_CLIENT}/${APP_VERSION}`,
					// A DELETE too: without it SvelteKit takes it for a form and refuses it before the API.
					...(changes && { 'content-type': 'application/json' }),
					...(method === 'POST' && { 'idempotency-key': key })
				},
				body: body && JSON.stringify(body),
				// The token goes to the address its member gave, and nowhere it points to.
				redirect: 'manual',
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			const { status, headers } = response;
			// From the app or a proxy before it, and either can fail once the change is made.
			if (status >= 500) return { lost: ` (${status})` };
			return { status, location: headers.get('location'), text: await textOf(response) };
		} catch (caught) {
			return { lost: codeOf(caught) };
		}
	}

	/** With `signal`, the call its asker can cancel: nobody then reads the answer. */
	async function call(request: ApiCall, signal?: AbortSignal): Promise<Answered> {
		const reads = request.method === 'GET';
		const asked = JSON.stringify([request.path, request.body]);
		const doubted = request.adds ? inDoubt.get(asked) : undefined;
		const key = doubted ?? randomUUID();
		const settle = () => {
			if (!signal?.aborted) inDoubt.delete(asked);
		};
		if (request.adds) inDoubt.set(asked, key);
		let answer = await send(request, key);
		// Whatever the second try meets, such as a limit, it does not tell what the first one did.
		let mayBeMade = doubted ? ` ${MAY_BE_MADE}` : '';
		if ('lost' in answer && request.adds) {
			answer = await send(request, key);
			mayBeMade = ` ${MAY_BE_MADE}`;
		}
		if ('lost' in answer) {
			throw new ApiFailure(
				reads
					? `${origin} did not answer${answer.lost}. Try again in a moment.`
					: `${origin} did not answer${answer.lost}. ${MAY_BE_MADE}`
			);
		}
		const { status, location, text } = answer;
		if (status >= 300 && status < 400) {
			const target =
				location !== null && URL.canParse(location, origin) && new URL(location, origin).origin;
			throw new ApiFailure(
				`${origin} sends to another address${target ? `, ${target}` : ''}. If it is yours, set it as the address of BudgetPilot.${mayBeMade}`
			);
		}
		if (text === null) {
			throw new ApiFailure(
				reads
					? 'The answer is too long to read here. Ask for less, or open the app.'
					: `The answer is too long to read here. ${MAY_BE_MADE}`
			);
		}
		let value: unknown;
		try {
			value = JSON.parse(text);
		} catch {
			throw new ApiFailure(reads ? NOT_BUDGETPILOT : `${NOT_BUDGETPILOT} ${MAY_BE_MADE}`);
		}
		// Its 409 is about what the key added before, or about something already there.
		if (status === 201 || status === 409 || (status >= 400 && !mayBeMade)) settle();
		if (status >= 400) {
			throw new ApiFailure(
				`BudgetPilot refused (${status}).${mayBeMade}`,
				problemAnswer.safeParse(value).data?.detail,
				status
			);
		}
		return { value, repeated: doubted !== undefined };
	}

	async function rights(): Promise<Rights> {
		let answer: unknown;
		try {
			({ value: answer } = await call({ method: 'GET', path: '/api/v1/token' }));
		} catch (caught) {
			if (!(caught instanceof ApiFailure) || !caught.detail) throw caught;
			// The API answers 404 when it is turned off, and before 1.7, which had no such route.
			const needed =
				caught.status === 404 ? ' BudgetPilot 1.7 or later is needed, with its API turned on.' : '';
			throw new ApiFailure(`${caught.message} ${caught.detail}${needed}`);
		}
		const parsed = rightsAnswer.safeParse(answer);
		if (!parsed.success) throw new ApiFailure(NOT_BUDGETPILOT);
		return parsed.data.data;
	}

	return { call, rights };
}

export type Api = ReturnType<typeof createApi>;

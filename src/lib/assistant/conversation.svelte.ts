import { resolve } from '$app/paths';
import type { AssistantCard, AssistantHistory } from '$lib/server/assistant/answer';
import type { _AssistantLine } from '../../routes/assistant/+server';

/** How a question ended: what the server said, or what this side knows instead. */
export type Outcome =
	| Extract<_AssistantLine, { answer: unknown }>['answer']
	| { kind: 'stopped' }
	/** The answer never came whole: no connection, a restart, a session that ended. */
	| { kind: 'lost' };

export interface Turn {
	id: number;
	question: string;
	/** Where the AI ran then, when it was not on this server. */
	host: string | null;
	/** In the order the tools ran: the last one is drawn. */
	cards: AssistantCard[];
	outcome?: Outcome;
}

/** What `answerQuestion` is reminded of at most. */
const HISTORY_TURNS = 3;
/** The server writes at least every 15 s, if only to say that it is there. */
const SILENCE_MS = 40_000;

async function* linesOf(response: Response, signal: AbortSignal): AsyncGenerator<_AssistantLine> {
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	let rest = '';
	try {
		while (true) {
			const silence = AbortSignal.any([signal, AbortSignal.timeout(SILENCE_MS)]);
			const { done, value } = await Promise.race([
				reader.read(),
				new Promise<never>((_, refuse) => {
					silence.addEventListener('abort', () => refuse(silence.reason), { once: true });
				})
			]);
			if (done) return;
			const lines = (rest + value).split('\n');
			rest = lines.pop()!;
			for (const line of lines) if (line !== '') yield JSON.parse(line) as _AssistantLine;
		}
	} finally {
		void reader.cancel().catch(() => {});
	}
}

/**
 * ONE CONVERSATION, KEPT IN THE WINDOW ALONE: a page reloaded starts a new one, and signing out drops it.
 * One question at a time. Closing the window lets the answer come, stopping it ends the request.
 */
export function createConversation({
	host,
	onAccessChanged
}: {
	/** Where the AI runs, when it is not on this server. */
	host: () => string | null;
	/** The server no longer lets this member ask, or wants to ask them first: read the choice again. */
	onAccessChanged: () => void;
}) {
	let turns = $state<Turn[]>([]);
	let running: AbortController | undefined;
	let count = 0;
	/** What is in the field. Kept with the rest when the window closes. */
	let draft = $state('');

	const last = $derived(turns.at(-1));
	const working = $derived(last !== undefined && last.outcome === undefined);

	/**
	 * What was asked and looked up, of the AI that runs there. Never a figure or an answer: the server
	 * would refuse them.
	 */
	function history(there: string | null): AssistantHistory {
		return turns
			.filter(
				({ host, outcome }) =>
					host === there && (outcome?.kind === 'text' || outcome?.kind === 'withheld')
			)
			.slice(-HISTORY_TURNS)
			.map(({ question, cards }) => ({
				question,
				calls: cards.map(({ tool, arguments: given }) => ({ tool, arguments: given }))
			}));
	}

	async function ask(text: string): Promise<void> {
		const question = text.trim();
		if (question === '' || working) return;
		const there = host();
		const before = history(there);
		const leaving = new AbortController();
		running = leaving;
		turns.push({ id: count++, question, host: there, cards: [] });
		const turn = turns[turns.length - 1];
		const end = (outcome: Outcome) => {
			turn.outcome ??= outcome;
		};
		try {
			const response = await fetch(resolve('/assistant'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					question,
					...(before.length > 0 && { history: before, ...(there !== null && { host: there }) })
				}),
				signal: leaving.signal
			});
			if (!response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
				// Signed out meanwhile: the sign-in page came back, and reading the layout leads there.
				if (response.ok) onAccessChanged();
				throw new Error(`the assistant answered ${response.status}`);
			}
			for await (const line of linesOf(response, leaving.signal)) {
				if (turn.outcome) return;
				if ('card' in line) turn.cards.push(line.card);
				else end(line.answer);
			}
			end({ kind: 'lost' });
		} catch {
			end({ kind: leaving.signal.aborted ? 'stopped' : 'lost' });
		} finally {
			leaving.abort();
		}
		const { kind } = turn.outcome!;
		// The member has to agree first: nothing was asked, and the question goes back to the field.
		if (kind === 'ask' && last?.id === turn.id) {
			turns.pop();
			draft = question;
		}
		if (['off', 'ask', 'disabled'].includes(kind)) onAccessChanged();
	}

	function stop(): void {
		if (last && working) last.outcome = { kind: 'stopped' };
		running?.abort();
	}

	return {
		get turns(): readonly Turn[] {
			return turns;
		},
		get working() {
			return working;
		},
		get draft() {
			return draft;
		},
		set draft(text: string) {
			draft = text;
		},
		ask,
		stop,
		/** Asks a question that failed again, in its own place. */
		async retry(): Promise<void> {
			if (!last || working) return;
			const { question } = last;
			turns.pop();
			await ask(question);
		},
		clear(): void {
			stop();
			turns = [];
			draft = '';
		}
	};
}
export type Conversation = ReturnType<typeof createConversation>;

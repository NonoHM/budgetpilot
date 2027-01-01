import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConversation } from './conversation.svelte';

const card = (tool: string) => ({
	card: { tool, arguments: { period: '2026-12' }, data: {}, href: '/transactions' }
});
const text = { answer: { kind: 'text', segments: [{ kind: 'text', text: 'Done.' }] } };

/** A server whose lines the test sends one by one. */
function server() {
	const encoder = new TextEncoder();
	const asked: { body: { question: string; history?: unknown[] }; signal: AbortSignal }[] = [];
	const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
	const answers: (() => Response | Promise<Response>)[] = [];
	vi.stubGlobal('fetch', async (_: string, { body, signal }: RequestInit) => {
		asked.push({ body: JSON.parse(body as string), signal: signal! });
		const other = answers.shift();
		if (other) return other();
		const stream = new ReadableStream<Uint8Array>({ start: (own) => void streams.push(own) });
		return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
	});
	return {
		asked,
		answers,
		raw: (part: string) => streams.at(-1)!.enqueue(encoder.encode(part)),
		send: (...lines: object[]) =>
			streams
				.at(-1)!
				.enqueue(encoder.encode(lines.map((line) => `${JSON.stringify(line)}\n`).join(''))),
		close: () => streams.at(-1)!.close()
	};
}
const open = () => {
	const onAccessChanged = vi.fn();
	return { onAccessChanged, talk: createConversation({ host: () => null, onAccessChanged }) };
};
const settled = (talk: ReturnType<typeof open>['talk']) =>
	vi.waitFor(() => expect(talk.working).toBe(false));

afterEach(() => vi.unstubAllGlobals());

describe('a question', () => {
	it('shows each card as it comes, then the answer', async () => {
		const { send, close } = server();
		const { talk } = open();
		void talk.ask('  Why?  ');
		expect(talk.turns).toMatchObject([{ question: 'Why?', cards: [] }]);
		expect(talk.working).toBe(true);
		await vi.waitFor(() => send(card('get_totals')));
		await vi.waitFor(() => expect(talk.turns[0].cards).toHaveLength(1));
		expect(talk.working).toBe(true);
		send(text);
		close();
		await settled(talk);
		expect(talk.turns[0].outcome).toEqual(text.answer);
	});

	it('reads a line cut anywhere, even inside a letter, and the blank ones that keep it open', async () => {
		const encoded = new TextEncoder().encode(
			`\n${JSON.stringify({ answer: { kind: 'text', segments: [{ kind: 'text', text: 'Café' }] } })}\n`
		);
		const { answers } = server();
		answers.push(
			() =>
				new Response(
					new ReadableStream({
						start(own) {
							for (const byte of encoded) own.enqueue(Uint8Array.of(byte));
							own.close();
						}
					}),
					{ headers: { 'content-type': 'application/x-ndjson' } }
				)
		);
		const { talk } = open();
		await talk.ask('Q');
		expect(talk.turns[0].outcome).toMatchObject({ segments: [{ text: 'Café' }] });
	});

	it('asks nothing when empty, nor a second one while the first runs', async () => {
		const { asked } = server();
		const { talk } = open();
		await talk.ask('   ');
		void talk.ask('One');
		await talk.ask('Two');
		expect(talk.turns.map(({ question }) => question)).toEqual(['One']);
		expect(asked).toHaveLength(1);
	});
});

describe('what it reminds the server of', () => {
	it('the last three answered: the question and the calls, never a figure', async () => {
		const { asked, send, close } = server();
		const { talk } = open();
		for (const question of ['1', '2', '3', '4', '5']) {
			void talk.ask(question);
			await vi.waitFor(() => expect(asked).toHaveLength(Number(question)));
			await vi.waitFor(() =>
				send(card('get_totals'), question === '3' ? { answer: { kind: 'busy' } } : text)
			);
			close();
			await settled(talk);
		}
		expect(asked[0].body).toEqual({ question: '1' });
		expect(asked[4].body.history).toEqual(
			['1', '2', '4'].map((question) => ({
				question,
				calls: [{ tool: 'get_totals', arguments: { period: '2026-12' } }]
			}))
		);
	});
});

it('reminds another host of nothing asked before it, and says which host that was', async () => {
	const { asked, send, close } = server();
	const place = { host: null as string | null };
	const talk = createConversation({ host: () => place.host, onAccessChanged: () => {} });
	const round = async (question: string) => {
		void talk.ask(question);
		await vi.waitFor(() => expect(asked.at(-1)?.body.question).toBe(question));
		await vi.waitFor(() => send(text));
		close();
		await settled(talk);
	};
	await round('before');
	place.host = 'ai.example.com';
	await round('first');
	await round('second');
	expect(talk.turns).toHaveLength(3);
	expect(asked[1].body).toEqual({ question: 'first' });
	expect(asked[2].body).toMatchObject({
		history: [{ question: 'first', calls: [] }],
		host: 'ai.example.com'
	});
});

describe('when it does not come', () => {
	it('a server silent for 40 s is a lost connection, and its blank lines keep it open', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		// `AbortSignal.timeout` runs on the browser's own clock, out of reach of a fake one.
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
			const ends = new AbortController();
			setTimeout(() => ends.abort(new DOMException('silence', 'TimeoutError')), ms);
			return ends.signal;
		});
		try {
			const { raw, asked } = server();
			const { talk } = open();
			void talk.ask('Q');
			await vi.advanceTimersByTimeAsync(30_000);
			raw('\n');
			await vi.advanceTimersByTimeAsync(30_000);
			expect(talk.working).toBe(true);
			await vi.advanceTimersByTimeAsync(11_000);
			expect(talk.turns[0].outcome).toEqual({ kind: 'lost' });
			expect(asked[0].signal.aborted).toBe(true);
		} finally {
			vi.useRealTimers();
			vi.restoreAllMocks();
		}
	});

	it('stopped: the request ends, and what comes late is dropped', async () => {
		const { asked, send } = server();
		const { talk } = open();
		void talk.ask('Q');
		await vi.waitFor(() => send(card('get_totals')));
		await vi.waitFor(() => expect(talk.turns[0].cards).toHaveLength(1));
		talk.stop();
		expect(talk.turns[0].outcome).toEqual({ kind: 'stopped' });
		expect(asked[0].signal.aborted).toBe(true);
		expect(talk.working).toBe(false);
	});

	it.each([
		['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
		['an error page', () => new Response('<html>', { status: 502 })]
	])('%s is a lost connection', async (_, answer) => {
		const { answers } = server();
		answers.push(answer);
		const { talk, onAccessChanged } = open();
		await talk.ask('Q');
		expect(talk.turns[0].outcome).toEqual({ kind: 'lost' });
		expect(onAccessChanged).not.toHaveBeenCalled();
	});

	it('cut before the answer', async () => {
		const { send, close } = server();
		const { talk } = open();
		void talk.ask('Q');
		await vi.waitFor(() => send(card('get_totals')));
		close();
		await settled(talk);
		expect(talk.turns[0]).toMatchObject({ cards: [{}], outcome: { kind: 'lost' } });
	});

	it('the sign-in page in its place: the session is read again', async () => {
		const { answers } = server();
		answers.push(() => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
		const { talk, onAccessChanged } = open();
		await talk.ask('Q');
		expect(onAccessChanged).toHaveBeenCalledOnce();
	});

	it('asked again, it takes the place of the one that failed', async () => {
		const { answers, asked, send, close } = server();
		answers.push(() => new Response('', { status: 502 }));
		const { talk } = open();
		await talk.ask('Q');
		void talk.retry();
		await vi.waitFor(() => expect(asked).toHaveLength(2));
		await vi.waitFor(() => send(text));
		close();
		await settled(talk);
		expect(talk.turns).toMatchObject([{ question: 'Q', outcome: { kind: 'text' } }]);
	});

	it('a choice to make first: the question is kept for after it', async () => {
		const { send, close } = server();
		const { talk, onAccessChanged } = open();
		void talk.ask('Q');
		await vi.waitFor(() => send({ answer: { kind: 'ask', host: 'ai.example.com' } }));
		close();
		await vi.waitFor(() => expect(onAccessChanged).toHaveBeenCalledOnce());
		expect(talk.draft).toBe('Q');
		expect(talk.turns).toEqual([]);
	});

	it('cleared while it runs, it ends the request and keeps nothing', async () => {
		const { asked } = server();
		const { talk } = open();
		void talk.ask('Q');
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		talk.draft = 'And';
		talk.clear();
		expect(asked[0].signal.aborted).toBe(true);
		expect(talk.draft).toBe('');
		expect(talk.turns).toEqual([]);
	});
});

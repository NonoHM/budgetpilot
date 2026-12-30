import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addressOf } from './address';
import { Connection, type Destination, GIVE_UP_AFTER_MS, MAX_TRIES, SILENCE_MS } from './connection.svelte'; // prettier-ignore

const RULES = '/rules/__data.json?x-sveltekit-invalidated=11';
const BUDGETS = '/budgets/__data.json?x-sveltekit-invalidated=11';
const at = (path: string) => addressOf(new URL(path, location.href));
const pageData = () => new Response('{"type":"data"}\n{"type":"chunk"}\n');
const cut = () => Promise.reject(new TypeError('Failed to fetch'));

const ASIDE = '{"type":"redirect","location":""}\n';

let here: string;
let next: string | null;
let answers: boolean;
let send: ReturnType<typeof vi.fn<typeof fetch>>;
let probe: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
let stay: ReturnType<typeof vi.fn<() => Promise<Destination>>>;
let open: ReturnType<typeof vi.fn<(to: Destination) => Promise<void>>>;
let connection: Connection;

/** What the promise has done so far: a read left without an answer is a state of its own here. */
function follow<T>(promise: Promise<T>) {
	const seen: { state: string; value?: T } = { state: 'waiting' };
	promise.then(
		(value) => Object.assign(seen, { state: 'answered', value }),
		() => Object.assign(seen, { state: 'failed' })
	);
	return seen;
}

/** What SvelteKit does on a page change: names it, asks for its data, then shows it. */
async function change(url = RULES) {
	next = at('/rules');
	connection.begins();
	const text = await (await connection.fetch(url, {})).text();
	if (text === ASIDE) return;
	here = at('/rules');
	next = null;
}

beforeEach(() => {
	vi.useFakeTimers();
	here = at('/budgets');
	next = null;
	answers = false;
	send = vi.fn<typeof fetch>(cut);
	probe = vi.fn(async () => answers);
	stay = vi.fn(async () => {
		next = null;
		return { href: '/rules' };
	});
	open = vi.fn(async () => change());
	const place = (page: string) => (page === here ? 'here' : page === next ? 'next' : null);
	connection = new Connection({ fetch: send, probe, place, stay, open });
});
afterEach(() => vi.useRealTimers());

it('stays on the page, then makes the change again once the server answers', async () => {
	const first = follow(change());
	await vi.advanceTimersByTimeAsync(10_000);
	expect(connection.phase).toBe('lost');
	expect(first.state).toBe('answered');
	expect(next).toBeNull();
	expect(send).toHaveBeenCalledTimes(1);
	expect(open).not.toHaveBeenCalled();

	answers = true;
	send.mockImplementation(async () => pageData());
	await vi.advanceTimersByTimeAsync(3_000);
	expect(open).toHaveBeenCalledExactlyOnceWith({ href: '/rules', full: false });
	expect(connection.phase).toBe('up');
	expect(here).toBe(at('/rules'));
});

it('holds the refresh of the page on screen, and sends it again', async () => {
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(10_000);
	expect(connection.phase).toBe('lost');
	expect(read.state).toBe('waiting');
	expect(stay).not.toHaveBeenCalled();

	answers = true;
	send.mockImplementation(async () => pageData());
	await vi.advanceTimersByTimeAsync(3_000);
	expect(connection.phase).toBe('up');
	expect(await read.value?.text()).toBe('{"type":"data"}\n{"type":"chunk"}\n');
	expect(send).toHaveBeenCalledTimes(2);
});

it('lets go of a refresh once its page has left the screen', async () => {
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(0);
	here = at('/rules');
	connection.sync();
	await vi.advanceTimersByTimeAsync(0);
	expect(await read.value?.text()).toBe(ASIDE);
	expect(connection.phase).toBe('up');
	expect(send).toHaveBeenCalledTimes(1);
});

it('waits longer between two questions, up to three seconds', async () => {
	void change();
	const asked: number[] = [];
	for (let ms = 0; ms <= 10_000; ms += 250) {
		await vi.advanceTimersByTimeAsync(ms === 0 ? 0 : 250);
		if (probe.mock.calls.length > asked.length) asked.push(ms);
	}
	expect(asked).toEqual([0, 500, 1500, 3500, 6500, 9500]);
});

it('stops after three minutes, and asks again when told to', async () => {
	void change();
	await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS + 3_000);
	expect(connection.phase).toBe('stopped');
	const questions = probe.mock.calls.length;
	await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);
	expect(probe).toHaveBeenCalledTimes(questions);

	answers = true;
	send.mockImplementation(async () => pageData());
	connection.retry();
	await vi.advanceTimersByTimeAsync(0);
	expect(here).toBe(at('/rules'));
	expect(connection.phase).toBe('up');
});

// A sign-in page in front of the app, once its session has ended: only a full load reaches it.
it('loads a page in full when the server answers but its data never comes', async () => {
	answers = true;
	open.mockImplementation(async (to) => (to.full ? undefined : change()));
	void change();
	await vi.advanceTimersByTimeAsync(60_000);
	expect(open.mock.calls.map(([to]) => to.full)).toEqual([...Array(MAX_TRIES).fill(false), true]);
	expect(send).toHaveBeenCalledTimes(1 + MAX_TRIES);
});

it('stops a refresh that keeps failing while the server answers', async () => {
	answers = true;
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(connection.phase).toBe('stopped');
	expect(send).toHaveBeenCalledTimes(1 + MAX_TRIES);
	expect(read.state).toBe('waiting');
});

it('forgets the change once the member does something else', async () => {
	void change();
	await vi.advanceTimersByTimeAsync(1_000);
	expect(connection.phase).toBe('lost');
	connection.forgetNext();
	expect(connection.phase).toBe('up');
	answers = true;
	await vi.advanceTimersByTimeAsync(10_000);
	expect(open).not.toHaveBeenCalled();
});

it('does not put off a change after which the member went on with the page', async () => {
	let fail = () => {};
	send.mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new TypeError()))));
	void change();
	connection.forgetNext();
	fail();
	answers = true;
	await vi.advanceTimersByTimeAsync(10_000);
	expect(stay).toHaveBeenCalledOnce();
	expect(open).not.toHaveBeenCalled();
	expect(connection.phase).toBe('up');
});

// On a phone the finger preloads the link, and the tap then adopts that read while it is in flight.
it('never fails a preload that became a page change and was then overtaken', async () => {
	let fail = () => {};
	send.mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new TypeError()))));
	const read = follow(connection.fetch(RULES, {}));
	next = at('/rules');
	connection.sync();
	next = at('/import');
	connection.sync();
	fail();
	await vi.advanceTimersByTimeAsync(0);
	expect(await read.value?.text()).toBe(ASIDE);
	expect(connection.phase).toBe('up');
});

it('gives up the change being made again once the member acts on the page', async () => {
	void change();
	await vi.advanceTimersByTimeAsync(0);
	answers = true;
	send.mockImplementation(() => new Promise(() => {}));
	await vi.advanceTimersByTimeAsync(3_000);
	expect(open).toHaveBeenCalledOnce();
	expect(connection.phase).toBe('lost');
	stay.mockClear();
	connection.forgetNext();
	connection.forgetNext();
	expect(connection.phase).toBe('up');
	expect(stay).toHaveBeenCalledOnce();
});

// The press comes after the read, and counts as something done in the page.
it('puts off a page change whose read began when its link was hovered', async () => {
	let fail = () => {};
	send.mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new TypeError()))));
	void connection.fetch(RULES, {});
	connection.forgetNext();
	next = at('/rules');
	connection.begins();
	fail();
	await vi.advanceTimersByTimeAsync(0);
	expect(connection.phase).toBe('lost');
	answers = true;
	await vi.advanceTimersByTimeAsync(3_000);
	expect(open).toHaveBeenCalled();
});

// SvelteKit loads the address in full on any other answer.
it('leaves the read made for an error page without an answer', async () => {
	next = at('/rules');
	const read = follow(connection.fetch('/rules/__data.json?x-sveltekit-invalidated=1', {}));
	await vi.advanceTimersByTimeAsync(0);
	expect(read.state).toBe('waiting');
	expect(stay).toHaveBeenCalledOnce();
	expect(connection.phase).toBe('lost');
});

it('loads in full a page whose script is missing', async () => {
	next = at('/rules');
	open.mockResolvedValue();
	await connection.missingCode(at('/rules'));
	answers = true;
	await vi.advanceTimersByTimeAsync(3_000);
	expect(open).toHaveBeenCalledExactlyOnceWith({ href: '/rules', full: true });
});

it('lets the read of a link only hovered fail, without a word', async () => {
	const read = follow(connection.fetch(RULES, {}));
	await vi.advanceTimersByTimeAsync(0);
	expect(read.state).toBe('failed');
	expect(connection.phase).toBe('up');
});

it.each([
	['a form', '/rules?/create', { method: 'POST' }],
	['a form sent to a data address', RULES, { method: 'POST' }],
	['another read', '/transactions/export/count?x=1', {}]
])('sends %s once and passes its failure on', async (_, url, init) => {
	answers = true;
	next = at(url);
	const read = follow(connection.fetch(url, init));
	await vi.advanceTimersByTimeAsync(20_000);
	expect(read.state).toBe('failed');
	expect(send).toHaveBeenCalledTimes(1);
	expect(connection.phase).toBe('up');
});

it.each([
	[500, {}, true],
	[404, {}, true],
	[503, { 'x-sveltekit-version': '1' }, true],
	[503, {}, false],
	[502, {}, false],
	[504, {}, false]
])('a %i with %o comes from the app: %s', async (status, headers, answered) => {
	send.mockImplementation(async () => new Response('no', { status, headers }));
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(0);
	expect(read.state).toBe(answered ? 'answered' : 'waiting');
	expect(connection.phase).toBe(answered ? 'up' : 'lost');
});

it('sends the read again when the connection drops in the middle of the page', async () => {
	let sent = 0;
	const half = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (sent++ === 0) controller.enqueue(new TextEncoder().encode('{"type":'));
			else controller.error(new TypeError('network error'));
		}
	});
	send.mockImplementationOnce(async () => new Response(half));
	send.mockImplementation(async () => pageData());
	answers = true;
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(1_000);
	expect(send).toHaveBeenCalledTimes(2);
	expect(await read.value?.text()).toBe('{"type":"data"}\n{"type":"chunk"}\n');
});

it('cuts a silent read only when the server does not answer either', async () => {
	send.mockImplementation(
		(_, init) =>
			new Promise((_, reject) =>
				init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))
			)
	);
	answers = true;
	const read = follow(connection.fetch(BUDGETS, {}));
	await vi.advanceTimersByTimeAsync(SILENCE_MS * 5);
	expect(connection.phase).toBe('up');

	answers = false;
	await vi.advanceTimersByTimeAsync(SILENCE_MS);
	expect(connection.phase).toBe('lost');
	expect(read.state).toBe('waiting');
});

it('reads one address the same however its query is written', () => {
	expect(at('/transactions?q=a%20b&x-sveltekit-invalidated=01')).toBe(at('/transactions?q=a+b'));
	expect(at('/transactions?q=a')).not.toBe(at('/transactions?q=b'));
});

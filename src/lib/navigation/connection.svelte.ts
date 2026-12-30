/**
 * Keeps the page on screen when the data of the next one cannot be fetched (#1881).
 *
 * SvelteKit asks for that data through `window.fetch` and, when the request fails, loads the address
 * in full: with no connection, the browser's own error page replaces the screen. Here a page change
 * that fails is put off instead: SvelteKit is told to stay, so the page, its address, its forms and
 * its `beforeNavigate` guards all work as if nothing had been pressed, and the change is made again
 * once the server answers. The refresh of the page on screen has nothing to go back to: it waits.
 *
 * Reads only: a form is never sent again, since it may have been stored (#1750). Nothing is kept on
 * the device (#1191).
 */

/** The pauses between two questions to the server, the last one repeated. */
export const RETRY_DELAYS_MS = [500, 1000, 2000, 3000];
/** After this long the retries stop, until the member or the browser's `online` event asks again. */
export const GIVE_UP_AFTER_MS = 3 * 60_000;
/** A read that says nothing for this long is checked: a slow server still answers the question. */
export const SILENCE_MS = 8_000;
/**
 * The server answers but the read keeps failing. A page is then loaded in full, as SvelteKit would
 * have done: a sign-in page in front of the app can only be reached that way. A refresh stops.
 */
export const MAX_TRIES = 3;

const DATA_SUFFIX = '/__data.json';

/** The page a data request is for, or `null` for any other request. */
export function pageOf(input: RequestInfo | URL, init?: RequestInit): string | null {
	if (input instanceof Request || (init?.method ?? 'GET') !== 'GET') return null;
	const url = new URL(input, location.href);
	if (url.origin !== location.origin || !url.pathname.endsWith(DATA_SUFFIX)) return null;
	url.pathname = url.pathname.slice(0, -DATA_SUFFIX.length) || '/';
	return addressOf(url);
}

/** One spelling per address: SvelteKit rewrites the query of a data request, and adds its own to it. */
export function addressOf(url: {
	pathname: string;
	searchParams: Iterable<[string, string]>;
}): string {
	const query = [...url.searchParams].filter(([name]) => !name.startsWith('x-sveltekit-'));
	return `${url.pathname}?${new URLSearchParams(query)}`;
}

const isForErrorPage = (input: string | URL) =>
	new URL(input, location.href).searchParams.get('x-sveltekit-invalidated') === '1';

/**
 * A proxy in front of a server that restarts answers in its place. The app never sends 502 or 504,
 * and marks its own 503 as it marks every answer.
 */
export function isUnreachable(response: Response): boolean {
	if (response.status === 503) return !response.headers.has('x-sveltekit-version');
	return response.status === 502 || response.status === 504;
}

/** A page change put off, as it has to be made again. */
export interface Destination {
	href: string;
	/** Back and Forward: how far in the history. */
	delta?: number;
	/** Its script is missing too, or it keeps failing: loaded in full. */
	full?: boolean;
}

interface Read {
	page: string;
	/** A page change or a refresh, as opposed to a link only hovered. */
	asked: boolean;
	tries: number;
	resume?: () => void;
}

export interface ConnectionOptions {
	fetch: typeof fetch;
	/** Does the server answer, whatever it says? Must not throw and must end by itself. */
	probe: () => Promise<boolean>;
	/** Is this page the one being opened, the one on screen, or neither? */
	place: (page: string) => 'next' | 'here' | null;
	/** Ends the page change going on, if any, back on the page on screen, and says where it was going. */
	stay: () => Promise<Destination>;
	/** Makes the page change again. Ends with it, whatever its outcome. */
	open: (to: Destination) => Promise<void>;
}

/**
 * What SvelteKit is told about a page change it has already left: it reads it and moves on. While it
 * prepares an error page, for which it reads the layout alone, any answer but that one makes it load
 * the address in full, so that read is left without one.
 */
const setAside = (forErrorPage: boolean) =>
	forErrorPage
		? new Promise<Response>(() => {})
		: new Response('{"type":"redirect","location":""}\n');

export class Connection {
	phase = $state<'up' | 'lost' | 'stopped'>('up');
	#options: ConnectionOptions;
	#reads = new Set<Read>();
	/** The refreshes that failed and still wait. */
	#held = new Set<Read>();
	#next: Destination | null = null;
	/** The change being made again. */
	#opening: Destination | null = null;
	#staying: Promise<Destination> | null = null;
	#opened = 0;
	/** Since the page change going on began. */
	#acted = false;
	#pauses = 0;
	#lostAt = 0;
	#watching = false;
	#wake = () => {};

	constructor(options: ConnectionOptions) {
		this.#options = options;
	}

	/** Stands in for `window.fetch`. */
	fetch: typeof fetch = async (input, init) => {
		const page = pageOf(input as RequestInfo | URL, init);
		if (page === null) return this.#options.fetch(input, init);
		const forErrorPage = isForErrorPage(input as string | URL);
		const asked = forErrorPage || this.#place(page) !== null;
		const read: Read = { page, asked, tries: 0 };
		this.#reads.add(read);
		try {
			for (;;) {
				try {
					return await this.#send(input, init);
				} catch (error) {
					const place = this.#place(page);
					// Only hovered: SvelteKit forgets it, and asks again if it is pressed.
					if (!place && !read.asked) throw error;
					if (place === 'next') await this.#putOff();
					if (place !== 'here' || !(await this.#hold(read))) return await setAside(forErrorPage);
					read.tries += 1;
				}
			}
		} finally {
			this.#reads.delete(read);
			this.#held.delete(read);
			this.#settle();
		}
	};

	/** Going back to the page on screen is a page change for SvelteKit, not for the member. */
	#place(page: string): 'next' | 'here' | null {
		const place = this.#options.place(page);
		return place === 'next' && this.#staying ? 'here' : place;
	}

	#stay(): Promise<Destination> {
		this.#staying ??= this.#options.stay().finally(() => (this.#staying = null));
		return this.#staying;
	}

	/** The page being opened came without its script. */
	missingCode = async (page: string): Promise<void> => {
		if (this.#place(page) === 'next') await this.#putOff(true);
	};

	/** The member acts on this page: it must not leave under their hands later, nor right now. */
	forgetNext = (): void => {
		const first = !this.#acted;
		this.#acted = true;
		if (this.#opening && first) {
			this.#opening = null;
			void this.#stay();
		}
		this.#next = null;
		this.#settle();
	};

	/** The member goes elsewhere, unless this is the change being made again. */
	leaves = (): void => {
		if (this.#opening) return;
		this.#next = null;
		this.#settle();
	};

	/**
	 * To call when a page change begins. Not at its read: a link hovered is read before it is pressed,
	 * and the press is what `forgetNext` hears next.
	 */
	begins = (): void => {
		if (!this.#staying) this.#acted = false;
	};

	/** Asks at once: the member pressed « Retry », or the browser says that it is back online. */
	retry = (): void => {
		if (this.phase === 'up') return;
		this.#restart();
		this.#wake();
	};

	/** To call when the page on screen or the one being opened changes. */
	sync = (): void => {
		for (const read of this.#reads) read.asked ||= this.#place(read.page) !== null;
		for (const read of this.#held) {
			if (this.#place(read.page) === 'here') continue;
			this.#held.delete(read);
			this.#resume(read);
		}
	};

	async #putOff(full = false): Promise<void> {
		const to = await this.#stay();
		if (this.#acted) return;
		this.#begin();
		this.#next = { ...to, full: full || this.#opened >= MAX_TRIES };
		void this.#watch();
	}

	/** Whether the page is still on screen once the server answers. */
	async #hold(read: Read): Promise<boolean> {
		this.#begin();
		this.#held.add(read);
		await new Promise<void>((resume) => {
			read.resume = resume;
			void this.#watch();
		});
		return this.#held.has(read);
	}

	#resume(read: Read): void {
		const resume = read.resume;
		read.resume = undefined;
		resume?.();
	}

	#begin(): void {
		if (this.phase === 'up') this.#restart();
	}

	#restart(): void {
		this.phase = 'lost';
		this.#pauses = 0;
		this.#lostAt = Date.now();
		for (const read of this.#held) read.tries = 0;
	}

	#settle(): void {
		if (this.#next || this.#opening || this.#held.size) return;
		this.phase = 'up';
		this.#opened = 0;
		this.#wake();
	}

	#waiting = () => [...this.#held].filter((read) => read.resume);

	async #watch(): Promise<void> {
		if (this.#watching) return;
		this.#watching = true;
		while (this.#next || this.#waiting().length) {
			const spent = !this.#next && this.#waiting().some((read) => read.tries >= MAX_TRIES);
			if (spent || Date.now() - this.#lostAt >= GIVE_UP_AFTER_MS) {
				this.phase = 'stopped';
				await this.#pause();
				continue;
			}
			if (this.#pauses > 0) {
				await this.#pause(RETRY_DELAYS_MS[Math.min(this.#pauses, RETRY_DELAYS_MS.length) - 1]);
			}
			this.#pauses += 1;
			if (!(await this.#options.probe())) continue;
			for (const read of this.#waiting()) this.#resume(read);
			void this.#open();
		}
		this.#watching = false;
	}

	async #open(): Promise<void> {
		const to = this.#next;
		if (!to || this.#opening) return;
		this.#next = null;
		this.#opening = to;
		this.#opened += 1;
		try {
			await this.#options.open(to);
		} finally {
			if (this.#opening === to) this.#opening = null;
			this.#settle();
		}
	}

	#pause(ms?: number): Promise<void> {
		return new Promise((resolve) => {
			const timer = ms === undefined ? undefined : setTimeout(resolve, ms);
			this.#wake = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	}

	/** One try, which fails unless the page's data has started to arrive from the app itself. */
	async #send(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
		const cut = new AbortController();
		let ended = false;
		// A phone that changes network can wait minutes for an answer that will never come.
		const check = setInterval(async () => {
			if (!(await this.#options.probe()) && !ended) cut.abort();
		}, SILENCE_MS);
		try {
			const response = await this.#options.fetch(input, { ...init, signal: cut.signal });
			if (isUnreachable(response)) throw new TypeError(`No answer: ${response.status}`);
			return response.ok ? await withFirstLine(response) : response;
		} finally {
			ended = true;
			clearInterval(check);
		}
	}
}

/**
 * The same response, once its first line is in: that line is the page, the next ones fill it in. A
 * connection cut in the middle of it then fails here, where the read can still be sent again.
 */
async function withFirstLine(response: Response): Promise<Response> {
	const reader = response.body?.getReader();
	if (!reader) return response;
	const start: Uint8Array[] = [];
	let ended = false;
	while (!ended && !start.at(-1)?.includes(0x0a)) {
		const { done, value } = await reader.read();
		if (value) start.push(value);
		ended = done;
	}
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of start) controller.enqueue(chunk);
			if (ended) controller.close();
		},
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		cancel: (reason) => reader.cancel(reason)
	});
	const { status, statusText, headers } = response;
	return new Response(body, { status, statusText, headers });
}

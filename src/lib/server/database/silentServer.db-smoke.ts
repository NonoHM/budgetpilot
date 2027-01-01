import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from './client.ts';
import { resolveDatabaseProvider } from './provider.ts';
import { loggableError, type LoggableError } from '../errors.ts';

/**
 * A database that accepts connections and stops answering (#2023). Before the limit, a page waiting
 * on it never answered and nothing was logged.
 *
 * The client reaches the real server through a relay that can go silent: bytes are held, in both
 * directions, while every socket stays open. That is what a frozen host looks like from here.
 *
 * SQLite has no connection to lose, so the file is for the two server engines.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly. It refuses to fall back to the ' +
			'default local SQLite file.'
	);
}

const SILENCE_LIMIT_MS = 1_500;
const CONNECT_LIMIT_MS = 1_500;
/** Well above either limit, well under the suite's own time limit, which would hide a hang. */
const GIVE_UP_MS = 12_000;

const provider = resolveDatabaseProvider(process.env);
type Client = ReturnType<typeof createPrismaClient>;

/** A TCP relay to the real server. `hold` keeps what either side sends, `resume` delivers it. */
class Relay {
	#server: Server;
	#pairs = new Set<[Socket, Socket]>();
	#held = false;

	constructor(target: URL) {
		this.#server = createServer((inner) => {
			const outer = connect(Number(target.port), target.hostname);
			const pair: [Socket, Socket] = [inner, outer];
			this.#pairs.add(pair);
			inner.on('data', (bytes) => outer.write(bytes));
			outer.on('data', (bytes) => inner.write(bytes));
			for (const socket of pair) {
				socket.on('error', () => {});
				socket.on('close', () => {
					// What the client had sent still reaches the server: the kernel of a frozen host keeps it.
					if (!this.#held) pair.forEach((one) => one.end());
					this.#pairs.delete(pair);
				});
			}
			if (this.#held) pair.forEach((one) => one.pause());
		});
	}

	async listen(): Promise<number> {
		await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
		return (this.#server.address() as AddressInfo).port;
	}

	hold() {
		this.#held = true;
		for (const pair of this.#pairs) pair.forEach((one) => one.pause());
	}

	resume() {
		this.#held = false;
		for (const pair of this.#pairs) pair.forEach((one) => one.resume());
	}

	close() {
		this.#server.close();
		for (const pair of this.#pairs) pair.forEach((one) => one.destroy());
	}
}

/** How a promise ended and when, or `hung`, never the test's own time limit; and its log fields. */
async function outcome(work: Promise<unknown>) {
	const started = Date.now();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const hung = new Promise<string>((resolve) => {
		timer = setTimeout(() => resolve('hung'), GIVE_UP_MS);
	});
	let logged: LoggableError | undefined;
	const ended = work.then(
		() => 'answered',
		(caught: unknown) => {
			logged = loggableError(caught);
			return 'refused';
		}
	);
	const how = await Promise.race([ended, hung]);
	clearTimeout(timer);
	return { how, ms: Date.now() - started, logged };
}

describe.skipIf(provider === 'sqlite')('a database that stops answering', () => {
	const real = createPrismaClient();
	const relays: Relay[] = [];
	const clients: Client[] = [];
	const emails: string[] = [];
	const attempts: string[] = [];

	async function throughRelay() {
		const url = new URL(process.env.DATABASE_URL!);
		if (!url.port) url.port = provider === 'postgresql' ? '5432' : '3306';
		const relay = new Relay(new URL(url));
		relays.push(relay);
		url.hostname = '127.0.0.1';
		url.port = String(await relay.listen());
		const client = createPrismaClient(
			{ DATABASE_PROVIDER: process.env.DATABASE_PROVIDER, DATABASE_URL: url.toString() },
			{ silenceLimitMs: SILENCE_LIMIT_MS, connectLimitMs: CONNECT_LIMIT_MS }
		);
		clients.push(client);
		await client.user.count();
		return { relay, client };
	}

	function newUser() {
		const email = `silent-server-${crypto.randomUUID()}@budgetpilot.invalid`;
		emails.push(email);
		return { email, passwordHash: 'db-smoke-not-a-real-hash' };
	}

	beforeAll(async () => {
		await real.user.count();
	});

	afterAll(async () => {
		for (const relay of relays) relay.close();
		for (const client of clients) await client.$disconnect().catch(() => {});
		await real.user.deleteMany({ where: { email: { in: emails } } });
		await real.loginAttempt.deleteMany({ where: { ipHash: { in: attempts } } });
		await real.$disconnect();
	});

	it('refuses a query once the limit has passed, and works again when the server does', async () => {
		expect.assertions(6);
		const { relay, client } = await throughRelay();
		relay.hold();

		const waited = await outcome(client.user.count());
		expect(waited.how).toBe('refused');
		expect(waited.ms).toBeLessThan(GIVE_UP_MS / 2);

		// A second visitor, who needs a connection of their own.
		const second = await outcome(client.user.count());
		expect(second.how).toBe('refused');
		// What the operator looks up in the log line.
		expect(waited.logged?.code).toBeDefined();
		expect(second.logged?.code).toBeDefined();

		relay.resume();
		expect((await outcome(client.user.count())).how).toBe('answered');
	});

	it('leaves nothing of a transaction that was cut, and nothing of it in later writes', async () => {
		expect.assertions(4);
		const { relay, client } = await throughRelay();
		const cut = newUser();
		const later = newUser();

		const waited = await outcome(
			client.$transaction(
				async (tx) => {
					await tx.user.create({ data: cut });
					relay.hold();
					await tx.user.count();
				},
				{ maxWait: 5_000, timeout: 10_000 }
			)
		);
		expect(waited.how).toBe('refused');

		relay.resume();
		// A connection given back with its transaction open would swallow every write that follows.
		expect((await outcome(client.user.create({ data: later }))).how).toBe('answered');
		expect(await real.user.count({ where: { email: later.email } })).toBe(1);
		expect(await real.user.count({ where: { email: cut.email } })).toBe(0);
	});

	it('leaves nothing either when the transaction runs out of time before the limit', async () => {
		expect.assertions(3);
		const { relay, client } = await throughRelay();
		const cut = newUser();
		const later = newUser();

		// The order of production: LONG_TRANSACTION_OPTIONS gives up before the silence limit does.
		const waited = await outcome(
			client.$transaction(
				async (tx) => {
					await tx.user.create({ data: cut });
					relay.hold();
					await tx.user.count();
				},
				{ maxWait: 5_000, timeout: 500 }
			)
		);
		relay.resume();
		await outcome(client.user.create({ data: later }));

		expect(waited.how).toBe('refused');
		expect(await real.user.count({ where: { email: later.email } })).toBe(1);
		expect(await real.user.count({ where: { email: cut.email } })).toBe(0);
	});

	it('stores a write that was cut once at most', async () => {
		expect.assertions(2);
		const { relay, client } = await throughRelay();
		// A table with no unique key, where a write sent twice would be there twice.
		const ipHash = `silent-server-${crypto.randomUUID()}`;
		attempts.push(ipHash);
		relay.hold();

		expect((await outcome(client.loginAttempt.create({ data: { ipHash } }))).how).toBe('refused');
		relay.resume();
		await new Promise((resolve) => setTimeout(resolve, 500));
		expect(await real.loginAttempt.count({ where: { ipHash } })).toBeLessThanOrEqual(1);
	});

	it('answers after a quiet time longer than the limit', async () => {
		expect.assertions(1);
		const { client } = await throughRelay();
		await new Promise((resolve) => setTimeout(resolve, SILENCE_LIMIT_MS * 2));

		expect((await outcome(client.user.count())).how).toBe('answered');
	});
});

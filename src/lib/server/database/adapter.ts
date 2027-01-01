import type { Socket } from 'node:net';
import { constants } from 'node:os';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { LONG_TRANSACTION_OPTIONS } from '../dbTransaction.ts';
import { toDriverConnectionUrl, type DatabaseProvider } from './provider.ts';
import { SerializedSqliteAdapterFactory } from './serializedSqliteAdapter.ts';

/**
 * How long a server engine may say nothing while it is owed an answer, before the connection is
 * given up (#2023). Without it a frozen database held every page for good, with no log line.
 *
 * Above the longest transaction the app allows, so no import or restore that would have finished is
 * cut. The CONNECTION is closed, not only the query: a connection that came back to the pool
 * with its transaction still open would take the writes of the next request into it, and lose them.
 *
 * What was sent and never answered is then unknown: a single write, or a whole transaction whose
 * COMMIT had left, is stored once or not at all. Before its COMMIT a transaction is undone whole.
 * Nothing in the app sends either again by itself.
 */
export const SILENCE_LIMIT_MS = LONG_TRANSACTION_OPTIONS.timeout + 10_000;

/** How long to wait for a connection, from the pool or a new one. */
const CONNECT_LIMIT_MS = LONG_TRANSACTION_OPTIONS.maxWait;

/**
 * Builds the Prisma driver adapter for the configured provider.
 *
 * Separate from `db.ts` so the singleton and the engine choice stay one concern each: `db.ts`
 * decides when a client exists, this decides what it talks to.
 *
 * All three adapters are imported statically even though exactly one is ever constructed. The
 * unused two cost an import of two pure-JS drivers, which is cheaper than the alternative:
 * making the module async would push `await` into every one of the fifty-odd modules that
 * import `prisma`.
 */
export interface DatabaseAdapterOptions {
	/**
	 * Keep the pool at exactly one connection, and never reap it while it sits idle.
	 *
	 * For code that holds a session-scoped lock. `pg`'s pool defaults are `min: 0` and
	 * `idleTimeoutMillis: 10000`, so a connection that takes a `pg_advisory_lock` and then goes
	 * quiet is closed after ten seconds, and PostgreSQL releases every advisory lock the session
	 * held. Observed, not deduced: a lock taken by server/database/advisoryLock.ts disappeared
	 * from `pg_locks` between the eighth and thirteenth second of the work it was protecting.
	 *
	 * `max: 1` makes "the connection" a single thing that the keep-alive query can reach, and
	 * `idleTimeoutMillis: 0` disables the reaper outright.
	 *
	 * MariaDB's driver does not reset a connection when it returns to the pool, so a `GET_LOCK`
	 * survives there. One connection for the same reason: the keep-alive query then reaches the
	 * session that holds the lock, which the silence limit would otherwise close.
	 */
	singleConnection?: boolean;
	/** Injected by the tests, which cannot wait out the real values. */
	silenceLimitMs?: number;
	connectLimitMs?: number;
}

export function createDatabaseAdapter(
	provider: DatabaseProvider,
	url: string,
	options: DatabaseAdapterOptions = {}
) {
	const silenceLimitMs = options.silenceLimitMs ?? SILENCE_LIMIT_MS;
	const connectLimitMs = options.connectLimitMs ?? CONNECT_LIMIT_MS;
	switch (provider) {
		case 'sqlite':
			// Serialised, so a query issued outside an open transaction cannot run inside it and be
			// undone by its rollback. See serializedSqliteAdapter.ts (#889).
			return new SerializedSqliteAdapterFactory(new PrismaBetterSqlite3({ url }));
		case 'postgresql':
			return new PrismaPg({
				connectionString: url,
				connectionTimeoutMillis: connectLimitMs,
				onConnect: (client) => closeWhenSilent(client, silenceLimitMs),
				...(options.singleConnection ? { max: 1, idleTimeoutMillis: 0 } : {})
			});
		case 'mysql':
			// See toDriverConnectionUrl: the MariaDB driver only parses `mariadb://`, and it
			// quotes the whole connection string when it refuses one.
			return new PrismaMariaDb(
				withMariaDbLimits(toDriverConnectionUrl(provider, url), {
					silenceLimitMs,
					connectLimitMs,
					singleConnection: options.singleConnection ?? false
				})
			);
	}
}

/**
 * `pg` has no such limit of its own: its `query_timeout` abandons the query and keeps the connection,
 * open transaction included. The error takes the shape of the system's own timeout, which the
 * adapter reports as one.
 */
function closeWhenSilent(client: object, limitMs: number): void {
	const { stream } = (client as { connection: { stream: Socket } }).connection;
	stream.setTimeout(limitMs, () => {
		stream.destroy(
			Object.assign(new Error('The database stopped answering'), {
				code: 'ETIMEDOUT',
				syscall: 'read',
				errno: -constants.errno.ETIMEDOUT
			})
		);
	});
}

/** Idle connections are closed after a minute, so that the silence limit never meets one. */
const MARIADB_IDLE_SECONDS = 60;

/**
 * The driver keeps the last value of a repeated option, so a limit in the operator's own
 * DATABASE_URL wins over these, and the single connection wins over everything.
 */
function withMariaDbLimits(
	url: string,
	limits: { silenceLimitMs: number; connectLimitMs: number; singleConnection: boolean }
): string {
	const [address, ...query] = url.split('?');
	const options = [
		`socketTimeout=${limits.silenceLimitMs}`,
		`acquireTimeout=${limits.connectLimitMs}`,
		'minimumIdle=0',
		`idleTimeout=${MARIADB_IDLE_SECONDS}`,
		...(query.length > 0 ? [query.join('?')] : []),
		...(limits.singleConnection ? ['connectionLimit=1', 'minimumIdle=1'] : [])
	];
	return `${address}?${options.join('&')}`;
}

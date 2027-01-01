import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { createDatabaseAdapter, SILENCE_LIMIT_MS } from './adapter';
import { SerializedSqliteAdapterFactory } from './serializedSqliteAdapter';

vi.mock('@prisma/adapter-pg', async (importOriginal) => {
	const original = await importOriginal<typeof import('@prisma/adapter-pg')>();
	return { ...original, PrismaPg: vi.fn(original.PrismaPg) };
});

vi.mock('@prisma/adapter-mariadb', async (importOriginal) => {
	const original = await importOriginal<typeof import('@prisma/adapter-mariadb')>();
	// Spied rather than stubbed: the real constructor still runs (it does not connect), and the
	// spy records the URL it was handed, which is the thing worth asserting.
	return { ...original, PrismaMariaDb: vi.fn(original.PrismaMariaDb) };
});

describe('createDatabaseAdapter', () => {
	it('serialises the sqlite adapter, so an outside query cannot join an open transaction', () => {
		expect.assertions(1);

		// #889: without the decorator a plain query runs inside whatever transaction is open on the
		// one shared connection, and its rollback undoes the write. See serializedSqliteAdapter.ts.
		expect(createDatabaseAdapter('sqlite', 'file:./dev.db')).toBeInstanceOf(
			SerializedSqliteAdapterFactory
		);
	});

	it('serialises a better-sqlite3 adapter for sqlite, not some other driver', () => {
		expect.assertions(1);

		expect(createDatabaseAdapter('sqlite', 'file:./dev.db').adapterName).toBe(
			new PrismaBetterSqlite3({ url: 'file:./dev.db' }).adapterName
		);
	});

	it('builds a pg adapter for postgresql', () => {
		expect.assertions(1);

		expect(
			createDatabaseAdapter('postgresql', 'postgresql://user:pass@localhost:5432/budgetpilot')
		).toBeInstanceOf(PrismaPg);
	});

	it('builds a mariadb adapter for mysql', () => {
		expect.assertions(1);

		expect(
			createDatabaseAdapter('mysql', 'mysql://user:pass@localhost:3306/budgetpilot')
		).toBeInstanceOf(PrismaMariaDb);
	});

	it('hands the MariaDB driver a rewritten mariadb:// URL, never the raw mysql:// one', () => {
		expect.assertions(1);

		// The driver parses connection strings against a regex anchored on `mariadb://`, and
		// quotes the whole string (password included) when it refuses one. The rewrite has to
		// happen before the URL reaches it, not merely exist as a helper.
		vi.mocked(PrismaMariaDb).mockClear();
		createDatabaseAdapter('mysql', 'mysql://user:pass@localhost:3306/budgetpilot');

		expect(vi.mocked(PrismaMariaDb)).toHaveBeenCalledWith(
			expect.stringMatching(/^mariadb:\/\/user:pass@localhost:3306\/budgetpilot\?/)
		);
	});

	// #2023. What the limits do to a silent server is silentServer.db-smoke.ts; here, that the
	// application's own client carries them, and how long they are.
	it('waits on the database longer than the longest transaction, and not without end', () => {
		expect.assertions(6);

		vi.mocked(PrismaMariaDb).mockClear();
		vi.mocked(PrismaPg).mockClear();
		createDatabaseAdapter('mysql', 'mysql://user:pass@localhost:3306/budgetpilot');
		createDatabaseAdapter('postgresql', 'postgresql://user:pass@localhost:5432/budgetpilot');

		expect(SILENCE_LIMIT_MS).toBeGreaterThan(LONG_TRANSACTION_OPTIONS.timeout);
		const query = new URL(vi.mocked(PrismaMariaDb).mock.calls[0][0] as string).searchParams;
		expect(query.get('socketTimeout')).toBe(String(SILENCE_LIMIT_MS));
		// Or the limit would cut ten unused connections every two minutes.
		expect(query.get('minimumIdle')).toBe('0');
		expect(Number(query.get('idleTimeout')) * 1000).toBeLessThan(SILENCE_LIMIT_MS);
		const config = vi.mocked(PrismaPg).mock.calls[0][0] as PoolConfig;
		expect(config.connectionTimeoutMillis).toBe(LONG_TRANSACTION_OPTIONS.maxWait);

		const setTimeout = vi.fn();
		config.onConnect?.({ connection: { stream: { setTimeout } } } as never);
		expect(setTimeout).toHaveBeenCalledExactlyOnceWith(SILENCE_LIMIT_MS, expect.any(Function));
	});

	it('leaves the last word to a limit the operator wrote in the MariaDB URL', () => {
		expect.assertions(2);

		vi.mocked(PrismaMariaDb).mockClear();
		createDatabaseAdapter(
			'mysql',
			'mysql://user:pass@localhost:3306/budgetpilot?ssl=true&socketTimeout=5000',
			{ singleConnection: true }
		);

		// The driver keeps the last value of a repeated option.
		const options = new URL(vi.mocked(PrismaMariaDb).mock.calls[0][0] as string).searchParams;
		const last = Object.fromEntries(options);
		expect(last).toMatchObject({ ssl: 'true', socketTimeout: '5000' });
		// The session that holds a GET_LOCK has to be the one the keep-alive query reaches.
		expect(last).toMatchObject({ connectionLimit: '1', minimumIdle: '1' });
	});

	it('pins the pg pool to one never-reaped connection when asked for a single connection', () => {
		expect.assertions(1);

		// pg's pool defaults are `min: 0` and `idleTimeoutMillis: 10000`, so a connection holding
		// a session-scoped advisory lock is closed ten seconds after it goes quiet, and
		// PostgreSQL releases the lock with the session. Reproduced against a real server before
		// this existed: the lock vanished from pg_locks partway through the backfill.
		vi.mocked(PrismaPg).mockClear();
		createDatabaseAdapter('postgresql', 'postgresql://user:pass@localhost:5432/budgetpilot', {
			singleConnection: true
		});

		expect(vi.mocked(PrismaPg)).toHaveBeenCalledWith(
			expect.objectContaining({
				connectionString: 'postgresql://user:pass@localhost:5432/budgetpilot',
				max: 1,
				idleTimeoutMillis: 0
			})
		);
	});
});

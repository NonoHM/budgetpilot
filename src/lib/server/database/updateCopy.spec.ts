import { execFileSync } from 'node:child_process';
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

/**
 * The parts of the copy before an update (#1752) that a real start cannot be made to meet on demand:
 * a nearly full disk, a second container migrating at the same moment, and time passing. The journey
 * itself is `updateCopyBoot.spec.ts`, on the real `boot.mjs`.
 */

const seams = vi.hoisted(() => ({
	disk: undefined as { bavail: number; bsize: number; blocks: number } | undefined,
	beforeCopy: undefined as (() => void) | undefined,
	log: vi.fn()
}));
vi.mock('node:fs', async (original) => {
	const real = await original<typeof import('node:fs')>();
	return { ...real, statfsSync: (path: string) => seams.disk ?? real.statfsSync(path) };
});
vi.mock('node:sqlite', async (original) => {
	const real = await original<typeof import('node:sqlite')>();
	class Watched extends real.DatabaseSync {
		override prepare(sql: string) {
			if (sql.startsWith('VACUUM')) seams.beforeCopy?.();
			return super.prepare(sql);
		}
	}
	return { ...real, DatabaseSync: Watched };
});
vi.mock('$lib/server/logging', async (original) => ({
	...(await original<typeof import('$lib/server/logging')>()),
	log: seams.log
}));

const { finishUpdate, prepareUpdate, updateCopyPath } = await import('./updateCopy');
const { removeExpiredUpdateCopy, removeUpdateCopyWithAccount } =
	await import('./updateCopyRetention');

const DAY_MS = 24 * 60 * 60 * 1000;
let folder: string;
let database: string;

function addRow(id: string, name = `not-shipped-${id}`): void {
	const db = new DatabaseSync(database);
	db.exec(`INSERT INTO _prisma_migrations VALUES ('${id}', '${name}', 1, NULL)`);
	db.close();
}

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'bp-update-copy-'));
	database = join(folder, 'app.db');
	const db = new DatabaseSync(database);
	db.exec(
		'CREATE TABLE _prisma_migrations (id TEXT, migration_name TEXT, finished_at, rolled_back_at)'
	);
	db.close();
	addRow('a');
	vi.stubEnv('DATABASE_URL', `file:${database}`);
	seams.disk = undefined;
	seams.beforeCopy = undefined;
	seams.log.mockClear();
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(folder, { recursive: true, force: true });
});

describe('prepareUpdate', () => {
	const size = () => readFileSync(database).length;

	it('needs twice the size of the database free, and one byte less is refused', () => {
		seams.disk = { bavail: 2 * size() - 1, bsize: 1, blocks: 1 };
		expect(prepareUpdate(database, true)).toEqual({
			outcome: 'failed',
			errorCode: 'ENOSPC',
			databaseBytes: size(),
			freeBytes: 2 * size() - 1
		});
		expect(existsSync(updateCopyPath(database))).toBe(false);
		seams.disk = { bavail: 2 * size(), bsize: 1, blocks: 1 };
		expect(prepareUpdate(database, true).outcome).toBe('copied');
	});

	it('counts the room of the copy it replaces, and still needs room for the new one beside it', () => {
		writeFileSync(updateCopyPath(database), Buffer.alloc(size()));
		seams.disk = { bavail: size() - 1, bsize: 1, blocks: 1 };
		expect(prepareUpdate(database, true).outcome).toBe('failed');
		seams.disk = { bavail: size(), bsize: 1, blocks: 1 };
		expect(prepareUpdate(database, true).outcome).toBe('copied');
	});

	it('ends an update although an older migration is no longer shipped', () => {
		// Row `a` was there before the update and names a migration this version does not ship.
		expect(prepareUpdate(database, true).outcome).toBe('copied');
		finishUpdate(database);
		expect(existsSync(`${database}.update-unfinished`)).toBe(false);
	});

	it('does not read a filesystem that reports no size at all as full', () => {
		seams.disk = { bavail: 0, bsize: 4096, blocks: 0 };
		expect(prepareUpdate(database, true).outcome).toBe('copied');
	});

	it('drops a copy that another container began to migrate under it, and decides again', () => {
		let added = 0;
		seams.beforeCopy = () => {
			if (added++ === 0) addRow('b');
		};
		expect(prepareUpdate(database, true).outcome).toBe('copied');
		expect(added).toBe(2);
	});

	it('gives each start a file of its own, readable by its own account only', () => {
		// Under a shared name, a container starting beside this one could put its half-written file
		// where this one is about to rename.
		const names: string[] = [];
		seams.beforeCopy = () => {
			const mine = readdirSync(folder).filter((name) => name.includes('partial'));
			expect(mine).toHaveLength(1);
			names.push(mine[0]);
			// What the other start does with a file it takes for a leftover: SQLite creates it anew.
			rmSync(join(folder, mine[0]));
		};
		for (let start = 0; start < 2; start++) {
			expect(prepareUpdate(database, true).outcome).toBe('copied');
			expect((statSync(updateCopyPath(database)).mode & 0o777).toString(8)).toBe('600');
		}
		expect(new Set(names).size).toBe(2);
	});

	it('leaves a locked database to `migrate deploy` when switched off', () => {
		writeFileSync(database, 'not a database, which reads as an error like a lock does');
		expect(prepareUpdate(database, true)).toMatchObject({
			outcome: 'failed',
			errorCode: 'SQLITE_NOTADB'
		});
		expect(prepareUpdate(database, false)).toEqual({ outcome: 'unreadable' });
	});

	it('refuses rather than name a copy that never matched', () => {
		let added = 0;
		seams.beforeCopy = () => addRow(`b${added++}`);
		expect(prepareUpdate(database, true)).toMatchObject({ outcome: 'failed', errorCode: 'EBUSY' });
		expect(existsSync(updateCopyPath(database))).toBe(false);
	});
});

describe('how long the copy lives', () => {
	const copyAged = (days: number) => {
		writeFileSync(updateCopyPath(database), 'copy');
		const made = new Date(Date.now() - days * DAY_MS);
		utimesSync(updateCopyPath(database), made, made);
	};
	const exists = () => existsSync(updateCopyPath(database));

	it('is the days configured: kept just before, deleted just after, and the log says why', () => {
		vi.stubEnv('BP_UPDATE_COPY_DAYS', '3');
		copyAged(2.99);
		removeExpiredUpdateCopy();
		expect(exists()).toBe(true);
		expect(seams.log).not.toHaveBeenCalled();
		copyAged(3.01);
		removeExpiredUpdateCopy();
		expect(exists()).toBe(false);
		expect(seams.log).toHaveBeenCalledExactlyOnceWith({
			event: E.updateCopyRemoved,
			attributes: { [A.updateCopyRemovalReason]: 'expired' }
		});
	});

	it('is seven days by default', () => {
		copyAged(6.99);
		removeExpiredUpdateCopy();
		expect(exists()).toBe(true);
		copyAged(7.01);
		removeExpiredUpdateCopy();
		expect(exists()).toBe(false);
	});

	it('does not run out while the update is unfinished', () => {
		expect(prepareUpdate(database, true).outcome).toBe('copied');
		addRow('b');
		// The update is to a version newer than this one, which finishes nothing.
		const marker = JSON.parse(readFileSync(`${database}.update-unfinished`, 'utf8'));
		writeFileSync(
			`${database}.update-unfinished`,
			JSON.stringify({
				...marker,
				waiting: ['99999999999999_newer'],
				newest: '99999999999999_newer'
			})
		);
		finishUpdate(database);
		copyAged(400);
		removeExpiredUpdateCopy();
		expect(exists()).toBe(true);
	});

	it('ends at once when the copy is switched off, or when an account is deleted', () => {
		copyAged(0);
		vi.stubEnv('BP_UPDATE_COPY', 'off');
		removeExpiredUpdateCopy();
		expect(exists()).toBe(false);
		vi.stubEnv('BP_UPDATE_COPY', 'on');
		copyAged(0);
		removeUpdateCopyWithAccount();
		expect(exists()).toBe(false);
		expect(seams.log.mock.calls.map(([line]) => Object.values(line.attributes)[0])).toEqual([
			'switched_off',
			'account_deleted'
		]);
	});

	it('says so when the copy cannot be deleted, and lets the deletion of the account go on', () => {
		// `rm` without `recursive` refuses a folder, whoever runs this.
		execFileSync('mkdir', [updateCopyPath(database)]);
		removeUpdateCopyWithAccount();
		expect(seams.log.mock.calls[0][0].event).toBe(E.updateCopyRemoveFailed);
	});

	it('leaves a server engine alone', () => {
		copyAged(400);
		vi.stubEnv('DATABASE_URL', 'postgresql://user:secret@host/db');
		removeUpdateCopyWithAccount();
		removeExpiredUpdateCopy();
		expect(exists()).toBe(true);
		expect(seams.log).not.toHaveBeenCalled();
	});
});

describe('every door that deletes an account', () => {
	const DELETES_AN_ACCOUNT = /\buser\s*\.\s*delete(?:Many)?\(/;
	const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
		.split('\n')
		.filter((path) => path.endsWith('.ts') && !/\.spec\.ts$|\.db-smoke\.ts$/.test(path));
	const doors = files.filter((path) => DELETES_AN_ACCOUNT.test(readFileSync(path, 'utf8')));

	it('deletes the copy after the account', () => {
		expect(doors).toEqual([
			'src/routes/admin/+page.server.ts',
			'src/routes/settings/+page.server.ts'
		]);
		for (const path of doors) {
			const source = readFileSync(path, 'utf8');
			const call = source.indexOf('removeUpdateCopyWithAccount();');
			expect(call, path).toBeGreaterThan(source.search(DELETES_AN_ACCOUNT));
		}
	});
});

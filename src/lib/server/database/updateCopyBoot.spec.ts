import { spawn, spawnSync } from 'node:child_process';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

/**
 * #1752, on the real `boot.mjs` and the real `prisma migrate deploy`, run as the image runs them.
 *
 * Each test gets an application folder of its own: the repository's code and packages, a migration
 * history the test writes, and a stand-in for the server that says it was reached. « The previous
 * version » is therefore the history before the test added to it, and the copy opens in it when it
 * holds that history, its rows and nothing newer. `scripts/docker-smoke.sh` runs the same journey in
 * the image, on the whole history.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const TIMEOUT_MS = 120_000;
let app: string;
let database: string;

const copyPath = () => `${database}.before-update`;
const markerPath = () => `${database}.update-unfinished`;
const partialPath = () => `${database}.before-update.partial-left`;
const partials = () => readdirSync(join(app, 'data')).filter((name) => name.includes('partial'));

function addMigration(name: string, sql: string): void {
	const folder = join(app, 'prisma/migrations/sqlite', name);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, 'migration.sql'), sql);
}

beforeEach(() => {
	app = realpathSync(mkdtempSync(join(homedir(), '.bp-update-copy-')));
	database = join(app, 'data', 'app.db');
	mkdirSync(join(app, 'data'));
	mkdirSync(join(app, 'build'));
	for (const file of ['boot.mjs', 'prisma.config.ts', 'package.json']) {
		copyFileSync(join(ROOT, file), join(app, file));
	}
	for (const folder of ['node_modules', 'src']) symlinkSync(join(ROOT, folder), join(app, folder));
	writeFileSync(join(app, 'build/index.js'), "console.log('SERVED');\n");
	mkdirSync(join(app, 'prisma/migrations/sqlite'), { recursive: true });
	copyFileSync(join(ROOT, 'prisma/schema.prisma'), join(app, 'prisma/schema.prisma'));
	copyFileSync(
		join(ROOT, 'prisma/migrations/sqlite/migration_lock.toml'),
		join(app, 'prisma/migrations/sqlite/migration_lock.toml')
	);
	addMigration('1_first', 'CREATE TABLE "Kept" ("label" TEXT NOT NULL);');
});
afterEach(() => {
	rmSync(app, { recursive: true, force: true });
});

const environment = (extra: NodeJS.ProcessEnv) => ({
	PATH: process.env.PATH,
	DATABASE_PROVIDER: 'sqlite',
	DATABASE_URL: `file:${database}`,
	CHECKPOINT_DISABLE: '1',
	...extra
});

function boot(extra: NodeJS.ProcessEnv = {}) {
	const { status, stdout, stderr } = spawnSync(process.execPath, ['boot.mjs'], {
		cwd: app,
		env: environment(extra),
		encoding: 'utf8',
		timeout: 60_000
	});
	return { status, stdout, stderr, served: stdout.includes('SERVED'), events: eventsOf(stdout) };
}

type Line = { event_name: string; severity_text: string } & Record<string, unknown>;
const eventsOf = (stdout: string): Line[] =>
	stdout
		.split('\n')
		.filter((line) => line.startsWith('{'))
		.map((line) => JSON.parse(line) as Line);
const named = (result: { events: Line[] }) => result.events.map((line) => line.event_name);

/** The database can stay locked for a moment after a boot that failed: without a wait,
 *  `node:sqlite` answers « database is locked » at once, seen on a slow CI runner. */
const WAIT = { timeout: 5_000 };
function sql(path: string, statement: string): void {
	const db = new DatabaseSync(path, WAIT);
	db.exec(statement);
	db.close();
}
function read(path: string): { labels: string[]; migrations: string[]; tables: string[] } {
	const db = new DatabaseSync(path, { ...WAIT, readOnly: true });
	try {
		const all = (statement: string) =>
			db
				.prepare(statement)
				.all()
				.map((row) => String(Object.values(row)[0]));
		return {
			labels: all('SELECT label FROM "Kept" ORDER BY label'),
			migrations: all('SELECT migration_name FROM _prisma_migrations ORDER BY migration_name'),
			tables: all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		};
	} finally {
		db.close();
	}
}
const PREVIOUS = {
	labels: ['before'],
	migrations: ['1_first'],
	tables: ['Kept', '_prisma_migrations']
};

/** An install running the first version, with one row. */
function install(): void {
	expect(boot().served).toBe(true);
	sql(database, `INSERT INTO "Kept" VALUES ('before')`);
}

describe('boot.mjs, the copy before an update', { timeout: TIMEOUT_MS }, () => {
	it('copies nothing on a first install, nor on a start with no migration waiting', () => {
		const first = boot();
		expect([first.status, first.served]).toEqual([0, true]);
		const second = boot();
		expect(second.served).toBe(true);
		expect(readdirSync(join(app, 'data'))).toEqual(['app.db']);
		for (const run of [first, second]) {
			expect(named(run).filter((name) => name.includes('update'))).toEqual([]);
		}
	});

	it('copies the database before the migration, readable by its own account only', () => {
		install();
		chmodSync(database, 0o644);
		addMigration('2_second', 'ALTER TABLE "Kept" ADD COLUMN "added" TEXT;');
		const run = boot();
		expect([run.status, run.served]).toEqual([0, true]);
		expect(read(copyPath())).toEqual(PREVIOUS);
		expect(read(database).migrations).toEqual(['1_first', '2_second']);
		expect((statSync(copyPath()).mode & 0o777).toString(8)).toBe('600');
		expect(readdirSync(join(app, 'data')).sort()).toEqual(['app.db', 'app.db.before-update']);
		const line = run.events.find((event) => event.event_name === E.bootUpdateCopied);
		expect(line).toMatchObject({
			[A.bootUpdateCopy]: copyPath(),
			[A.bootUpdateCopyBytes]: statSync(copyPath()).size
		});
	});

	it('includes the writes still in the write-ahead log', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		// Held open, so nothing checkpoints the row into the main file before boot reads it.
		const writer = new DatabaseSync(database);
		writer.exec(`PRAGMA journal_mode = WAL; INSERT INTO "Kept" VALUES ('in the log')`);
		const onlyMain = join(app, 'main-file-alone.db');
		copyFileSync(database, onlyMain);
		// The calibration: a plain file copy, taken now, misses the row.
		expect(read(onlyMain).labels).toEqual(['before']);
		boot();
		writer.close();
		expect(read(copyPath()).labels).toEqual(['before', 'in the log']);
	});

	it('keeps the good copy through a failed migration and two restarts, and says where it is', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		const runs = [boot(), boot(), boot()];
		expect(runs.map((run) => [run.status, run.served])).toEqual([
			[1, false],
			[1, false],
			[1, false]
		]);
		// The database is half migrated: a copy taken now would not be the previous version.
		expect(read(database).tables).toContain('Half');
		expect(read(copyPath())).toEqual(PREVIOUS);
		expect(runs.map((run) => named(run).filter((name) => name.includes('update')))).toEqual([
			[E.bootUpdateCopied],
			[E.bootUpdateCopyKept],
			[E.bootUpdateCopyKept]
		]);
	});

	it('keeps it when the failed migration is marked rolled back and fails again', () => {
		install();
		addMigration('2_fails', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		boot();
		const resolved = spawnSync(
			process.execPath,
			['node_modules/prisma/build/index.js', 'migrate', 'resolve', '--rolled-back', '2_fails'],
			{ cwd: app, env: environment({}), encoding: 'utf8' }
		);
		expect(resolved.status).toBe(0);
		const again = boot();
		expect(again.stdout + again.stderr).toContain('already exists');
		expect(read(copyPath())).toEqual(PREVIOUS);
	});

	it('keeps it when the update was cut between two migrations', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		boot();
		// What a cut leaves: the first migration finished, the next never started.
		sql(database, "DELETE FROM _prisma_migrations WHERE migration_name = '3_fails'");
		addMigration('3_fails', 'CREATE TABLE "Third" ("id" TEXT);');
		const run = boot();
		expect(run.served).toBe(true);
		expect(read(copyPath())).toEqual(PREVIOUS);
		expect(existsSync(markerPath())).toBe(false);
	});

	it('keeps it when the previous version was started in between, then the update resumed', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		boot();
		sql(database, "DELETE FROM _prisma_migrations WHERE migration_name = '3_fails'");
		const migrations = join(app, 'prisma/migrations/sqlite');
		for (const name of ['2_second', '3_fails']) renameSync(join(migrations, name), join(app, name));
		expect(boot().served).toBe(true);
		renameSync(join(app, '2_second'), join(migrations, '2_second'));
		addMigration('3_fails', 'CREATE TABLE "Third" ("id" TEXT);');
		expect(boot().served).toBe(true);
		expect(read(copyPath())).toEqual(PREVIOUS);
	});

	it('does not call a copy a database that failed before this version, then marked rolled back', () => {
		install();
		addMigration('2_fails', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		boot({ BP_UPDATE_COPY: 'off' });
		// A version older than the copy leaves no such file.
		rmSync(markerPath());
		sql(database, 'UPDATE _prisma_migrations SET rolled_back_at = 1 WHERE finished_at IS NULL');
		const run = boot();
		expect(existsSync(copyPath())).toBe(false);
		expect(named(run)).toContain(E.bootUpdateNotCopied);
	});

	it('does not give the copy of the update before for the one it could not make', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		boot();
		addMigration('3_fails', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		boot({ BP_UPDATE_COPY: 'off' });
		const run = boot();
		expect(named(run)).toContain(E.bootUpdateNotCopied);
		expect(named(run)).not.toContain(E.bootUpdateCopyKept);
	});

	const resolve = (how: '--applied' | '--rolled-back', name: string) => {
		const { status } = spawnSync(
			process.execPath,
			['node_modules/prisma/build/index.js', 'migrate', 'resolve', how, name],
			{ cwd: app, env: environment({}), encoding: 'utf8' }
		);
		expect(status).toBe(0);
	};

	it.each(['--rolled-back', '--applied'] as const)(
		'ends an update whose failed migration was resolved %s and dropped by the version after',
		(how) => {
			install();
			addMigration('2_bad', 'INSERT INTO "Missing" VALUES (1);');
			boot();
			resolve(how, '2_bad');
			rmSync(join(app, 'prisma/migrations/sqlite/2_bad'), { recursive: true });
			addMigration('3_good', 'CREATE TABLE "Third" ("id" TEXT);');
			expect(boot().served).toBe(true);
			expect(read(copyPath())).toEqual(PREVIOUS);
			expect(existsSync(markerPath())).toBe(false);
			sql(database, `INSERT INTO "Kept" VALUES ('months later')`);
			addMigration('4_next', 'CREATE TABLE "Fourth" ("id" TEXT);');
			expect(named(boot())).toContain(E.bootUpdateCopied);
			expect(read(copyPath()).labels).toEqual(['before', 'months later']);
		}
	);

	it('keeps it when the previous version ran before the version that dropped the failed migration', () => {
		install();
		addMigration('2_bad', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		boot();
		resolve('--rolled-back', '2_bad');
		rmSync(join(app, 'prisma/migrations/sqlite/2_bad'), { recursive: true });
		expect(boot().served).toBe(true);
		addMigration('3_good', 'CREATE TABLE "Third" ("id" TEXT);');
		expect(named(boot())).toContain(E.bootUpdateCopyKept);
		expect(read(copyPath())).toEqual(PREVIOUS);
		expect(existsSync(markerPath())).toBe(false);
	});

	it('is not ended by the previous version starting before the first migration ran', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		boot();
		const migrations = join(app, 'prisma/migrations/sqlite');
		const marker = readFileSync(markerPath(), 'utf8');
		// Back to the moment after the copy, then the older version starts on the same volume.
		copyFileSync(database, join(app, 'half.db'));
		copyFileSync(copyPath(), database);
		for (const name of ['2_second', '3_fails']) renameSync(join(migrations, name), join(app, name));
		expect(boot().served).toBe(true);
		expect(readFileSync(markerPath(), 'utf8')).toBe(marker);
		// The update went on beside it and was cut after its first migration.
		copyFileSync(join(app, 'half.db'), database);
		sql(database, "DELETE FROM _prisma_migrations WHERE migration_name = '3_fails'");
		renameSync(join(app, '2_second'), join(migrations, '2_second'));
		addMigration('3_fails', 'CREATE TABLE "Third" ("id" TEXT);');
		expect(boot().served).toBe(true);
		expect(read(copyPath())).toEqual(PREVIOUS);
	});

	it('does not call a copy a database half changed while switched off, then marked applied', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		addMigration('4_last', 'CREATE TABLE "Fourth" ("id" TEXT);');
		boot({ BP_UPDATE_COPY: 'off' });
		resolve('--applied', '3_fails');
		const run = boot();
		expect(run.served).toBe(true);
		expect(existsSync(copyPath())).toBe(false);
		expect(named(run)).toContain(E.bootUpdateNotCopied);
	});

	it('replaces the copy at the next update, once this one finished', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		boot();
		sql(database, `INSERT INTO "Kept" VALUES ('second')`);
		addMigration('3_third', 'CREATE TABLE "Third" ("id" TEXT);');
		boot();
		expect(read(copyPath())).toEqual({
			labels: ['before', 'second'],
			migrations: ['1_first', '2_second'],
			tables: ['Kept', 'Second', '_prisma_migrations']
		});
	});

	it('takes a fresh copy after the copy was restored and used', () => {
		install();
		addMigration('2_fails', 'CREATE TABLE "Half" ("id" TEXT); INSERT INTO "Missing" VALUES (1);');
		boot();
		renameSync(copyPath(), database);
		sql(database, `INSERT INTO "Kept" VALUES ('since the restore')`);
		boot();
		expect(read(copyPath())).toEqual({ ...PREVIOUS, labels: ['before', 'since the restore'] });
	});

	it('never calls a half-migrated database the copy, when the good one was deleted', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		boot();
		rmSync(copyPath());
		sql(database, "DELETE FROM _prisma_migrations WHERE migration_name = '3_fails'");
		const run = boot();
		expect(existsSync(copyPath())).toBe(false);
		expect(named(run)).toContain(E.bootUpdateNotCopied);
	});

	it('removes what a cut copy left, even with no migration waiting', () => {
		install();
		writeFileSync(partialPath(), 'half a copy');
		expect(boot().served).toBe(true);
		expect(existsSync(partialPath())).toBe(false);
	});

	it('is not fooled by a link at the place it writes', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		const target = join(app, 'target');
		writeFileSync(target, 'untouched');
		symlinkSync(target, partialPath());
		symlinkSync(target, copyPath());
		boot();
		expect(readFileSync(target, 'utf8')).toBe('untouched');
		expect(read(copyPath())).toEqual(PREVIOUS);
	});

	it('refuses to start when the copy cannot be made, with the database and the last copy as they were', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		// A folder where the marker goes cannot be written over, whoever runs this.
		mkdirSync(join(markerPath(), 'in-the-way'), { recursive: true });
		writeFileSync(copyPath(), 'the copy of the update before');
		const run = boot();
		expect([run.status, run.served]).toEqual([1, false]);
		const line = run.events.at(-1);
		expect([line?.event_name, line?.severity_text]).toEqual([E.bootUpdateCopyFailed, 'FATAL']);
		expect(line?.[A.bootDatabaseBytes]).toBe(statSync(database).size);
		expect(read(database)).toEqual(PREVIOUS);
		expect(readFileSync(copyPath(), 'utf8')).toBe('the copy of the update before');
		expect(partials()).toEqual([]);
		expect(boot({ BP_UPDATE_COPY: 'off' }).served).toBe(true);
	});

	it('starts as usual when a leftover cannot be removed and no migration is waiting', () => {
		install();
		mkdirSync(join(partialPath(), 'in-the-way'), { recursive: true });
		expect(boot().served).toBe(true);
	});

	it('copies nothing when switched off, and says the way back is a backup', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		const run = boot({ BP_UPDATE_COPY: 'off' });
		expect(run.served).toBe(true);
		expect(existsSync(copyPath())).toBe(false);
		expect(named(run)).toContain(E.bootUpdateNotCopied);
		expect(named(boot({ BP_UPDATE_COPY: 'off' }))).not.toContain(E.bootUpdateNotCopied);
	});

	it('counts the days from the end of the update, not from its first attempt', () => {
		install();
		addMigration('2_second', 'CREATE TABLE "Second" ("id" TEXT);');
		addMigration('3_fails', 'INSERT INTO "Missing" VALUES (1);');
		boot();
		const longAgo = new Date('2020-01-01T00:00:00Z');
		utimesSync(copyPath(), longAgo, longAgo);
		sql(database, "DELETE FROM _prisma_migrations WHERE migration_name = '3_fails'");
		addMigration('3_fails', 'CREATE TABLE "Third" ("id" TEXT);');
		const before = Date.now();
		expect(boot().served).toBe(true);
		expect(statSync(copyPath()).mtimeMs).toBeGreaterThan(before - 2000);
	});

	it.each([50, 400, 800, 1200, 1600])(
		'survives a kill %i ms into the update: the next starts end it, and the copy is the previous version',
		async (delay) => {
			install();
			const names = Array.from({ length: 30 }, (_, index) => String(index + 10));
			for (const name of names)
				addMigration(`${name}_more`, `CREATE TABLE "T${name}" ("id" TEXT);`);
			const child = spawn(process.execPath, ['boot.mjs'], {
				cwd: app,
				env: environment({}),
				stdio: 'ignore',
				detached: true
			});
			const ended = new Promise((done) => child.on('close', done));
			await new Promise((done) => setTimeout(done, delay));
			try {
				// The group: `migrate deploy` and its engine are children, and a stopped container ends all.
				process.kill(-(child.pid as number), 'SIGKILL');
			} catch {
				// Finished before the delay: the same assertions hold.
			}
			await ended;
			boot();
			boot();
			expect(read(copyPath())).toEqual(PREVIOUS);
			expect(partials()).toEqual([]);
		}
	);
});

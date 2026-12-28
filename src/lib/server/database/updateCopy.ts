import {
	closeSync,
	fsyncSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statfsSync,
	statSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrationsPathFor, normalizeDatabaseUrl } from './provider.ts';

/**
 * The copy of a SQLite database that `boot.mjs` makes before an update changes it (#1752).
 *
 * A migration cannot be undone, so the way back to the previous version is the database as that
 * version left it. Beside the database file:
 *
 * - `.before-update`: the copy, one, the last.
 * - `.before-update.partial`: a copy being written. Never the copy: it is renamed once complete.
 * - `.update-unfinished`: written before the migrations run and removed once they all have. It holds
 *   the ids of the migration rows the copy was made with, which is how a later start tells a
 *   database that some of this update already changed (Prisma writes a migration's row before its
 *   SQL) from one still as the previous version left it, or put back so.
 *
 * Imported by `boot.mjs` as TypeScript source: erasable syntax only, relative imports only, nothing
 * but Node's own modules and `provider.ts`.
 */

export const UPDATE_COPY_ENV = 'BP_UPDATE_COPY';
export const UPDATE_COPY_VALUES = ['on', 'off'] as const;
export const DEFAULT_UPDATE_COPY = 'on';

/**
 * What boot does with `BP_UPDATE_COPY`, before the server's boot check has read it. A value outside
 * the two copies, the safe side; the boot check then refuses to start on it.
 */
export const isUpdateCopyOn = (env: Record<string, string | undefined>): boolean =>
	env[UPDATE_COPY_ENV]?.trim() !== 'off';

const FILE_SCHEME = 'file:';

/** The database file, or undefined for a server engine. */
export function sqliteFile(databaseUrl: string | undefined): string | undefined {
	const url = normalizeDatabaseUrl(databaseUrl);
	return url?.startsWith(FILE_SCHEME) ? url.slice(FILE_SCHEME.length) : undefined;
}

export const updateCopyPath = (database: string): string => `${database}.before-update`;
const partialPath = (database: string): string => `${updateCopyPath(database)}.partial`;
const markerPath = (database: string): string => `${database}.update-unfinished`;

export interface MigrationRow {
	id: string;
	name: string;
	finished: boolean;
	rolledBack: boolean;
}

export const MIGRATION_ROWS_SQL =
	'SELECT id, migration_name, finished_at, rolled_back_at FROM _prisma_migrations';

export const toMigrationRow = (row: Record<string, unknown>): MigrationRow => ({
	id: String(row.id),
	name: String(row.migration_name),
	finished: row.finished_at !== null,
	rolledBack: row.rolled_back_at !== null
});

/** Whether `prisma migrate deploy` has something to run. No row at all is a first install. */
export function isUpdateWaiting(
	provider: Parameters<typeof migrationsPathFor>[0],
	rows: readonly MigrationRow[]
): boolean {
	if (rows.length === 0) return false;
	const applied = appliedNames(rows);
	return [...shippedNames(provider)].some((name) => !applied.has(name));
}

const appliedNames = (rows: readonly MigrationRow[]): Set<string> =>
	new Set(rows.filter((row) => row.finished && !row.rolledBack).map((row) => row.name));

const shippedNames = (provider: Parameters<typeof migrationsPathFor>[0]): Set<string> =>
	new Set(
		readdirSync(migrationsPathFor(provider), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
	);

export type UpdateCopy =
	| { outcome: 'nothing-waiting' }
	| { outcome: 'copied'; copy: string; bytes: number }
	/** This update already changed the database: the copy made before it stays. */
	| { outcome: 'kept'; copy: string; madeAt: Date }
	/** The same, and that copy is gone. The database is no longer what a copy is for. */
	| { outcome: 'too-late' }
	| { outcome: 'off' }
	| { outcome: 'failed'; errorCode?: string; databaseBytes: number; freeBytes?: number };

/**
 * Called before `prisma migrate deploy`. After `copied` or `kept`, the caller runs the migrations and
 * then calls `finishUpdate`. After `failed` it must not run them: nothing was changed.
 */
export function prepareUpdate(database: string, copyWanted: boolean): UpdateCopy {
	let databaseBytes = 0;
	try {
		databaseBytes = sizeOf(database) + sizeOf(`${database}-wal`);
		discardPartial(database);
		// A second container on the same volume can start migrating between the reading and the copy.
		// The copy then holds rows the reading did not, and everything is decided again.
		for (let attempt = 0; attempt < 3; attempt++) {
			const rows = sizeOf(database) === 0 ? [] : readMigrationRows(database);
			if (!isUpdateWaiting('sqlite', rows)) {
				finishUpdate(database);
				return { outcome: 'nothing-waiting' };
			}
			const ids = rows.map((row) => row.id);
			if (hasUpdateBegun(database, rows)) {
				const copy = updateCopyPath(database);
				// With no marker, a copy here belongs to an update before this one.
				const made = readMarker(database) && statSync(copy, { throwIfNoEntry: false });
				return made ? { outcome: 'kept', copy, madeAt: made.mtime } : { outcome: 'too-late' };
			}
			if (!copyWanted) return { outcome: 'off' };

			const freeBytes = freeBytesBeside(database);
			// Twice: the copy, then the room a migration needs to rebuild a table. A copy that took the
			// last of the disk would turn an update that had room into one that fails halfway.
			// The copy it replaces gives its own room back.
			const replaced = sizeOf(updateCopyPath(database));
			if (
				freeBytes !== undefined &&
				(freeBytes < databaseBytes || freeBytes + replaced < 2 * databaseBytes)
			) {
				return { outcome: 'failed', errorCode: 'ENOSPC', databaseBytes, freeBytes };
			}
			writePartial(database);
			if (sameIds(ids, readMigrationRows(partialPath(database)))) {
				writeMarker(database, ids);
				const copy = updateCopyPath(database);
				renameSync(partialPath(database), copy);
				syncFolder(database);
				return { outcome: 'copied', copy, bytes: sizeOf(copy) };
			}
			discardPartial(database);
		}
		return { outcome: 'failed', errorCode: 'EBUSY', databaseBytes };
	} catch (caught) {
		discardPartial(database);
		return { outcome: 'failed', errorCode: errorCodeOf(caught), databaseBytes };
	}
}

/**
 * Every migration has run. The copy's days are counted from here, so an update that took a week to
 * get through still leaves its way back. Does nothing when no update was under way, nor when the
 * database holds a migration this version does not ship: that is the previous version started again
 * in the middle of an update, which has nothing to run and has finished nothing.
 *
 * Never throws: the database is up to date, and the next start tries again.
 */
export function finishUpdate(database: string): void {
	try {
		if (statSync(markerPath(database), { throwIfNoEntry: false }) === undefined) return;
		const known = shippedNames('sqlite');
		const before = new Set(readMarker(database));
		const added = readMigrationRows(database).filter((row) => !before.has(row.id));
		if (added.some((row) => !known.has(row.name))) return;
		if (sizeOf(updateCopyPath(database)) > 0) {
			const now = new Date();
			utimesSync(updateCopyPath(database), now, now);
		}
		rmSync(markerPath(database), { force: true });
	} catch {
		// See above.
	}
}

/** Removes the copy. True when there was one. */
export function removeUpdateCopy(database: string): boolean {
	if (statSync(updateCopyPath(database), { throwIfNoEntry: false }) === undefined) return false;
	rmSync(updateCopyPath(database), { force: true });
	return true;
}

/** The same once the copy is older than that, and never while its update is unfinished. */
export function removeUpdateCopyOlderThan(database: string, ageMs: number): boolean {
	if (statSync(markerPath(database), { throwIfNoEntry: false }) !== undefined) return false;
	const copy = statSync(updateCopyPath(database), { throwIfNoEntry: false });
	if (copy === undefined || Date.now() - copy.mtimeMs < ageMs) return false;
	return removeUpdateCopy(database);
}

/**
 * True when a migration of the update under way has started: the database holds every row the marker
 * names and more. Equal, or not a continuation, is a database that was put back.
 *
 * A migration that started and never finished says the same with no marker, marked rolled back or
 * not: `migrate resolve` records that decision and undoes none of the SQL that ran.
 */
function hasUpdateBegun(database: string, rows: readonly MigrationRow[]): boolean {
	const applied = appliedNames(rows);
	if (rows.some((row) => !applied.has(row.name))) return true;
	const before = readMarker(database);
	if (before === undefined) return false;
	const now = new Set(rows.map((row) => row.id));
	return now.size > before.length && before.every((id) => now.has(id));
}

function readMigrationRows(file: string): MigrationRow[] {
	// Not read-only: a journal left by a killed process has to be rolled back before a first read.
	const db = new DatabaseSync(file, { timeout: 10_000 });
	try {
		const table = db.prepare(
			"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_prisma_migrations'"
		);
		return table.get() ? db.prepare(MIGRATION_ROWS_SQL).all().map(toMigrationRow) : [];
	} finally {
		db.close();
	}
}

/**
 * `VACUUM INTO` reads the database in one transaction, its write-ahead log included, and leaves out
 * the pages of deleted rows. The file exists first, so it is never readable by another account, and
 * `wx` never follows a link. It is synced here because SQLite does not (`src/vacuum.c`,
 * PAGER_SYNCHRONOUS_OFF).
 */
function writePartial(database: string): void {
	const partial = partialPath(database);
	closeSync(openSync(partial, 'wx', 0o600));
	const db = new DatabaseSync(database, { timeout: 10_000 });
	try {
		db.prepare('VACUUM INTO ?').run(partial);
	} finally {
		db.close();
	}
	sync(partial);
}

/** What cannot be removed is met again, and reported, by `writePartial`, if a copy is needed at all. */
function discardPartial(database: string): void {
	try {
		rmSync(partialPath(database), { force: true });
	} catch {
		// See above.
	}
}

// A marker cut while being written reads as none, which is right: no migration has run yet.
function writeMarker(database: string, ids: readonly string[]): void {
	rmSync(markerPath(database), { force: true });
	writeFileSync(markerPath(database), JSON.stringify(ids), {
		flag: 'wx',
		mode: 0o600,
		flush: true
	});
}

function readMarker(database: string): string[] | undefined {
	try {
		const ids: unknown = JSON.parse(readFileSync(markerPath(database), 'utf8'));
		return Array.isArray(ids) ? ids.map(String) : undefined;
	} catch {
		return undefined;
	}
}

function sameIds(ids: readonly string[], rows: readonly MigrationRow[]): boolean {
	const copied = new Set(rows.map((row) => row.id));
	return copied.size === ids.length && ids.every((id) => copied.has(id));
}

function sync(file: string): void {
	const descriptor = openSync(file, 'r');
	try {
		fsyncSync(descriptor);
	} finally {
		closeSync(descriptor);
	}
}

// The rename itself has to survive a power cut. Windows cannot open a folder, and needs no such step.
function syncFolder(database: string): void {
	if (process.platform !== 'win32') sync(path.dirname(database));
}

const sizeOf = (file: string): number => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/** Undefined where the filesystem does not say, as some network mounts do not. */
function freeBytesBeside(database: string): number | undefined {
	const { bavail, bsize, blocks } = statfsSync(path.dirname(database));
	return blocks === 0 ? undefined : bavail * bsize;
}

const SQLITE_CODES: Record<number, string> = {
	5: 'SQLITE_BUSY',
	8: 'SQLITE_READONLY',
	10: 'SQLITE_IOERR',
	11: 'SQLITE_CORRUPT',
	13: 'SQLITE_FULL',
	14: 'SQLITE_CANTOPEN',
	26: 'SQLITE_NOTADB'
};

/** A code only, never the message, which can name a path or quote a statement. */
function errorCodeOf(caught: unknown): string | undefined {
	const { errcode, code } = caught as { errcode?: unknown; code?: unknown };
	// The low byte is SQLite's primary code; the rest says which operation met it.
	if (typeof errcode === 'number') return SQLITE_CODES[errcode & 0xff] ?? 'SQLITE_ERROR';
	return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : undefined;
}

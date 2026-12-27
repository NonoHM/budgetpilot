import { DatabaseSync } from 'node:sqlite';

/**
 * Opens a SQLite file the running app may be writing to at the same moment. Node waits 0 ms for a
 * lock by default, so the test failed with « database is locked » whenever the app was mid-write.
 */
export function openSqlite(file: string, options: { readOnly?: boolean } = {}): DatabaseSync {
	return new DatabaseSync(file, { ...options, timeout: 5_000 });
}

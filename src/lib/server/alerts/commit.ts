import type { TransactionClient } from '$lib/server/auth';
import { isUniqueConstraintViolation, withConcurrentWriteRetry } from '$lib/server/database/upsert';

/**
 * Runs the write of a new way out in one transaction. The route passes the one that also judges the
 * session again: the test has just waited on another server, and the session may have ended meanwhile.
 */
export type Commit = <T>(change: (tx: TransactionClient) => Promise<T>) => Promise<T>;

/** `commit` runs again on an engine abort; two first ways out at once can also collide on the row. */
export const committed = <T>(
	commit: Commit,
	change: (tx: TransactionClient) => Promise<T>
): Promise<T> => withConcurrentWriteRetry(() => commit(change), isUniqueConstraintViolation);

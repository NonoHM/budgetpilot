import { prisma } from '$lib/server/db';
import { errorFields, log } from '$lib/server/logging';
import { EVENT as E } from '$lib/server/logging/names';
import { resolveDatabaseProvider } from './provider';

/**
 * Tells SQLite how many rows each index value holds, so it picks the index that reads the fewest
 * (#1900). PostgreSQL and MariaDB gather these figures by themselves; SQLite never does, and
 * without them it takes `userId = ?` for about ten rows. Asked for 500 rows by id, it then went
 * through the member's 1,000,000 instead: Transactions took 37 s, and 2.3 s with the figures.
 *
 * The figures are averages over the members: one with very many rows among hundreds who have a few
 * dozen can still get the slow index.
 */

const HOUR_MS = 60 * 60 * 1000;

/**
 * SQLite's own advice for a server that stays up: once at the start, then again as the data grows
 * (sqlite.org/lang_analyze.html, section 2.1). 0x02 counts only a table that has a new index or
 * whose size changed tenfold, so most runs count nothing; 0x10000 looks at every table. Without
 * 0x10, which stops the count after a few hundred rows: it then wrote 401 rows for a member who has
 * 1,000,000, and the wrong index came back.
 *
 * A count holds every request while it runs, 2 s for 1,000,000 rows: at the start nobody is there
 * yet, and later it takes a tenfold change to happen again.
 */
const OPTIMIZE = 'PRAGMA optimize=0x10002';

let timer: ReturnType<typeof setInterval> | undefined;

/** At start, before anyone waits on it, then every hour. Never holds the start back by failing. */
export async function startPlannerStats(): Promise<void> {
	if (resolveDatabaseProvider(process.env) !== 'sqlite') return;
	await refreshPlannerStats();
	timer ??= setInterval(() => void refreshPlannerStats(), HOUR_MS);
	timer.unref();
}

export async function refreshPlannerStats(): Promise<void> {
	try {
		await prisma.$queryRawUnsafe(OPTIMIZE);
	} catch (caught) {
		log({ event: E.plannerStatsFailed, attributes: errorFields(caught) });
	}
}

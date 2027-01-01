/**
 * How long the database has to let go of its connections. With the image's SHUTDOWN_TIMEOUT of 6 s
 * before it, the whole stop fits in the 10 s Docker allows before it kills the process.
 */
export const STOP_LIMIT_MS = 2_000;

type StoppingProcess = Pick<NodeJS.EventEmitter, 'once'> & { exit: (code: number) => unknown };

/**
 * Closes the database connections once the HTTP server has closed (#1096). An open pool keeps the
 * process alive, so every stop on PostgreSQL and MariaDB ended on Docker's SIGKILL.
 *
 * A database that no longer answers does not close either, and work that outlived its request may
 * still hold a connection: past the limit the process ends anyway. A transaction not yet
 * committed is then undone whole, as it was on SIGKILL. 'exit' still runs, which writes the last log lines.
 */
export function closeDatabaseOnStop(
	client: { $disconnect: () => Promise<unknown> },
	proc: StoppingProcess = process
): void {
	proc.once('sveltekit:shutdown', () => {
		// Not a reason to stay alive itself: without connections left, the process ends before it.
		setTimeout(() => proc.exit(0), STOP_LIMIT_MS).unref();
		client.$disconnect().catch(() => {});
	});
}

/**
 * Stands for the requests that wait while a long read runs: `served()` counts the turns of the event
 * loop they were given so far. A fake Prisma answers in microtasks, as SQLite's driver does, so only
 * a real pause in the code under test raises it (#1876).
 */
export function otherRequests(): { served: () => number } {
	let turns = 0;
	const next = () => {
		turns += 1;
		if (turns < 100) setImmediate(next);
	};
	setImmediate(next);
	return { served: () => turns };
}

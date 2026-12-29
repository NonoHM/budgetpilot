/**
 * One job at a time in this process, and one per member in the line, so a member who asks for thirty
 * files does not make the others wait for all of them (ASVS v5.0.0-15.2.2). For work whose memory
 * adds up, and that ends on its own: a job that waited for whoever reads the answer would let a slow
 * reader hold the line.
 */
const lastOf = new Map<string, Promise<unknown>>();
let last: Promise<unknown> = Promise.resolve();

export function oneAtATime<T>(member: string, work: () => Promise<T>): Promise<T> {
	const turn = (lastOf.get(member) ?? Promise.resolve()).then(() => {
		const mine = last.then(work);
		// Its end, never its result: the last file would stay in memory.
		last = mine.then(
			() => {},
			() => {}
		);
		return mine;
	});
	const done = turn
		.catch(() => {})
		.then(() => {
			if (lastOf.get(member) === done) lastOf.delete(member);
		});
	lastOf.set(member, done);
	return turn;
}

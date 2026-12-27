import { MAX_RECEIPT_BYTES, MAX_RECEIPTS_PER_MEMBER } from '$lib/domain/receipts/limits';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { memberQuotaBytes } from './quota';

/**
 * What a member may have the server receive (#1459, ASVS v5.0.0-2.4.1). The quotas bound what is
 * KEPT; this bounds the work and the memory of a loop, or of a hundred files sent at once.
 *
 * A form is held whole in memory while it is read, so the place is taken BEFORE its body is: what
 * waits here is a connection, not a file. Counted in this process, like the memory it protects, and
 * not in the login attempts table, where a restore would write thousands of rows.
 */

const WINDOW_MS = 15 * 60 * 1000;
/** Twice what one account can hold, so a restore made again from the start is never refused. */
const ACCOUNTS_PER_WINDOW = 2;
const MAX_AT_ONCE = 4;
/** Two transactions filled at the same time, from two tabs. */
const MAX_PER_MEMBER = 20;

type Member = { since: number; files: number; bytes: number; here: number; last: Promise<unknown> };
const members = new Map<string, Member>();

let running = 0;
const waiting: (() => void)[] = [];

/** `receive` reads the form and stores the file. Null when it was refused, and nothing was read. */
export async function throughUploadGate<T>(
	userId: string,
	request: Request,
	receive: () => Promise<T>
): Promise<T | null> {
	const member = memberOf(userId);
	const full =
		member.here >= MAX_PER_MEMBER ||
		member.files >= ACCOUNTS_PER_WINDOW * MAX_RECEIPTS_PER_MEMBER ||
		member.bytes >= ACCOUNTS_PER_WINDOW * memberQuotaBytes();
	if (full) {
		logWorkRateLimited('RECEIPT', { counter: 'subject' }, userId);
		return null;
	}
	member.files += 1;
	// A browser always says the length of a form. One left unsaid is taken to be the largest.
	member.bytes += Number(request.headers.get('content-length') ?? MAX_RECEIPT_BYTES);
	member.here += 1;
	const turn = member.last.then(() => atOnce(receive));
	member.last = turn.catch(() => {});
	try {
		return await turn;
	} finally {
		member.here -= 1;
	}
}

function memberOf(userId: string): Member {
	const now = Date.now();
	for (const [id, { since, here }] of members) {
		if (here === 0 && now - since >= WINDOW_MS) members.delete(id);
	}
	const known = members.get(userId) ?? { since: now, files: 0, bytes: 0, here: 0, last: Promise.resolve() }; // prettier-ignore
	if (now - known.since >= WINDOW_MS) Object.assign(known, { since: now, files: 0, bytes: 0 });
	members.set(userId, known);
	return known;
}

async function atOnce<T>(receive: () => Promise<T>): Promise<T> {
	if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
	else running += 1;
	try {
		return await receive();
	} finally {
		// The place goes straight to the next one, or back.
		const next = waiting.shift();
		if (next) next();
		else running -= 1;
	}
}

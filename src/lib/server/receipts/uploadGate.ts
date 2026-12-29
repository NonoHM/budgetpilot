import { MAX_RECEIPT_BYTES, MAX_RECEIPTS_PER_MEMBER } from '$lib/domain/receipts/limits';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { memberQuotaBytes } from './quota';

/**
 * What a member may have the server receive (#1459, ASVS v5.0.0-2.4.1). The quotas bound what is
 * KEPT; this bounds the work and the memory of a loop, or of a hundred files sent at once.
 *
 * A form is held whole in memory while it is read, so the place is taken BEFORE its body is: what
 * waits here is a connection, not a file. Counted in this process, like the memory it protects, and
 * not in the login attempts table, where a restore would write thousands of rows. Nothing is shared
 * between members: a place they had to compete for could be held by whoever sends slowly.
 */

const WINDOW_MS = 15 * 60 * 1000;
/** Twice what one account can hold: a restore of a full account, and most of the same one made again. */
const ACCOUNTS_PER_WINDOW = 2;
/** Two transactions filled at the same time, from two tabs. */
const MAX_PER_MEMBER = 20;

type Member = { since: number; files: number; bytes: number; here: number; last: Promise<unknown> };
const members = new Map<string, Member>();

/**
 * `receive` reads the file and stores it. Null when it was refused, and nothing was read.
 *
 * The API has a door of its own (#1802): files go through one after the other, so a script that sends
 * slowly, or a leaked token that never stops, would hold up what the member adds on the page.
 */
export async function throughUploadGate<T>(
	userId: string,
	request: Request,
	receive: () => Promise<T>,
	door: 'page' | 'api' = 'page'
): Promise<T | null> {
	const member = memberOf(`${door}:${userId}`);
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
	member.bytes += Number(request.headers.get('content-length')) || MAX_RECEIPT_BYTES;
	member.here += 1;
	const turn = member.last.then(() => receive());
	member.last = turn.catch(() => {});
	try {
		return await turn;
	} finally {
		member.here -= 1;
	}
}

function memberOf(key: string): Member {
	const now = Date.now();
	for (const [id, { since, here }] of members) {
		if (here === 0 && now - since >= WINDOW_MS) members.delete(id);
	}
	const known = members.get(key) ?? { since: now, files: 0, bytes: 0, here: 0, last: Promise.resolve() }; // prettier-ignore
	members.set(key, known);
	return known;
}

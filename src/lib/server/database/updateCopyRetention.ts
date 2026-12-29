import { readChoiceSetting, readIntegerSetting } from '$lib/server/env/readSetting';
import { errorFields, log } from '$lib/server/logging';
import type { UpdateCopyRemovalReason } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { resolveImageDatabaseUrl } from './provider';
import { removeUpdateCopy, removeUpdateCopyOlderThan, sqliteFile } from './updateCopy';

/**
 * How long the copy made before an update lives (#1752). It holds what members delete afterwards, so
 * the server deletes it after `BP_UPDATE_COPY_DAYS`, and at once when an account is deleted: those
 * screens say « deleted for good ». `updateCopy.ts` makes it, before the server exists.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

let timer: ReturnType<typeof setInterval> | undefined;

/** At start, then once a day. A restart is not needed for the last day to count. */
export function startUpdateCopyRetention(): void {
	removeExpiredUpdateCopy();
	timer ??= setInterval(removeExpiredUpdateCopy, DAY_MS);
	timer.unref();
}

export function removeExpiredUpdateCopy(): void {
	if (readChoiceSetting('BP_UPDATE_COPY') === 'off') {
		remove('switched_off', (database) => removeUpdateCopyOlderThan(database, 0));
		return;
	}
	const kept = readIntegerSetting('BP_UPDATE_COPY_DAYS') * DAY_MS;
	remove('expired', (database) => removeUpdateCopyOlderThan(database, kept));
}

/** Called by every door that deletes an account, after its commit. */
export function removeUpdateCopyWithAccount(): void {
	remove('account_deleted', removeUpdateCopy);
}

/** Never throws: the deletion or the start it follows is already done. */
function remove(reason: UpdateCopyRemovalReason, from: (database: string) => boolean): void {
	try {
		const database = sqliteFile(resolveImageDatabaseUrl(process.env.DATABASE_URL).databaseUrl);
		if (database === undefined || !from(database)) return;
		log({ event: E.updateCopyRemoved, attributes: { [A.updateCopyRemovalReason]: reason } });
	} catch (caught) {
		log({ event: E.updateCopyRemoveFailed, attributes: errorFields(caught) });
	}
}

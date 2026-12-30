import { SETTINGS } from './settings.ts';

/** What the image and every Compose file wrote before 1.7, sized for a backup of 20 MB. */
const SHIPPED_BEFORE = '21000000';

/** A backup travels in a form: this is the room for the rest of it. */
export const FORM_ROOM_BYTES = 1_000_000;

/**
 * The `BODY_SIZE_LIMIT` the server starts with (#1738). `boot.mjs` calls it before the Node adapter
 * reads the variable, once and for the life of the process, so it has to fit the largest backup an
 * administrator may allow later. An update does not rewrite an operator's Compose file: the value
 * those files carried is taken for the one shipped now. Any other was chosen, and is kept.
 */
export const bodySizeLimitAtStart = (written: string | undefined): string | undefined =>
	written?.trim() === SHIPPED_BEFORE
		? String(SETTINGS.BP_BACKUP_MAX_MB.max * 1_000_000 + FORM_ROOM_BYTES)
		: written;

/**
 * The largest file a form can bring under the limit in force. Read as the Node adapter reads it: a
 * number, of bytes or of K, M or G, and 512 KB when none is written.
 */
export function largestUploadBytes(written = process.env.BODY_SIZE_LIMIT ?? '512K'): number {
	const unit = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[written.slice(-1).toUpperCase()];
	const limit = Number(unit ? written.slice(0, -1) : written) * (unit ?? 1);
	return limit - Math.min(FORM_ROOM_BYTES, limit / 10);
}

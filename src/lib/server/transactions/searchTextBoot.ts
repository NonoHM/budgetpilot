import { prisma } from '$lib/server/db';
import { withBootBackfillLock } from '$lib/server/database/advisoryLock';
import { log, logBackfillLockWait } from '$lib/server/logging';
import { ATTRIBUTE, EVENT } from '$lib/server/logging/names';
import { hasPendingSearchTexts, runSearchTextBackfill } from './searchTextBackfill';

const REPORT_EVERY = 50_000;

/**
 * Before the server listens, and a failure stops the start, like the other backfills: a row without
 * its text is missing from every search, and nothing on the screen says so.
 *
 * Counts only in the log: the text is the transaction's own label.
 */
export async function ensureSearchTextsBackfilled(): Promise<void> {
	if (!(await hasPendingSearchTexts(prisma))) return;

	await withBootBackfillLock(
		'search-text',
		async () => {
			if (!(await hasPendingSearchTexts(prisma))) return;

			const name = { [ATTRIBUTE.backfillName]: 'search_text' } as const;
			log({ event: EVENT.backfillStarted, attributes: name });
			let reported = 0;
			const written = await runSearchTextBackfill({
				prisma,
				// A start that takes minutes without a word looks like one that hangs.
				onProgress: (done) => {
					if (done - reported < REPORT_EVERY) return;
					reported = done;
					log({
						event: EVENT.backfillProgress,
						attributes: {
							...name,
							[ATTRIBUTE.backfillStage]: 'keys',
							[ATTRIBUTE.backfillCount]: done
						}
					});
				}
			});
			log({
				event: EVENT.backfillCompleted,
				attributes: { ...name, [ATTRIBUTE.backfillCount]: written }
			});
		},
		{ onWait: logBackfillLockWait }
	);
}

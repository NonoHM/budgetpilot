import { log } from '$lib/server/logging';
import type { PricesRun } from '$lib/server/prices/refresh';
import { ATTRIBUTE as A, EVENT as E } from './names.ts';

/** One run (#1955): counts and closed values, never a code, which says what a member holds. */
export function logPricesRead(run: Extract<PricesRun, { source: string }>): void {
	log({
		event: E.pricesFetch,
		attributes: {
			[A.pricesSource]: run.source,
			[A.pricesOutcome]: run.outcome,
			[A.pricesTaken]: run.taken,
			[A.pricesRefused]: run.refused
		}
	});
}

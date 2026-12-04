import { log } from '$lib/server/logging';
import type { RefreshOutcome } from '$lib/server/money/referenceRates';
import { ATTRIBUTE as A, EVENT as E } from './names.ts';

/** One ECB request (#1452): closed values and counts, never a rate, a URL or a response byte. */
export function logReferenceRatesFetch(
	result: Extract<RefreshOutcome, { outcome: 'stored' | 'failed' }>
): void {
	const stored = result.outcome === 'stored';
	log({
		event: E.ratesFetch,
		attributes: {
			[A.ratesFile]: result.file,
			[A.ratesOutcome]: stored ? 'stored' : result.reason,
			[A.ratesStored]: stored ? result.stored : 0,
			[A.ratesRefused]: stored ? result.refused : 0,
			[A.ratesSkipped]: stored ? result.skipped : 0
		}
	});
}

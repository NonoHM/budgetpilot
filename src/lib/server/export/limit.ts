import { error, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { claimExport } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';

/**
 * Counts one export, or answers 429. Every export route calls it, whatever the format, after its
 * request is known to be usable and before it reads a row.
 */
export async function countExport(
	userId: string,
	event: Pick<RequestEvent, 'getClientAddress' | 'request'>
): Promise<void> {
	const trip = await claimExport(userId, resolveClientAddress(event));
	if (trip) {
		logWorkRateLimited('EXPORT', trip, userId);
		return error(429, m.export_error_rate());
	}
}

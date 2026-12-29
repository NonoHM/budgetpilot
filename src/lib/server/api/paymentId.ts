import { createHash } from 'node:crypto';
import type { UpcomingBillRowView } from '$lib/server/upcoming-bills/service';

/**
 * What names a payment of `GET /recurring` (#1801), which has no row of its own: its day, then a hash
 * of the member, the stream and the first payment the stream was found from. A script gives it back;
 * the month is worked out again and the id looked up in it, so it carries nothing that is trusted.
 *
 * Two payments of one stream on one day are both settled ones: their order tells them apart.
 */
export function paymentIds(userId: string, rows: readonly UpcomingBillRowView[]): string[] {
	const seen = new Map<string, number>();
	return rows.map(({ dateIso, scheduledId, actionPayload }) => {
		const { direction, normalizedLabel, anchorTransactionIds } = actionPayload;
		const [first = ''] = JSON.parse(anchorTransactionIds) as string[];
		const stream = [userId, direction, normalizedLabel, scheduledId ?? '', first].join('\n');
		const id = `${dateIso}-${createHash('sha256').update(stream).digest('hex').slice(0, 24)}`;
		const before = seen.get(id) ?? 0;
		seen.set(id, before + 1);
		return before === 0 ? id : `${id}-${before + 1}`;
	});
}

/** The month a payment id is in, or null for a text that is no such id. */
export function monthOfPaymentId(id: string): string | null {
	return /^(\d{4}-(?:0[1-9]|1[0-2]))-\d{2}-[0-9a-f]{24}(?:-\d{1,3})?$/.exec(id)?.[1] ?? null;
}

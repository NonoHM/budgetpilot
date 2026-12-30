import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { LONG_TRANSACTION_OPTIONS } from '$lib/server/dbTransaction';
import { lockMember } from './lockMember';
import { withConcurrentWriteRetry } from './upsert';

/**
 * Runs `write` in one transaction under the member's lock, whole again when the engine aborts it.
 * What `write` reads is what is there when it writes: a row found before it has to be read again.
 */
export function withMemberLock<T>(
	userId: string,
	write: (tx: TransactionClient) => Promise<T>,
	retryable?: (caught: unknown) => boolean
): Promise<T> {
	return withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				await lockMember(tx, userId);
				return write(tx);
			}, LONG_TRANSACTION_OPTIONS),
		retryable
	);
}

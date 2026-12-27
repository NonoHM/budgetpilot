import { errorFields, log } from '$lib/server/logging';
import type { ReceiptOperation } from './events.ts';
import { ATTRIBUTE as A, EVENT as E } from './names.ts';

/** The disk's answer as its error code (#1459): never the path, which holds a member's id. */
export function logReceiptStorageFailed(operation: ReceiptOperation, caught: unknown): void {
	log({
		event: E.receiptStorageFailed,
		attributes: { ...errorFields(caught), [A.receiptOperation]: operation }
	});
}

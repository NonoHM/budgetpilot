/** How many files one transaction may carry: an invoice, its warranty, photos of a long ticket. */
export const MAX_RECEIPTS_PER_TRANSACTION = 10;

/**
 * How many a member may keep. The byte quota is the operator's (`BP_RECEIPTS_MEMBER_QUOTA_MB`); this
 * bounds the many tiny files it does not, and the work a restore does row by row.
 */
export const MAX_RECEIPTS_PER_MEMBER = 5000;

/** The hard ceiling of `BP_RECEIPT_MAX_MB`, so no stored receipt is larger whatever the setting was. */
export const MAX_RECEIPT_BYTES = 20_000_000;

/**
 * How many bytes of receipts one export takes: all that a member keeps with the default quota. The
 * browser holds the whole download before it saves it. A backup has no such bound.
 */
export const MAX_EXPORTED_RECEIPT_BYTES = 1_024_000_000;

/** How many transactions are proposed for a receipt that waits: what a window shows at a glance. */
export const MAX_PROPOSED = 10;

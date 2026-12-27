import { readIntegerSetting } from '$lib/server/env/readSetting';

const MEGABYTE = 1_000_000;

/** The largest file accepted, and all that one member may keep: both the operator's to set. */
export const receiptMaxBytes = () => readIntegerSetting('BP_RECEIPT_MAX_MB') * MEGABYTE;
export const memberQuotaBytes = () => readIntegerSetting('BP_RECEIPTS_MEMBER_QUOTA_MB') * MEGABYTE;

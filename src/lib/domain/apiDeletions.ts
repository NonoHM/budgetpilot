import type { Denomination } from './money';

/**
 * What an access token can ask to delete (#1804), as `ApiDeletion.kind` stores it. The same names as
 * the permissions, `<kind>:delete`.
 */
export const DELETABLE_KINDS = [
	'transactions',
	'receipts',
	'categories',
	'tags',
	'budgets',
	'net-worth',
	'goals',
	'rules',
	'recurring',
	'exchange-rates'
] as const;
export type DeletableKind = (typeof DELETABLE_KINDS)[number];

export const isDeletableKind = (value: string): value is DeletableKind =>
	DELETABLE_KINDS.some((kind) => kind === value);

/** What one token asked to delete, as the member reads it. */
export interface WaitingDeletions {
	tokenId: string;
	tokenName: string;
	/** All of them, of which `deletions` holds the first to go. */
	total: number;
	deletions: {
		id: string;
		kind: DeletableKind;
		/** Its name when it was asked. */
		label: string;
		dueAt: Date;
		/** The one it is or belongs to, since many share a label. */
		transaction?: Denomination & { date: Date; amountCents: number };
	}[];
}

import type { Locale } from '$lib/paraglide/runtime';
import { categoryDisplayName } from './categoryLabels';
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

/** How much one token asked to delete, and from when. */
export interface WaitingByToken {
	tokenId: string;
	tokenName: string;
	count: number;
	/** The day the first of them can go. */
	from: Date;
	/** When the last one was asked for. */
	newest: Date;
}

/** One thing that waits, as the member reads it. */
export interface WaitingDeletion {
	id: string;
	kind: DeletableKind;
	/** Its name when it was asked. */
	label: string;
	tokenName: string;
	dueAt: Date;
	/** The one it is or belongs to, since many share a label. */
	transaction?: Denomination & { date: Date; amountCents: number };
}

/** Which of them: by what asked, by kind, by a part of the name. */
export interface DeletionFilter {
	tokenId?: string;
	kind?: DeletableKind;
	search?: string;
}

/** A category's name is stored in one language and read in the member's. */
export const deletionName = (kind: string, label: string, locale: Locale): string =>
	kind === 'categories' || kind === 'budgets' ? categoryDisplayName(label, locale) : label;

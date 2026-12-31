import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { money, toDecimalString, type Denomination } from '$lib/domain/money';
import { applyKindSign, getTransactionKind, type TransactionNature } from '$lib/domain/transaction';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { Prisma, TransactionPayload } from '$lib/server/database/types';
import { anonymizeDetailText, maskGroupedNumbers } from '$lib/server/transactions/anonymize';
import { isOwnRow, ownNote } from '$lib/server/transactions/note';
import {
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations,
	mapTransactionWithNature
} from '$lib/server/transactions/nature';
import type { ApiAnswer } from './contract';

/**
 * The rows that the API and the JSON export (#1725) both give: what each reads, and what it says.
 * Changing one changes the other, so the contract of the API (`contract.ts`) holds for the file too.
 */

export type AccountRow = ApiAnswer<'/api/v1/accounts'>['data'][number];
export type TransactionRow = ApiAnswer<'/api/v1/transactions'>['data'][number];
export type NoteRow = ApiAnswer<'/api/v1/notes'>['data'][number];

export const decimal = (cents: number, { currency, exponent }: Denomination) =>
	toDecimalString(money(cents, currency, exponent));

export const named = (category: string) => (category === UNCLASSIFIED_CATEGORY ? null : category);

export const ACCOUNT_ROW_SELECT = {
	id: true,
	name: true,
	nameKey: true,
	source: true,
	institution: true,
	currency: true,
	archivedAt: true
} as const satisfies Prisma.AccountSelect;

export const ACCOUNT_ROW_ORDER = [
	{ createdAt: 'asc' },
	{ id: 'asc' }
] satisfies Prisma.AccountOrderByWithRelationInput[];

export const accountRow = (
	account: Parameters<typeof displayAccountName>[0] & {
		id: string;
		currency: string;
		archivedAt: Date | null;
	}
): AccountRow => ({
	id: account.id,
	name: displayAccountName(account),
	currency: account.currency,
	archived: account.archivedAt !== null
});

export const TRANSACTION_ROW_SELECT = {
	id: true,
	accountId: true,
	date: true,
	label: true,
	amountCents: true,
	currency: true,
	exponent: true,
	type: true,
	source: true,
	natureManual: true,
	transferPairId: true,
	tags: { select: { tag: { select: { name: true } } }, orderBy: { tag: { name: 'asc' } } },
	...EFFECTIVE_CATEGORY_SELECT
} as const satisfies Prisma.TransactionSelect;

export function transactionRow(
	row: TransactionPayload<typeof TRANSACTION_ROW_SELECT>,
	natures: Map<string, TransactionNature>
): TransactionRow {
	const mapped = mapTransactionWithNature(row, natures);
	const { id, date, label, amountCents, category, nature } = mapped;
	const type = getTransactionKind(mapped);
	// An imported expense is stored as a positive number: only its type says money went out.
	const signed = (cents: number) => decimal(applyKindSign(cents, type), row);
	return {
		id,
		accountId: row.accountId,
		date,
		label,
		amount: signed(amountCents),
		currency: row.currency,
		type,
		category: named(category),
		tags: row.tags.map(({ tag }) => tag.name),
		nature,
		transfer: row.transferPairId !== null,
		transferPairId: row.transferPairId,
		splits:
			row.splits.length === 0
				? []
				: mapTransactionAllocations(row, natures).map((part): TransactionRow['splits'][number] => ({
						category: part.category,
						amount: signed(part.amountCents),
						nature: part.nature
					}))
	};
}

export const NOTE_ROW_SELECT = {
	id: true,
	date: true,
	notes: true,
	memberNote: true,
	source: true,
	// In the order `transactionRow` gives the parts.
	splits: { select: { note: true }, orderBy: EFFECTIVE_CATEGORY_SELECT.splits.orderBy }
} as const satisfies Prisma.TransactionSelect;

export const noteRow = ({
	id,
	date,
	notes,
	memberNote,
	source,
	splits
}: TransactionPayload<typeof NOTE_ROW_SELECT>): NoteRow => ({
	transactionId: id,
	date: date.toISOString().slice(0, 10),
	// The member's own words as they wrote them. The bank's can hold an account number, which the
	// page shortens too.
	note:
		notes === null || isOwnRow(source)
			? notes
			: anonymizeDetailText(maskGroupedNumbers(notes), Infinity),
	ownNote: ownNote({ source, notes, memberNote }),
	splits: splits.map(({ note }) => note)
});

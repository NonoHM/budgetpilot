import { prisma } from '$lib/server/db';
import type { Prisma } from '$lib/server/database/types';
import { buildCategoryNatureMap, EFFECTIVE_CATEGORY_SELECT } from '$lib/server/transactions/nature';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import { namedWhenFew } from '$lib/server/transactions/fewMatches';
import type { TransactionScope } from '$lib/server/transactions/scope';

/**
 * What every format reads of a transaction to write its lines.
 *
 * Spreads EFFECTIVE_CATEGORY_SELECT rather than naming `manualCategory`/`category` itself: an
 * export is a per-category read like the other three, and this is the fragment that stops a
 * fourth site deciding for itself which columns "where did the money go" needs.
 */
export const EXPORT_LINE_SELECT = {
	id: true,
	accountId: true,
	date: true,
	label: true,
	amountCents: true,
	// #1451: each amount is written at its own exponent.
	currency: true,
	exponent: true,
	type: true,
	source: true,
	natureManual: true,
	transferPairId: true,
	...EFFECTIVE_CATEGORY_SELECT
} as const;

/** The rows a scope holds, and the member's natures by category name. */
export async function readExportRows<Select extends Prisma.TransactionSelect & { label: true }>(
	userId: string,
	scope: Exclude<TransactionScope, { kind: 'invalid' }>,
	select: Select
) {
	const read = async () => {
		if (scope.kind === 'scan') return scope.collect(select);
		if (!scope.filters.query) return collectAllTransactions(scope.where, select);
		const count = await prisma.transaction.count({ where: scope.where });
		const where = await namedWhenFew(userId, scope.where, count);
		return where === null ? [] : collectAllTransactions(where, select);
	};
	const [mappings, transactions] = await Promise.all([
		prisma.categoryNatureMapping.findMany({
			where: { userId },
			select: { categoryName: true, nature: true }
		}),
		read()
	]);
	return { natures: buildCategoryNatureMap(mappings), transactions };
}

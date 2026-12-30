import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db';
import * as m from '$lib/paraglide/messages';
import { getLocale, type Locale } from '$lib/paraglide/runtime';
import { money, type Denomination, type Money } from '$lib/domain/money';
import { applyKindSign } from '$lib/domain/transaction';
import { displayAccountName } from '$lib/server/accounts/projection';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { archiveNames } from '$lib/server/zip/names';
import type { ExportWriter } from './formats';
import { EXPORT_LINE_SELECT, readExportRows } from './rows';

const select = {
	...EXPORT_LINE_SELECT,
	source: true,
	notes: true,
	memberNote: true,
	splits: {
		...EXPORT_LINE_SELECT.splits,
		select: { ...EXPORT_LINE_SELECT.splits.select, note: true }
	}
} as const;

export type StatementRow = Awaited<
	ReturnType<typeof readExportRows<typeof select>>
>['transactions'][number];

/** The whole transaction, signed by its direction: a stored amount carries no reliable sign. */
export const signedCents = (row: Pick<StatementRow, 'amountCents' | 'type'>) =>
	applyKindSign(row.amountCents, resolveTransactionType(row));

/** The transactions of one account in one currency: what one OFX or QIF file holds. */
export interface Statement {
	accountId: string;
	currency: string;
	/** False for the rows of an account that are not in its currency. */
	ownCurrency: boolean;
	/** The last balance the bank or the member stated. Null: the app knows none, and says none. */
	balance: { amount: Money; day: Date } | null;
	/** Never empty. */
	rows: StatementRow[];
}

/**
 * One file per account and per currency. A QIF has no currency at all; an OFX has one for the whole
 * file, and asks a row in another one for the exchange rate the bank applied, which the app does not
 * know. Whole transactions, never the part of a split a filter kept: a part is not a bank movement.
 */
export function statementWriter(
	extension: string,
	write: (statement: Statement, locale: Locale) => string
): ExportWriter['write'] {
	return async (userId, scope) => {
		const [{ transactions }, accounts] = await Promise.all([
			readExportRows(userId, scope, select),
			prisma.account.findMany({
				where: { userId },
				select: {
					id: true,
					name: true,
					nameKey: true,
					source: true,
					institution: true,
					currency: true,
					exponent: true,
					statementDate: true,
					statementBalanceCents: true,
					syncedBalanceDate: true,
					syncedBalanceCents: true
				}
			})
		]);
		const accountOf = new Map(accounts.map((account) => [account.id, account]));

		const statements = new Map<string, Statement & { name: string }>();
		for (const row of transactions) {
			const account = accountOf.get(row.accountId);
			// Read a moment apart: deleted in between.
			if (!account) continue;
			const key = `${row.accountId} ${row.currency}`;
			let statement = statements.get(key);
			if (!statement) {
				const ownCurrency = row.currency === account.currency;
				const name = displayAccountName(account);
				statement = {
					accountId: account.id,
					currency: row.currency,
					ownCurrency,
					balance: ownCurrency ? lastBalance(account) : null,
					rows: [],
					name: ownCurrency ? name : `${name} ${row.currency}`
				};
				statements.set(key, statement);
			}
			statement.rows.push(row);
		}
		// Neither format has a file without an account.
		// authz-exempt: no transaction under these filters, whatever account they name
		if (statements.size === 0) error(404, m.export_empty());

		const all = [...statements.values()];
		// Read here: the files of a zip are written once the request, and the language it carries, are
		// gone, and one QIF would then have its days and months the other way round.
		const locale = getLocale();
		if (all.length === 1) return { body: write(all[0], locale), transactions: transactions.length };

		const names = archiveNames(
			all.map(({ name }) => ({ name, extension })),
			'account'
		);
		const files = function* () {
			const encoder = new TextEncoder();
			for (const [index, statement] of all.entries())
				yield {
					name: names[index],
					bytes: encoder.encode(write(statement, locale)),
					compress: true
				};
		};
		return { files: files(), transactions: transactions.length };
	};
}

function lastBalance(
	account: Denomination & {
		statementDate: Date | null;
		statementBalanceCents: number | null;
		syncedBalanceDate: Date | null;
		syncedBalanceCents: number | null;
	}
): Statement['balance'] {
	const { currency, exponent } = account;
	const known = [
		{ day: account.statementDate, amountCents: account.statementBalanceCents },
		{ day: account.syncedBalanceDate, amountCents: account.syncedBalanceCents }
	].flatMap(({ day, amountCents }) =>
		day && amountCents !== null ? [{ day, amount: money(amountCents, currency, exponent) }] : []
	);
	return known.sort((a, b) => b.day.getTime() - a.day.getTime())[0] ?? null;
}

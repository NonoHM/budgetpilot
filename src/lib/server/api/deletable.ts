import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import type { DeletableKind } from '$lib/domain/apiDeletions';
import type { Denomination } from '$lib/domain/money';
import type { TransactionSource } from '$lib/domain/transaction';
import { lockedBy, LOCK_SELECT } from '$lib/server/accounts/statementLock';
import type { TransactionClient } from '$lib/server/auth';
import { deleteBudget } from '$lib/server/budget/dashboard';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { deleteCategoryWithin } from '$lib/server/categories/service';
import { deleteRuleWithin } from '$lib/server/categorization/deleteRule';
import { logApiDelete, logSensitiveDelete } from '$lib/server/logging/data';
import type { AuthzReference } from '$lib/server/logging/events';
import { removeMemberRate } from '$lib/server/money/memberRates';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { deleteNetWorthAccountWithin } from '$lib/server/net-worth/service';
import { deleteReceiptWithin } from '$lib/server/receipts/service';
import { deleteSavingsGoal } from '$lib/server/savings-goals/service';
import { deleteScheduledTransaction } from '$lib/server/scheduled/service';
import { deleteTag } from '$lib/server/tags/service';
import { deleteTransactionWithin } from '$lib/server/transactions/delete';
import type { ApiAnswer, ApiRouteId, RouteWith } from './contract';
import { filedUnder } from './writers';

/**
 * What the API can delete (#1804), one entry per kind: how it is found, what refuses it, what goes
 * along, and the page's own function that deletes it. Every one is given the member's id and looks the
 * thing up with it in the same query.
 */

type Affected<Id extends ApiRouteId> = (ApiAnswer<Id, 'DELETE'> & {
	data: { affected: unknown };
})['data']['affected'];

interface Found<A = Record<string, number>> {
	/** As stored, which on MariaDB can differ in case from the one asked for. */
	id: string;
	/** What the member calls it. For their own screen, never for the log or the answer. */
	label: string;
	/** The transaction it is or belongs to: many share one label, so the screen says which. */
	transaction?: Denomination & { date: Date; amountCents: number; type: string | null };
	/** Read only to answer a request or before deleting: for a category it counts every transaction. */
	weigh(): Promise<{
		affected: A;
		/** Why it cannot be deleted, for whoever writes the script. */
		refused?: string;
	}>;
}

const nothingElse = async () => ({ affected: {} });
const WHICH = {
	date: true,
	amountCents: true,
	type: true,
	currency: true,
	exponent: true
} as const;

interface Deletable<Id extends RouteWith<'DELETE'> = RouteWith<'DELETE'>> {
	reference: AuthzReference;
	/** Null when this member has no such thing. */
	find(tx: TransactionClient, userId: string, id: string): Promise<Found<Affected<Id>> | null>;
	/** Runs under the member's lock, right after `find`. Returns what logs it, once committed. */
	remove(
		tx: TransactionClient,
		userId: string,
		id: string,
		prepared: string | undefined
	): Promise<(tokenId: string) => void>;
	/** What has to exist before the transaction starts. */
	prepare?(userId: string): Promise<string>;
}

const BY_HAND: readonly string[] = ['manual', 'adjustment'] satisfies TransactionSource[];

const define = <Id extends RouteWith<'DELETE'>>(entry: Deletable<Id>) => entry;

export const DELETABLE = {
	transactions: define<'/api/v1/transactions/[id]'>({
		reference: 'transaction',
		async find(tx, userId, id) {
			const row = await tx.transaction.findFirst({
				where: { id, userId },
				select: {
					id: true,
					label: true,
					source: true,
					...WHICH,
					account: { select: LOCK_SELECT },
					_count: { select: { splits: true, receipts: true } }
				}
			});
			if (!row) return null;
			const locked = lockedBy(row);
			return {
				id: row.id,
				label: row.label,
				transaction: row,
				weigh: async () => ({
					affected: { splits: row._count.splits, receipts: row._count.receipts },
					refused: !BY_HAND.includes(row.source)
						? 'A bank or a file brought this transaction: the next sync or import could add it again.'
						: locked
							? `The statement of ${locked} covers this transaction. Delete it in the app.`
							: undefined
				})
			};
		},
		async remove(tx, userId, id) {
			await deleteTransactionWithin(tx, userId, id);
			return (tokenId) => logApiDelete(userId, 'delete_transaction', tokenId);
		}
	}),
	receipts: define<'/api/v1/receipts/[id]'>({
		reference: 'receipt',
		async find(tx, userId, id) {
			const row = await tx.receipt.findFirst({
				// One that waits for its transaction (#1759) is in no list of the API.
				where: { id, userId, transactionId: { not: null } },
				select: { id: true, fileName: true, transaction: { select: WHICH } }
			});
			return (
				row && {
					id: row.id,
					label: row.fileName,
					transaction: row.transaction ?? undefined,
					weigh: nothingElse
				}
			);
		},
		async remove(tx, userId, id) {
			await deleteReceiptWithin(tx, userId, id);
			return (tokenId) => logApiDelete(userId, 'delete_receipt', tokenId);
		}
	}),
	categories: define<'/api/v1/categories/[id]'>({
		reference: 'category',
		prepare: async (userId) => (await resolveCategoryByName(userId, UNCLASSIFIED_CATEGORY)).id,
		async find(tx, userId, id) {
			const row = await tx.category.findFirst({
				where: { id, userId },
				select: { id: true, name: true }
			});
			// The stored name of « not categorized » is no category, as in what the API lists.
			if (!row || computeNameKey(row.name) === computeNameKey(UNCLASSIFIED_CATEGORY)) return null;
			return {
				id: row.id,
				label: row.name,
				async weigh() {
					const { splits, ...affected } = await filedUnder(tx, userId, row);
					return {
						affected,
						refused:
							splits > 0
								? 'A split transaction uses this category. Change its parts first.'
								: undefined
					};
				}
			};
		},
		async remove(tx, userId, id, fallbackId) {
			await deleteCategoryWithin(tx, userId, id, fallbackId!);
			return (tokenId) => logApiDelete(userId, 'delete_category', tokenId);
		}
	}),
	tags: define<'/api/v1/tags/[id]'>({
		reference: 'tag',
		async find(tx, userId, id) {
			const row = await tx.tag.findFirst({
				where: { id, userId },
				select: {
					id: true,
					name: true,
					_count: { select: { transactions: true, rules: true } }
				}
			});
			return row && { id: row.id, label: row.name, weigh: async () => ({ affected: row._count }) };
		},
		async remove(tx, userId, id) {
			await deleteTag(userId, id, tx);
			return (tokenId) => logApiDelete(userId, 'delete_tag', tokenId);
		}
	}),
	budgets: define<'/api/v1/budgets/[id]'>({
		reference: 'budget',
		async find(tx, userId, id) {
			const row = await tx.monthlyBudget.findFirst({
				where: { id, userId },
				select: { id: true, categoryName: true }
			});
			return row && { id: row.id, label: row.categoryName, weigh: nothingElse };
		},
		async remove(tx, userId, id) {
			await deleteBudget(userId, id, tx);
			return (tokenId) => logApiDelete(userId, 'delete_budget', tokenId);
		}
	}),
	'net-worth': define<'/api/v1/net-worth/accounts/[id]'>({
		reference: 'net_worth_account',
		async find(tx, userId, id) {
			const row = await tx.netWorthAccount.findFirst({
				where: { id, userId, deletedAt: null },
				select: {
					id: true,
					name: true,
					_count: { select: { accounts: true, savingsGoals: { where: { deletedAt: null } } } }
				}
			});
			if (!row) return null;
			const { accounts, savingsGoals: goals } = row._count;
			return {
				id: row.id,
				label: row.name,
				weigh: async () => ({ affected: { accounts, goals } })
			};
		},
		async remove(tx, userId, id) {
			await deleteNetWorthAccountWithin(tx, userId, id);
			return (tokenId) => logApiDelete(userId, 'delete_net_worth_account', tokenId);
		}
	}),
	goals: define<'/api/v1/goals/[id]'>({
		reference: 'savings_goal',
		async find(tx, userId, id) {
			const row = await tx.savingsGoal.findFirst({
				where: { id, userId, deletedAt: null },
				select: { id: true, name: true }
			});
			return row && { id: row.id, label: row.name, weigh: nothingElse };
		},
		async remove(tx, userId, id) {
			await deleteSavingsGoal(userId, id, tx);
			return (tokenId) => logApiDelete(userId, 'delete_savings_goal', tokenId);
		}
	}),
	rules: define<'/api/v1/rules/[id]'>({
		reference: 'rule',
		async find(tx, userId, id) {
			const row = await tx.categoryRule.findFirst({
				where: { id, userId },
				select: { id: true, name: true }
			});
			return row && { id: row.id, label: row.name, weigh: nothingElse };
		},
		async remove(tx, userId, id) {
			const prunedTags = await deleteRuleWithin(tx, userId, id);
			return (tokenId) => {
				logApiDelete(userId, 'delete_rule', tokenId);
				if (prunedTags) logSensitiveDelete(userId, prunedTags, 'prune_tags');
			};
		}
	}),
	recurring: define<'/api/v1/recurring/schedules/[id]'>({
		reference: 'scheduled_transaction',
		async find(tx, userId, id) {
			const row = await tx.scheduledTransaction.findFirst({
				where: { id, userId },
				select: { id: true, label: true }
			});
			return row && { id: row.id, label: row.label, weigh: nothingElse };
		},
		async remove(tx, userId, id) {
			await deleteScheduledTransaction(userId, id, tx);
			return (tokenId) => logApiDelete(userId, 'delete_scheduled_transaction', tokenId);
		}
	}),
	'exchange-rates': define<'/api/v1/exchange-rates/[id]'>({
		reference: 'member_rate',
		async find(tx, userId, id) {
			const row = await tx.memberRate.findFirst({
				where: { id, userId },
				select: { id: true, currency: true, date: true }
			});
			return (
				row && {
					id: row.id,
					label: `${row.currency} ${row.date.toISOString().slice(0, 10)}`,
					weigh: nothingElse
				}
			);
		},
		async remove(tx, userId, id) {
			await removeMemberRate(userId, id, tx);
			return (tokenId) => logApiDelete(userId, 'delete_member_rate', tokenId);
		}
	})
} satisfies Record<DeletableKind, Deletable<never>>;

/** The same entry whatever its kind, for the code that carries out any of them. */
export const deletable = (kind: DeletableKind) => DELETABLE[kind] as unknown as Deletable;

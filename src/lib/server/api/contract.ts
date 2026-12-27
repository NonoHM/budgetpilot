import { z } from 'zod';
import { NET_WORTH_ACCOUNT_TYPES } from '$lib/domain/netWorth';
import { isStorableIsoDate, TRANSACTION_NATURES } from '$lib/domain/transaction';
import type { ApiScope } from '$lib/domain/accessTokens';

/**
 * THE API's CONTRACT (#1523), in one place: each route, the scope it needs, the parameters it takes
 * and the only fields it can answer with. The gate reads the scope here, `apiRoute` parses the query
 * and the answer through these schemas, and `docs/reference/openapi.json` is their rendering.
 *
 * FROZEN once released: a field or a parameter may be added, and a client must ignore a field it does
 * not know. Removing or renaming one, or changing what it means, needs `/api/v2`.
 *
 * An answer is parsed on its way out, so a column a reader starts to return without naming it here is
 * dropped, not published (`ASVS v5.0.0-15.3.1`).
 */

const id = z.string();
const day = z.iso.date();
/** A bound outside the years the engines compare is refused, not sent to them (#758). */
const bound = day.refine(isStorableIsoDate, 'Not between 1000-01-01 and 9999-12-31.');
const currency = z.string().describe('ISO 4217 code.');
const amount = z
	.string()
	.describe('A decimal number in the unit of `currency`, as text so no digit is lost: `-12.50`.');

const listed = z.object({
	count: z.int(),
	currencies: z.array(z.string())
});
const conversion = z
	.object({
		converted: listed.describe('In another currency, and converted into the figures.'),
		leftOut: listed.describe('In another currency with no exchange rate, so not in the figures.')
	})
	.describe(
		'What another currency changed in the figures. Not zero in `leftOut`: they are partial.'
	);

const nature = z.enum(TRANSACTION_NATURES).describe('What the money was for.');
const category = z.string().nullable().describe('Null when not categorized.');

const account = z.object({
	id,
	name: z.string(),
	currency,
	archived: z.boolean()
});

const transaction = z.object({
	id,
	accountId: id,
	date: day,
	label: z.string(),
	amount: amount.describe('Negative for an expense.'),
	currency,
	type: z.enum(['income', 'expense']),
	category,
	nature,
	transfer: z.boolean().describe('One side of a confirmed transfer between two own accounts.'),
	splits: z
		.array(z.object({ category: z.string(), amount, nature }))
		.describe('The parts it is split into, which replace its own category. Empty when not split.')
});

const budget = z.object({
	id,
	category: z.string(),
	limit: amount,
	carried: amount.describe('Unspent from earlier months.'),
	available: amount.describe('`limit` plus `carried`.'),
	spent: amount.describe("The month's expenses in this category.")
});

const netWorthAccount = z.object({
	id,
	name: z.string(),
	type: z.enum(NET_WORTH_ACCOUNT_TYPES),
	balance: amount.describe(
		'In its own currency. For a `debt`, what is owed, as a positive number.'
	),
	currency
});

export const PAGE_SIZE = { default: 50, max: 200 } as const;
const noParameters = z.strictObject({});

export interface ApiRoute {
	scope: ApiScope;
	summary: string;
	query: z.ZodObject;
	response: z.ZodObject;
}

export const API_ROUTES = {
	'/api/v1/accounts': {
		scope: 'accounts:read',
		summary: 'The accounts transactions belong to.',
		query: noParameters,
		response: z.object({ data: z.array(account) })
	},
	'/api/v1/transactions': {
		scope: 'transactions:read',
		summary: 'Transactions, newest first, one page at a time.',
		query: z.strictObject({
			from: bound.optional().describe('First day, included.'),
			to: bound.optional().describe('Last day, included.'),
			accountId: id.optional().describe('Only this account.'),
			limit: z.coerce
				.number()
				.int()
				.min(1)
				.max(PAGE_SIZE.max)
				.default(PAGE_SIZE.default)
				.describe('How many to return.'),
			cursor: z
				.string()
				.optional()
				.describe('`nextCursor` of the previous page, with the same other parameters.')
		}),
		response: z.object({
			data: z.array(transaction),
			nextCursor: z.string().nullable().describe('Null on the last page.')
		})
	},
	'/api/v1/categories': {
		scope: 'transactions:read',
		summary: 'The categories, by name.',
		query: noParameters,
		response: z.object({ data: z.array(z.object({ id, name: z.string() })) })
	},
	'/api/v1/budgets': {
		scope: 'budgets:read',
		summary: 'The budgets of the current month (UTC), and what is spent.',
		query: noParameters,
		response: z.object({
			data: z.object({
				month: z.string().describe('`YYYY-MM`.'),
				currency: currency.describe('ISO 4217 code of every amount in `budgets`.'),
				budgets: z.array(budget),
				otherCurrencyBudgets: z
					.array(z.object({ id, category: z.string(), limit: amount, currency }))
					.describe('Kept in a former base currency, so not compared with what is spent.'),
				conversion
			})
		})
	},
	'/api/v1/net-worth': {
		scope: 'net-worth:read',
		summary: 'The net worth now, and the accounts it adds up.',
		query: noParameters,
		response: z.object({
			data: z.object({
				total: amount.describe('In the base currency. Debts are taken off.'),
				currency,
				accounts: z.array(netWorthAccount),
				conversion
			})
		})
	}
} as const satisfies Record<string, ApiRoute>;

export type ApiRouteId = keyof typeof API_ROUTES;
export type ApiQuery<Id extends ApiRouteId> = z.output<(typeof API_ROUTES)[Id]['query']>;
export type ApiAnswer<Id extends ApiRouteId> = z.input<(typeof API_ROUTES)[Id]['response']>;

export function isApiRouteId(value: string | null): value is ApiRouteId {
	return value !== null && Object.hasOwn(API_ROUTES, value);
}

/** A route a token with these scopes can read, for the command shown with a new token. */
export function firstRouteOf(scopes: readonly ApiScope[]): ApiRouteId | undefined {
	return (Object.keys(API_ROUTES) as ApiRouteId[]).find((route) =>
		scopes.includes(API_ROUTES[route].scope)
	);
}

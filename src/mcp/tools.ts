import { z } from 'zod';
import {
	API_ROUTES,
	operationOf,
	scopesOf,
	type ApiMethod,
	type ApiOperation,
	type ApiRouteId
} from '$lib/server/api/contract';
import type { ApiCall, Rights } from './api';

/**
 * The tools an assistant gets (#1636), one for each operation of the API. Their fields, their limits
 * and what they need come from the API's own contract, so the two cannot disagree.
 */

type Routes = typeof API_ROUTES;
/** `text`: what is lost at once, where it is not only the value a change replaces. */
type Named = string | { name: string; text: string };
/** Every operation is named here, or null with the reason: a new one is a compile error until it is. */
type Names = { [Route in ApiRouteId]: { [Method in keyof Routes[Route]]: Named | null } };

const NOT_KEPT = 'What it replaces is not kept.';
const TAGS_LOST = 'A tag taken off that nothing else has is deleted at once.';

const NAMES: Names = {
	// Asked once, by the server itself.
	'/api/v1/token': { GET: null },
	'/api/v1/accounts': { GET: 'list_accounts', POST: 'add_account' },
	'/api/v1/accounts/[id]': { PATCH: 'change_account' },
	'/api/v1/transactions': { GET: 'list_transactions', POST: 'add_transaction' },
	'/api/v1/transactions/[id]': {
		PATCH: { name: 'change_transaction', text: `${NOT_KEPT} ${TAGS_LOST}` },
		DELETE: 'delete_transaction'
	},
	'/api/v1/transactions/[id]/details': {
		PATCH: {
			name: 'change_transaction_details',
			text: `${NOT_KEPT} The parts it replaces are deleted at once, notes included.`
		}
	},
	// Files: a picture is text a stranger wrote, and no tool sends one from the computer.
	'/api/v1/transactions/[id]/receipts': { POST: null },
	'/api/v1/receipts/[id]/file': { GET: null },
	'/api/v1/categories': { GET: 'list_categories', POST: 'add_category' },
	'/api/v1/categories/[id]': { PATCH: 'change_category', DELETE: 'delete_category' },
	'/api/v1/notes': { GET: 'list_notes' },
	'/api/v1/tags': { GET: 'list_tags', POST: 'add_tag' },
	'/api/v1/tags/[id]': { PATCH: 'change_tag', DELETE: 'delete_tag' },
	'/api/v1/budgets': { GET: 'get_budgets', POST: 'add_budget' },
	'/api/v1/budgets/[id]': { PATCH: 'change_budget', DELETE: 'delete_budget' },
	'/api/v1/net-worth': { GET: 'get_net_worth' },
	'/api/v1/net-worth/history': { GET: 'list_net_worth_history' },
	'/api/v1/net-worth/accounts': { POST: 'add_net_worth_account' },
	'/api/v1/net-worth/accounts/[id]': {
		PATCH: {
			name: 'change_net_worth_account',
			text: 'An earlier balance stays on the curve, an earlier name is not kept.'
		},
		DELETE: 'delete_net_worth_account'
	},
	'/api/v1/goals': { GET: 'list_goals', POST: 'add_goal' },
	'/api/v1/goals/[id]': { PATCH: 'change_goal', DELETE: 'delete_goal' },
	'/api/v1/rules': { GET: 'list_rules', POST: 'add_rule' },
	'/api/v1/rules/[id]': {
		PATCH: { name: 'change_rule', text: `${NOT_KEPT} ${TAGS_LOST}` },
		DELETE: 'delete_rule'
	},
	'/api/v1/rules/apply': {
		POST: { name: 'apply_rules', text: 'It can change many transactions, and cannot be undone.' }
	},
	'/api/v1/recurring': { GET: 'list_recurring_payments' },
	'/api/v1/recurring/[id]': {
		PATCH: { name: 'mark_recurring_payment', text: 'No tool can undo it.' }
	},
	'/api/v1/recurring/schedules': { GET: 'list_planned_payments', POST: 'add_planned_payment' },
	'/api/v1/recurring/schedules/[id]': {
		PATCH: 'change_planned_payment',
		DELETE: 'delete_planned_payment'
	},
	'/api/v1/alerts': { GET: 'list_alerts' },
	'/api/v1/alerts/settings': { GET: 'get_alert_settings', PATCH: 'change_alert_settings' },
	'/api/v1/exchange-rates': { GET: 'list_exchange_rates', POST: 'add_exchange_rate' },
	'/api/v1/exchange-rates/[id]': {
		PATCH: 'change_exchange_rate',
		DELETE: 'delete_exchange_rate'
	},
	'/api/v1/reports': { GET: 'get_report' },
	'/api/v1/reports/monthly': { GET: 'get_monthly_report' },
	'/api/v1/reports/forecast': { GET: 'get_forecast' },
	'/api/v1/imports': { GET: 'list_imports' },
	'/api/v1/bank-connections': { GET: 'list_bank_connections' },
	'/api/v1/statement-balances': { GET: 'list_statement_balances' },
	'/api/v1/statement-balances/[id]': {
		PATCH: {
			name: 'record_statement_balance',
			text: 'The statement recorded before is not kept.'
		}
	},
	'/api/v1/receipts': { GET: 'list_receipts' },
	'/api/v1/receipts/[id]': { DELETE: 'delete_receipt' }
};

/** Half of what the API gives, so that a page fits in a conversation. */
const MAX_ROWS = 100;
const rows = z.int().min(1).max(MAX_ROWS).default(50).describe('How many to return.');

/** The last words of the routes, such as `apply`: as an id, each would name another route. */
const ROUTE_WORDS = new Set((Object.keys(API_ROUTES) as ApiRouteId[]).flatMap((r) => r.split('/')));
/** The shape of every id of the API, so none can hold a dot, a slash or an escape. */
const id = z
	.string()
	.regex(/^[A-Za-z0-9_-]{8,64}$/, 'Not an id. Take it from the matching list.')
	.refine((value) => !ROUTE_WORDS.has(value), 'Not an id. Take it from the matching list.')
	.describe('The `id` from the matching list.');

export interface Tool {
	name: string;
	description: string;
	method: ApiMethod;
	route: ApiRouteId;
	scopes: readonly string[];
	/** A change of what is there already, and not only an addition. */
	replaces: boolean;
	input: z.ZodObject;
	request(args: Record<string, unknown>): ApiCall;
}

function toolOf(route: ApiRouteId, method: ApiMethod, named: Named, operation: ApiOperation): Tool {
	const { name, text } =
		typeof named === 'string' ? { name: named, text: method === 'PATCH' ? NOT_KEPT : '' } : named;
	const { summary, query, body, status } = operation;
	// Deleting without the wait is never offered: nobody could take it back (AISVS 1.0 C9.2.1).
	const { force: _, ...asked } = query.shape;
	const parameters = 'limit' in asked ? { ...asked, limit: rows } : asked;
	const adds = method === 'POST' && status === 201;
	return {
		name,
		description: `${summary} ${text}`.trim(),
		method,
		route,
		scopes: scopesOf(operation),
		replaces: method !== 'GET' && !adds,
		input: z.strictObject({
			...(route.includes('[id]') && { id }),
			...parameters,
			...body?.shape
		}),
		request: ({ id: named, ...fields }) => ({
			method,
			path: route.replace('[id]', String(named)),
			adds,
			...(body ? { body: fields } : { query: fields })
		})
	};
}

export const TOOLS: readonly Tool[] = (Object.keys(API_ROUTES) as ApiRouteId[]).flatMap((route) =>
	(Object.entries(NAMES[route]) as [ApiMethod, Named | null][]).flatMap(([method, named]) =>
		named ? [toolOf(route, method, named, operationOf(route, method)!)] : []
	)
);

/**
 * The tools the token allows (`AISVS 1.0 C10.2.4`). It spares the assistant what would be refused:
 * the API checks each request again, and is the only one that decides.
 */
export const toolsFor = ({ scopes, changes }: Rights): Tool[] =>
	TOOLS.filter(
		(tool) =>
			(changes || tool.method === 'GET') && tool.scopes.every((scope) => scopes.includes(scope))
	);

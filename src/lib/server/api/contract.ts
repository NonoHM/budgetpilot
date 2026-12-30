import { z } from 'zod';
import { MAX_ACCOUNT_NAME_LENGTH } from '$lib/domain/account';
import {
	MAX_SPLIT_NOTE_LENGTH,
	MAX_SPLITS_PER_TRANSACTION,
	MIN_SPLITS_PER_TRANSACTION
} from '$lib/domain/allocation';
import { MAX_CATEGORY_NAME_LENGTH } from '$lib/domain/categories';
import { NET_WORTH_ACCOUNT_TYPES } from '$lib/domain/netWorth';
import { isStorableIsoDate, TRANSACTION_NATURES } from '$lib/domain/transaction';
import { MAX_NOTE_LENGTH } from '$lib/domain/transactionNote';
import type { ApiScope } from '$lib/domain/accessTokens';
import { SCHEDULE_CADENCES } from '$lib/domain/forecast';
import { CONSENT_SOON_DAYS, UNUSUAL_PERCENTS } from '$lib/domain/alerts';
import { RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import { MAX_RULE_FIELD_LENGTH } from '$lib/domain/ruleConditions';
import { SAVINGS_GOAL_STATUSES } from '$lib/domain/savingsGoal';
import { MAX_SCHEDULED_LABEL_CHARS } from '$lib/domain/scheduledTransactions';
import {
	MAX_TAG_NAME_LENGTH,
	MAX_TAGS_PER_TRANSACTION,
	normalizeTagName,
	TAG_COLOR_TOKENS
} from '$lib/domain/tags';

/**
 * THE API's CONTRACT (#1523), in one place: each route and method, the scope it needs, the
 * parameters and the body it takes, and the only fields it can answer with. The gate reads the scope
 * and the methods here, `apiRoute` parses what comes in and goes out through these schemas, and
 * `docs/reference/openapi.json` is their rendering.
 *
 * FROZEN once released: a field or a parameter may be added, and a client must ignore a field it does
 * not know. Removing or renaming one, or changing what it means, needs `/api/v2`.
 *
 * An answer is parsed on its way out, so a column a reader starts to return without naming it here is
 * dropped, not published (`ASVS v5.0.0-15.3.1`). A body is strict the other way (#1731): a field not
 * named here is refused, so none is ever written by accident (`ASVS v5.0.0-15.3.3`).
 */

const RECEIPT_MEDIA_TYPES = Object.values(RECEIPT_FORMATS).map(({ mediaType }) => mediaType);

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
	tags: z.array(z.string()),
	nature,
	transfer: z.boolean().describe('One side of a confirmed transfer between two own accounts.'),
	transferPairId: id
		.nullable()
		.describe('The `id` of the other side of that transfer. Null when `transfer` is false.'),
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

const tag = z.object({ id, name: z.string(), color: z.enum(TAG_COLOR_TOKENS) });

const goal = z.object({
	id,
	name: z.string(),
	target: amount,
	current: amount.describe(
		'What is saved. The balance of the net worth account when it follows one.'
	),
	currency,
	progress: z.number().describe('Percent of the target, never above 100.'),
	status: z.enum(SAVINGS_GOAL_STATUSES),
	targetDate: day.nullable(),
	netWorthAccountId: id.nullable().describe('The net worth account it follows. Null: none.'),
	frozen: z
		.boolean()
		.describe(
			'The account it followed was removed, or became one a goal cannot follow, such as a `debt`: `current` is its last balance before.'
		)
});

const rule = z.object({
	id,
	name: z.string(),
	match: z.string().describe('The text looked for in the label of a transaction.'),
	regex: z.boolean().describe('Whether `match` is a regular expression.'),
	type: z
		.enum(['income', 'expense'])
		.nullable()
		.describe('Only for transactions of this type. Null: both.'),
	accountId: id.nullable().describe('Only for this account. Null: all.'),
	minAmount: amount
		.nullable()
		.describe('Only from this amount, without its sign, included. Null: no limit.'),
	maxAmount: amount
		.nullable()
		.describe('Only up to this amount, without its sign, included. Null: no limit.'),
	currency: currency.nullable().describe('ISO 4217 code of the two amounts. Null without any.'),
	category: z.string().describe('The category it gives.'),
	nature: nature.nullable().describe('The nature it gives. Null: none.'),
	tags: z.array(z.string()).describe('The tags it adds.'),
	enabled: z.boolean(),
	paused: z
		.boolean()
		.describe('It does not run, even enabled: its category is gone, or a condition is unknown.')
});

const share = z.object({ category, amount: amount.describe('Without a sign.') });

const cadence = z.enum(SCHEDULE_CADENCES);
const flowType = z.enum(['income', 'expense']);

const payment = z.object({
	id: z
		.string()
		.describe(
			'Names this payment, to mark it as paid or ignored. It can change from one day to the next: take it from a fresh list.'
		),
	name: z.string(),
	type: flowType,
	category: z
		.string()
		.nullable()
		.describe('Null when not categorized, or for a planned payment not paid yet.'),
	nature: nature.nullable(),
	date: day.describe(
		'The day it was made once found among the transactions, else the day expected.'
	),
	amount: amount.describe(
		'What was paid once found among the transactions, else the usual amount. Signed.'
	),
	status: z
		.enum(['upcoming', 'overdue', 'settled', 'ignored'])
		.describe('`settled`: found among the transactions, or marked as paid.'),
	daysLate: z.int().nullable().describe('Only when `overdue`.'),
	confidence: z
		.enum(['confirmed', 'likely', 'uncertain'])
		.describe('How sure the app is that it recurs.'),
	cadence,
	scheduleId: id.nullable().describe('The planned payment it comes from. Null: found by the app.')
});

const schedule = z.object({
	id,
	name: z.string(),
	type: flowType,
	amount: amount.describe('Without a sign: `type` says which way it goes.'),
	currency,
	cadence,
	firstDate: day
});

const seen = z.boolean().describe('Whether it was seen in the app.');
const alertId = z
	.string()
	.describe(
		'Names the alert. A balance or a budget gets another one each month, a budget also once fully spent.'
	);
const alert = z.discriminatedUnion('kind', [
	z.object({
		id: alertId,
		kind: z.literal('deletions').describe('What a token asked to delete, still waiting.'),
		seen,
		token: z.string().describe('Its name.'),
		count: z.int(),
		from: day.describe('The first day one of them can go.')
	}),
	z.object({
		id: alertId,
		kind: z.literal('consent').describe('A bank connection to renew.'),
		seen,
		bank: z.string().nullable(),
		state: z.enum(['soon', 'ended']),
		expiresOn: day.nullable().describe('Only when `soon`.')
	}),
	z.object({
		id: alertId,
		kind: z.literal('balance').describe('A checking account under the amount chosen.'),
		seen,
		account: z.string(),
		balance: amount,
		currency
	}),
	z.object({
		id: alertId,
		kind: z.literal('budget').describe('A budget nearly or fully spent.'),
		seen,
		category: z.string(),
		status: z.enum(['near_limit', 'over_budget']),
		spent: amount,
		limit: amount,
		currency
	}),
	z.object({
		id: alertId,
		kind: z
			.literal('charge')
			.describe(
				'An expense of the amount chosen or more, in the last 30 days. The 20 newest at most.'
			),
		seen,
		transactionId: id,
		label: z.string(),
		date: day,
		amount: amount.describe('Without a sign.'),
		currency
	}),
	z.object({
		id: alertId,
		kind: z.literal('digest').describe('The last whole week, Monday to Sunday.'),
		seen,
		from: day,
		to: day,
		income: amount,
		expense: amount.describe('Without a sign.'),
		currency,
		leftOut: listed.describe('In another currency with no exchange rate, so not in the figures.')
	})
]);

/** PostgreSQL refuses a NUL, and half an emoji is no text in any of the three engines. */
const isText = (value: string) => value.isWellFormed() && !/\p{Cc}/u.test(value);
const NOT_TEXT = 'Holds a control character, or a broken one.';

const newLabel = z.string().trim().min(1).max(120).refine(isText, NOT_TEXT);
const newAmount = z
	.string()
	.regex(/^-?\d{1,15}(\.\d{1,6})?$/, 'Not a decimal number such as -12.50.')
	.describe('A decimal number as text, negative for an expense: `-12.50`. Not zero.');
const newCategory = z
	.string()
	.max(191)
	.refine(isText, NOT_TEXT)
	.nullable()
	.describe('The name of a category that exists.');
const tagName = z
	.string()
	.max(MAX_TAG_NAME_LENGTH)
	.refine((name) => isText(name) && normalizeTagName(name) !== '', 'Not a tag name.');
const newTags = z
	.array(tagName)
	.max(MAX_TAGS_PER_TRANSACTION)
	.describe('Names. One that does not exist is created.');
const newNote = z
	.string()
	.trim()
	.max(MAX_NOTE_LENGTH)
	.refine((note) => isText(note.replaceAll(/[\t\n\r]/g, '')), NOT_TEXT)
	.nullable();

const newLimit = z
	.string()
	.regex(/^\d{1,15}(\.\d{1,6})?$/, 'Not a decimal number such as 250.00.')
	.describe('For one month, in the base currency, as text: `250.00`. Not zero.');
const newCarry = z.boolean().describe('Whether what is left goes to the next month.');
const newName = z.string().trim().min(1).max(120).refine(isText, NOT_TEXT);
const newBalance = z
	.string()
	.regex(/^-?\d{1,15}(\.\d{1,6})?$/, 'Not a decimal number such as 1500.00.')
	.describe('A decimal number as text. For a `debt`, what is owed, as a positive number.');
const balanceDay = bound.describe('The past day the balance is for. Left out: now.');

const newCurrency = z
	.string()
	.max(3)
	.optional()
	.describe('ISO 4217 code. Left out: the base currency.');
/** Coarse: the service counts 120 characters as the person who typed them does. */
const newAccountName = z
	.string()
	.trim()
	.min(1)
	.max(2 * MAX_ACCOUNT_NAME_LENGTH)
	.refine(isText, NOT_TEXT)
	.describe(`At most ${MAX_ACCOUNT_NAME_LENGTH} characters, and not the name of another account.`);
const NOT_TAKEN = 'whatever the case and the accents.';
/** Coarse: the service applies the rule of the page, once the spaces are collapsed. */
const newCategoryName = z
	.string()
	.max(191)
	.refine(isText, NOT_TEXT)
	.describe(
		`At most ${MAX_CATEGORY_NAME_LENGTH} characters, and not the name of another category, ${NOT_TAKEN}`
	);
const newNature = z
	.enum(TRANSACTION_NATURES)
	.describe('What the money of its transactions was for, unless one says otherwise.');
const newTagName = tagName.describe(`Not the name of another tag, ${NOT_TAKEN}`);
const newColor = z.enum(TAG_COLOR_TOKENS);

const positiveAmount = z
	.string()
	.regex(/^\d{1,15}(\.\d{1,6})?$/, 'Not a decimal number such as 250.00.')
	.describe('A decimal number as text, without a sign: `250.00`. Not zero.');
const unusualPercent = z
	.literal(UNUSUAL_PERCENTS)
	.describe('How far above its usual month a category goes, in percent.');
const UNUSUAL_SPENDING =
	'The category the to-do list of the dashboard names, once it has spent `from` or more. Never an alert. Null: off.';
const newGoalCurrent = positiveAmount.describe(
	'What is saved so far, as text. Not for a goal that follows a net worth account.'
);
const followed = z
	.string()
	.min(1)
	.max(64)
	.refine(isText, NOT_TEXT)
	.describe(
		'The `id` of a net worth account to follow, `checking`, `savings` or `investment`, in the currency of the goal: its balance is then what is saved.'
	);
/** No « < » or « > », as on the page. */
const ruleText = (value: string) => isText(value) && !/[<>]/.test(value);
const NOT_RULE_TEXT = 'Holds a control character, < or >.';
const ruleField = z
	.string()
	.trim()
	.min(1)
	.max(MAX_RULE_FIELD_LENGTH)
	.refine(ruleText, NOT_RULE_TEXT);
const ruleBound = positiveAmount.describe(
	'Without its sign, included, in the currency of the account of the rule. Without one, in the `currency` the rule has, else the base currency. Null: no limit.'
);
const ruleShape = {
	name: ruleField,
	match: ruleField.describe(
		'The text to look for in the label, whatever the case and the accents.'
	),
	regex: z.boolean().describe('Whether `match` is a regular expression, in the RE2 syntax.'),
	type: flowType.nullable().describe('Only for transactions of this type. Null: both.'),
	accountId: z
		.string()
		.max(64)
		.refine(isText, NOT_TEXT)
		.nullable()
		.describe('Only for this account. Null: all.'),
	minAmount: ruleBound.nullable(),
	maxAmount: ruleBound.nullable(),
	category: newCategory.unwrap().describe('The category it gives: the name of one that exists.'),
	nature: z.enum(TRANSACTION_NATURES).nullable().describe('The nature it gives. Null: none.'),
	tags: newTags.describe('The tags it adds. One that does not exist is created.'),
	enabled: z.boolean()
};
const scheduleShape = {
	name: z
		.string()
		.trim()
		.min(1)
		.max(MAX_SCHEDULED_LABEL_CHARS)
		.refine(ruleText, NOT_RULE_TEXT)
		.describe('A word of the label the bank gives it links it to its payments.'),
	type: flowType,
	amount: positiveAmount.describe('In the base currency, without a sign: `type` says which way.'),
	cadence,
	firstDate: bound
};
const newRate = z
	.string()
	.max(32)
	.refine(isText, NOT_TEXT)
	.describe('How much of `currency` one euro buys, as text: `1.0832`.');

const newSplits = z
	.array(
		z.strictObject({
			category: z
				.string()
				.max(191)
				.refine(isText, NOT_TEXT)
				.describe('The name of a category that exists.'),
			amount: newAmount.describe(
				'As text, with the sign of the amount of the transaction: `-12.50` for an expense.'
			),
			note: newNote.optional().describe(`At most ${MAX_SPLIT_NOTE_LENGTH} characters.`)
		})
	)
	.max(MAX_SPLITS_PER_TRANSACTION)
	.refine(
		({ length }) => length === 0 || length >= MIN_SPLITS_PER_TRANSACTION,
		`${MIN_SPLITS_PER_TRANSACTION} parts at least, or none.`
	);

const written = z.object({ data: z.object({ id }) });

const namesAField = (body: object) => Object.keys(body).length > 0;
const NO_FIELD = 'Name at least one field to change.';
const followsOrCounts = (goal: { current?: string; netWorthAccountId?: string | null }) =>
	goal.current === undefined || !goal.netWorthAccountId;
const FOLLOWS_OR_COUNTS = 'current: a goal that follows an account takes its balance.';

/**
 * What a `DELETE` answers (#1804): nothing is deleted before `deletesOn`, and the member can keep it
 * until then.
 */
const deletion = (scope: ApiScope, summary: string, affected: Record<string, z.ZodType> = {}) =>
	({
		scope,
		summary: `${summary} In a few days, unless the member keeps it.`,
		query: z.strictObject({
			force: z
				.literal('true')
				.optional()
				.describe('Delete at once and for good, with no way back. Needs `deletions:force` as well.')
		}),
		status: 202,
		response: z.object({
			data: z.object({
				id,
				deleted: z.boolean().describe('False while it waits.'),
				deletesOn: day.describe(
					'The first day it can go (UTC). Later when the member first opened the app after the request less than a day before.'
				),
				affected: z.object(affected).describe('What it changes besides, as counted now.')
			})
		})
	}) as const satisfies ApiOperation;

export const PAGE_SIZE = { default: 50, max: 200 } as const;
const noParameters = z.strictObject({});
const page = z.strictObject({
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
});
const nextCursor = z.string().nullable().describe('Null on the last page.');

export interface ApiOperation {
	/** The one it needs. Null: any token that works, for an answer that holds nothing of the member. */
	scope: ApiScope | null;
	/** Another one it needs as well. */
	also?: ApiScope;
	summary: string;
	query: z.ZodObject;
	/** What it answers in JSON. */
	response?: z.ZodObject;
	/** Or the types of the file it answers with. */
	file?: readonly string[];
	/** For a method that writes: the JSON it takes. */
	body?: z.ZodObject;
	/** Or the media types of the file it takes, sent as the whole body. */
	upload?: readonly string[];
	/** The answer when it wrote, 200 unless said. A 202 becomes a 200 when it is done at once (#1804). */
	status?: 200 | 201 | 202;
}

export const API_METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const;
export type ApiMethod = (typeof API_METHODS)[number];
export type ApiRoute = Partial<Record<ApiMethod, ApiOperation>>;

export const API_ROUTES = {
	'/api/v1/token': {
		GET: {
			scope: null,
			summary: 'What the access token of the request can do. Any token that works can ask.',
			query: noParameters,
			response: z.object({
				data: z.object({
					scopes: z.array(z.string()).describe('What it was created with. New names can come.'),
					changes: z
						.boolean()
						.describe(
							'False while the server lets the caller only read, whatever `scopes` holds. An AI assistant has a setting of its own.'
						)
				})
			})
		}
	},
	'/api/v1/accounts': {
		GET: {
			scope: 'accounts:read',
			summary: 'The accounts transactions belong to.',
			query: noParameters,
			response: z.object({ data: z.array(account) })
		},
		POST: {
			scope: 'accounts:write',
			summary: 'Add an account, as one created during an import.',
			query: noParameters,
			body: z.strictObject({ name: newAccountName, currency: newCurrency }),
			status: 201,
			response: written
		}
	},
	'/api/v1/accounts/[id]': {
		PATCH: {
			scope: 'accounts:write',
			summary:
				'Rename, archive or bring back an account, or choose the net worth account it feeds.',
			query: noParameters,
			body: z
				.strictObject({
					name: newAccountName.optional(),
					archived: z
						.boolean()
						.optional()
						.describe('Archived, it is no longer offered for an import. Its transactions stay.'),
					netWorthAccountId: z
						.string()
						.max(64)
						.refine(isText, NOT_TEXT)
						.nullable()
						.optional()
						.describe(
							'The `id` of a net worth account, not of type `real_estate` or `other`. Null: none.'
						)
				})
				.refine(namesAField, NO_FIELD),
			response: written
		}
	},
	'/api/v1/transactions': {
		GET: {
			scope: 'transactions:read',
			summary: 'Transactions, newest first, one page at a time.',
			query: z.strictObject({
				from: bound.optional().describe('First day, included.'),
				to: bound.optional().describe('Last day, included.'),
				accountId: id.optional().describe('Only this account.'),
				...page.shape
			}),
			response: z.object({ data: z.array(transaction), nextCursor })
		},
		POST: {
			scope: 'transactions:write',
			summary: 'Add a transaction, as one added by hand.',
			query: noParameters,
			body: z.strictObject({
				date: bound,
				label: newLabel,
				amount: newAmount,
				category: newCategory.optional(),
				tags: newTags.optional(),
				note: newNote.optional()
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/transactions/[id]': {
		PATCH: {
			scope: 'transactions:write',
			summary: 'Change the category, tags or note of a transaction. A field left out is kept.',
			query: noParameters,
			body: z
				.strictObject({
					category: newCategory
						.optional()
						.describe(
							'The name of a category that exists. Null goes back to the one it came with.'
						),
					tags: newTags.optional().describe('Names, replacing every tag it has.'),
					note: newNote.optional().describe('Only for a transaction that no bank or file brought.')
				})
				.refine(namesAField, NO_FIELD),
			response: written
		},
		DELETE: deletion('transactions:delete', 'Delete a transaction that no bank or file brought.', {
			splits: z.int().min(0).describe('Its parts, deleted with it.'),
			receipts: z.int().min(0).describe('Deleted with it, files included.')
		})
	},
	'/api/v1/transactions/[id]/details': {
		PATCH: {
			scope: 'transaction-details:write',
			summary:
				'Split a transaction, set its nature, or link it to the other side of a transfer. A field left out is kept.',
			query: noParameters,
			body: z
				.strictObject({
					splits: newSplits
						.optional()
						.describe(
							'Every part, replacing those it has. They add up to the amount of the transaction. An empty list undoes the split. Splitting one side of a transfer unlinks both.'
						),
					nature: nature
						.nullable()
						.optional()
						.describe('What the money was for. Null goes back to the one of its category.'),
					transferPairId: z
						.string()
						.max(64)
						.refine(isText, NOT_TEXT)
						.nullable()
						.optional()
						.describe(
							'The `id` of the other side of the transfer, in another account. Null unlinks both.'
						)
				})
				.refine(namesAField, NO_FIELD)
				.refine(
					({ splits, transferPairId }) => !splits?.length || !transferPairId,
					'transferPairId: a split transaction is no side of a transfer.'
				),
			response: written
		}
	},
	'/api/v1/transactions/[id]/receipts': {
		POST: {
			scope: 'receipts:write',
			summary: 'Attach a receipt to a transaction. The body is the file itself.',
			query: noParameters,
			upload: [...RECEIPT_MEDIA_TYPES, 'application/octet-stream'],
			status: 201,
			response: written
		}
	},
	'/api/v1/categories': {
		GET: {
			scope: 'transactions:read',
			summary: 'The categories, by name.',
			query: noParameters,
			response: z.object({
				data: z.array(
					z.object({
						id,
						name: z.string(),
						nature: nature
							.nullable()
							.describe('The nature set for its transactions. Null when none is set.')
					})
				)
			})
		},
		POST: {
			scope: 'categories:write',
			summary: 'Add a category.',
			query: noParameters,
			body: z.strictObject({ name: newCategoryName, nature: newNature.optional() }),
			status: 201,
			response: written
		}
	},
	'/api/v1/categories/[id]': {
		PATCH: {
			scope: 'categories:write',
			summary: 'Rename a category everywhere it is used, or change its nature.',
			query: noParameters,
			body: z
				.strictObject({
					name: newCategoryName.optional(),
					nature: newNature.nullable().optional().describe('Null: none.')
				})
				.refine(namesAField, NO_FIELD),
			response: z.object({
				data: z.object({
					id,
					affected: z
						.object({
							transactions: z.int(),
							splits: z.int().describe('Parts of transactions.'),
							rules: z.int(),
							budgets: z.int()
						})
						.describe(
							'How much is filed under this category once changed. A rename moves all of it.'
						)
				})
			})
		},
		DELETE: deletion('categories:delete', 'Delete a category that no split uses.', {
			transactions: z
				.int()
				.min(0)
				.describe('They stay, back in the category they came with, or in none.'),
			rules: z.int().min(0).describe('They file under it and stop, if they were on.'),
			budgets: z.int().min(0).describe('Deleted with it.')
		})
	},
	'/api/v1/notes': {
		GET: {
			scope: 'notes:read',
			summary:
				'The transactions that have a note, or a note on one of their parts, newest first, one page at a time.',
			query: z.strictObject({
				from: bound.optional().describe('First day, included.'),
				to: bound.optional().describe('Last day, included.'),
				...page.shape
			}),
			response: z.object({
				data: z.array(
					z.object({
						transactionId: id,
						date: day,
						note: z
							.string()
							.nullable()
							.describe(
								'On an imported transaction, the text of the bank with its numbers shortened.'
							),
						ownNote: z
							.string()
							.nullable()
							.describe('What you wrote on the transaction, wherever it came from.'),
						splits: z
							.array(z.string().nullable())
							.describe('The note of each part, in the order of the `splits` of the transaction.')
					})
				),
				nextCursor
			})
		}
	},
	'/api/v1/tags': {
		GET: {
			scope: 'transactions:read',
			summary: 'The tags, newest first, one page at a time.',
			query: page,
			response: z.object({ data: z.array(tag), nextCursor })
		},
		POST: {
			scope: 'tags:write',
			summary: 'Add a tag.',
			query: noParameters,
			body: z.strictObject({
				name: newTagName,
				color: newColor.optional().describe('Left out: one is chosen from the name.')
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/tags/[id]': {
		PATCH: {
			scope: 'tags:write',
			summary: 'Rename a tag or change its color.',
			query: noParameters,
			body: z
				.strictObject({ name: newTagName.optional(), color: newColor.optional() })
				.refine(namesAField, NO_FIELD),
			response: written
		},
		DELETE: deletion('tags:delete', 'Delete a tag.', {
			transactions: z.int().min(0).describe('They lose the tag and stay.'),
			rules: z.int().min(0).describe('They no longer add it, and stay.')
		})
	},
	'/api/v1/budgets': {
		GET: {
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
		POST: {
			scope: 'budgets:write',
			summary: 'Add a budget to a category that has none.',
			query: noParameters,
			body: z.strictObject({
				category: newCategory.unwrap().describe('The name of a category that exists.'),
				limit: newLimit,
				carry: newCarry.optional()
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/budgets/[id]': {
		PATCH: {
			scope: 'budgets:write',
			summary: 'Change the limit of a budget, or what happens to what is left.',
			query: noParameters,
			body: z
				.strictObject({ limit: newLimit.optional(), carry: newCarry.optional() })
				.refine(namesAField, NO_FIELD),
			response: written
		},
		DELETE: deletion('budgets:delete', 'Delete a budget.')
	},
	'/api/v1/net-worth': {
		GET: {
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
	},
	'/api/v1/net-worth/history': {
		GET: {
			scope: 'net-worth-history:read',
			summary: 'The net worth each time it changed, newest first, one page at a time.',
			query: z.strictObject({
				from: bound.optional().describe('First day (UTC), included.'),
				to: bound.optional().describe('Last day (UTC), included.'),
				...page.shape
			}),
			response: z.object({
				data: z.array(
					z.object({
						at: z.iso
							.datetime()
							.describe(
								'With a balance in another currency, the newest one is the moment of the request.'
							),
						total: amount.describe('In the base currency. Debts are taken off.')
					})
				),
				nextCursor,
				currency,
				leftOut: listed.describe(
					'Accounts missing from at least one point of the whole curve, for lack of an exchange rate.'
				)
			})
		}
	},
	'/api/v1/net-worth/accounts': {
		POST: {
			scope: 'net-worth:write',
			summary: 'Add an asset or a debt, as one entered by hand.',
			query: noParameters,
			body: z.strictObject({
				name: newName,
				type: z.enum(NET_WORTH_ACCOUNT_TYPES),
				balance: newBalance,
				currency: newCurrency,
				date: balanceDay.optional()
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/net-worth/accounts/[id]': {
		PATCH: {
			scope: 'net-worth:write',
			summary: 'Change the name or the balance of an asset or a debt that no bank updates.',
			query: noParameters,
			body: z
				.strictObject({
					name: newName.optional(),
					balance: newBalance.optional(),
					date: balanceDay.optional()
				})
				.refine(namesAField, NO_FIELD)
				.refine(
					({ balance, date }) => date === undefined || balance !== undefined,
					'date: send the balance it is for.'
				),
			response: written
		},
		DELETE: deletion(
			'net-worth:delete',
			'Delete an asset or a debt. The past of the curve keeps it.',
			{
				accounts: z.int().describe('No longer feed it, and stay.'),
				goals: z.int().describe('No longer follow it, and keep their amount.')
			}
		)
	},
	'/api/v1/goals': {
		GET: {
			scope: 'goals:read',
			summary: 'The savings goals and their progress, newest first, one page at a time.',
			query: page,
			response: z.object({ data: z.array(goal), nextCursor })
		},
		POST: {
			scope: 'goals:write',
			summary: 'Add a savings goal, in the base currency.',
			query: noParameters,
			body: z
				.strictObject({
					name: newName,
					target: positiveAmount,
					current: newGoalCurrent.optional(),
					netWorthAccountId: followed.optional(),
					targetDate: bound.optional()
				})
				.refine(followsOrCounts, FOLLOWS_OR_COUNTS),
			status: 201,
			response: written
		}
	},
	'/api/v1/goals/[id]': {
		PATCH: {
			scope: 'goals:write',
			summary: 'Change a savings goal. A field left out is kept.',
			query: noParameters,
			body: z
				.strictObject({
					name: newName.optional(),
					target: positiveAmount.optional().describe('In the currency of the goal, as text.'),
					current: newGoalCurrent.optional(),
					netWorthAccountId: followed
						.nullable()
						.optional()
						.describe(
							'The `id` of a net worth account to follow. Null: none, and what is saved stays as it was.'
						),
					targetDate: bound.nullable().optional().describe('Null: none.')
				})
				.refine(namesAField, NO_FIELD)
				.refine(followsOrCounts, FOLLOWS_OR_COUNTS),
			response: written
		},
		DELETE: deletion('goals:delete', 'Delete a savings goal.')
	},
	'/api/v1/rules': {
		GET: {
			scope: 'rules:read',
			summary:
				'The categorization rules, newest first, one page at a time. The oldest that matches applies.',
			query: page,
			response: z.object({ data: z.array(rule), nextCursor })
		},
		POST: {
			scope: 'rules:write',
			summary:
				'Add a categorization rule. It files the transactions to come, and past ones once applied.',
			query: noParameters,
			body: z.strictObject({
				...ruleShape,
				regex: ruleShape.regex.optional(),
				type: ruleShape.type.optional(),
				accountId: ruleShape.accountId.optional(),
				minAmount: ruleShape.minAmount.optional(),
				maxAmount: ruleShape.maxAmount.optional(),
				nature: ruleShape.nature.optional(),
				tags: ruleShape.tags.optional(),
				enabled: ruleShape.enabled.optional().describe('Left out: true.')
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/rules/[id]': {
		PATCH: {
			scope: 'rules:write',
			summary: 'Change a categorization rule. A field left out is kept.',
			query: noParameters,
			body: z
				.strictObject(ruleShape)
				.partial()
				.extend({ tags: ruleShape.tags.optional().describe('Names, replacing every tag it adds.') })
				.refine(namesAField, NO_FIELD),
			response: written
		},
		DELETE: deletion(
			'rules:delete',
			'Delete a categorization rule, and the tags that nothing else has.'
		)
	},
	'/api/v1/rules/apply': {
		POST: {
			scope: 'rules:write',
			also: 'transactions:write',
			summary:
				'File past transactions by the rules. One filed by hand or split is left alone, and no amount or date changes.',
			query: noParameters,
			body: z.strictObject({
				ruleId: z
					.string()
					.min(1)
					.max(64)
					.refine(isText, NOT_TEXT)
					.optional()
					.describe(
						'Only what this rule wins, the transactions a rule filed before included. Left out: every rule, on what no rule filed yet.'
					)
			}),
			response: z.object({
				data: z.object({
					changed: z.int().describe('How many transactions it filed. 0 when `repeated`.'),
					repeated: z.boolean().describe('This key was already used: nothing was done again.')
				})
			})
		}
	},
	'/api/v1/recurring': {
		GET: {
			scope: 'recurring:read',
			summary: 'The recurring payments of a month, last first, one page at a time.',
			query: z.strictObject({
				month: z
					.string()
					.regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Not a month such as 2026-01.')
					.optional()
					.describe('`YYYY-MM`, from the last 12 months on. Left out: this month (UTC).'),
				...page.shape
			}),
			response: z.object({
				data: z.array(payment),
				nextCursor,
				month: z.string(),
				currency,
				toPay: amount.describe('What is left to pay this month, without the `uncertain` ones.'),
				toReceive: amount.describe('What is still expected this month, counted the same way.'),
				conversion
			})
		}
	},
	'/api/v1/recurring/[id]': {
		PATCH: {
			scope: 'recurring:write',
			summary: 'Mark an upcoming or overdue payment as paid, or ignore it.',
			query: noParameters,
			body: z.strictObject({
				status: z
					.enum(['paid', 'ignored'])
					.describe(
						'`paid`: listed as `settled` from then on, for good. `ignored`: brought back in the app.'
					)
			}),
			response: written
		}
	},
	'/api/v1/recurring/schedules': {
		GET: {
			scope: 'recurring:read',
			summary: 'The planned payments added by hand, newest first, one page at a time.',
			query: page,
			response: z.object({ data: z.array(schedule), nextCursor })
		},
		POST: {
			scope: 'recurring:write',
			summary: 'Add a planned payment.',
			query: noParameters,
			body: z.strictObject(scheduleShape),
			status: 201,
			response: written
		}
	},
	'/api/v1/recurring/schedules/[id]': {
		PATCH: {
			scope: 'recurring:write',
			summary: 'Change a planned payment. A field left out is kept.',
			query: noParameters,
			body: z.strictObject(scheduleShape).partial().refine(namesAField, NO_FIELD),
			response: written
		},
		DELETE: deletion('recurring:delete', 'Delete a planned payment.')
	},
	'/api/v1/alerts': {
		GET: {
			scope: 'alerts:read',
			summary: 'The alerts of now, the most pressing first.',
			query: noParameters,
			response: z.object({ data: z.array(alert) })
		}
	},
	'/api/v1/alerts/settings': {
		GET: {
			scope: 'alerts:read',
			summary: 'Which alerts are on.',
			query: noParameters,
			response: z.object({
				data: z.object({
					consentExpiry: z.boolean(),
					weeklyDigest: z.boolean(),
					budgetLimit: z.boolean(),
					largeCharge: amount.nullable().describe('From this amount. Null: off.'),
					lowBalance: amount.nullable().describe('Under this amount. Null: off.'),
					unusualSpending: z
						.object({ percent: unusualPercent, from: amount })
						.nullable()
						.describe(UNUSUAL_SPENDING),
					currency
				})
			})
		},
		PATCH: {
			scope: 'alerts:write',
			summary: 'Choose which alerts are on. A field left out is kept.',
			query: noParameters,
			body: z
				.strictObject({
					consentExpiry: z.boolean().optional(),
					weeklyDigest: z.boolean().optional(),
					budgetLimit: z.boolean().optional(),
					largeCharge: positiveAmount
						.nullable()
						.optional()
						.describe('From this amount, as text. Null: off.'),
					lowBalance: newBalance
						.nullable()
						.optional()
						.describe('Under this amount, as text. Null: off.'),
					unusualSpending: z
						.strictObject({ percent: unusualPercent, from: positiveAmount })
						.nullable()
						.optional()
						.describe(UNUSUAL_SPENDING),
					currency: z
						.string()
						.max(3)
						.optional()
						.describe(
							'ISO 4217 code of the amounts, needed with one. Another one than the settings have is refused.'
						)
				})
				.refine(({ currency: _, ...choices }) => namesAField(choices), NO_FIELD)
				.refine(
					({ currency, largeCharge, lowBalance, unusualSpending }) =>
						currency !== undefined || (!largeCharge && !lowBalance && !unusualSpending),
					'currency: send the one the amounts are in.'
				),
			response: z.object({ data: z.object({}).describe('Empty: the change is made.') })
		}
	},
	'/api/v1/exchange-rates': {
		GET: {
			scope: 'exchange-rates:read',
			summary: 'The exchange rates entered by hand, the last added first, one page at a time.',
			query: page,
			response: z.object({
				data: z.array(
					z.object({
						id,
						currency,
						from: day.describe(
							'It applies from this day, until a newer rate, entered or published.'
						),
						rate: z.string().describe('How much of `currency` one euro buys, as text: `1.0832`.')
					})
				),
				nextCursor
			})
		},
		POST: {
			scope: 'exchange-rates:write',
			summary: 'Add an exchange rate, as one entered by hand.',
			query: noParameters,
			body: z.strictObject({
				currency: z.string().max(3).describe('ISO 4217 code, not the euro.'),
				from: bound.describe('The day it applies from, not after today (UTC).'),
				rate: newRate
			}),
			status: 201,
			response: written
		}
	},
	'/api/v1/exchange-rates/[id]': {
		PATCH: {
			scope: 'exchange-rates:write',
			summary: 'Change an exchange rate entered by hand.',
			query: noParameters,
			body: z.strictObject({ rate: newRate }),
			response: written
		},
		DELETE: deletion('exchange-rates:delete', 'Delete an exchange rate entered by hand.')
	},
	'/api/v1/reports': {
		GET: {
			scope: 'reports:read',
			summary: 'What came in and went out over a period, in all and by category.',
			query: z.strictObject({
				from: bound
					.optional()
					.describe('First day, included. With `to`. Left out: this month (UTC).'),
				to: bound.optional().describe('Last day, included. With `from`.')
			}),
			response: z.object({
				data: z.object({
					from: day,
					to: day,
					currency,
					income: amount,
					expense: amount.describe('Without a sign.'),
					balance: amount.describe('`income` less `expense`.'),
					incomeByCategory: z.array(share),
					expenseByCategory: z.array(share),
					transactions: z.int().describe('How many the period holds, without those in `leftOut`.'),
					transfersLeftOut: z
						.int()
						.describe('How many of them are transfers, which are in no figure.'),
					conversion
				})
			})
		}
	},
	'/api/v1/reports/monthly': {
		GET: {
			scope: 'reports:read',
			summary: 'What came in and went out each month: the last 12 and this one, oldest first.',
			query: noParameters,
			response: z.object({
				data: z.object({
					currency,
					months: z.array(
						z.object({
							month: z.string().describe('`YYYY-MM`.'),
							income: amount,
							expense: amount.describe('Without a sign.'),
							partial: z.boolean().describe('This month (UTC), not over yet.')
						})
					),
					conversion
				})
			})
		}
	},
	'/api/v1/reports/forecast': {
		GET: {
			scope: 'reports:read',
			summary: 'The balance day by day: the last 90 days, then the 90 to come.',
			query: noParameters,
			response: z.object({
				data: z.object({
					currency,
					fromBalance: z
						.boolean()
						.describe(
							'False without a checking account that can be counted: the balance is then zero today.'
						),
					days: z.array(
						z.object({
							date: day,
							balance: amount,
							projected: z
								.boolean()
								.describe(
									'After today (UTC): an estimate, from the recurring payments and the usual spending.'
								)
						})
					),
					conversion
				})
			})
		}
	},
	'/api/v1/imports': {
		GET: {
			scope: 'imports:read',
			summary: 'The imports, from a file or a bank connection, newest first, one page at a time.',
			query: page,
			response: z.object({
				data: z.array(
					z.object({
						id,
						importedAt: z.iso.datetime(),
						origin: z.enum(['file', 'bank']).describe('`bank`: a sync of a bank connection.'),
						name: z
							.string()
							.nullable()
							.describe(
								'The file, its long numbers shortened, or the bank. Null when it was not kept.'
							),
						accountId: id.nullable().describe('Null for an import from an old version.'),
						from: day.nullable().describe('First day: of the rows it read, or asked of the bank.'),
						to: day.nullable().describe('Last day: of the rows it read, or asked of the bank.'),
						rows: z.int().describe('How many it held.'),
						transactions: z.int().describe('How many of them are in the app now.'),
						duplicates: z.int().describe('Left out: already in the app.'),
						invalid: z
							.int()
							.describe(
								'Left out: not readable, zero, or in another currency. Always 0 for a bank.'
							)
					})
				),
				nextCursor
			})
		}
	},
	'/api/v1/bank-connections': {
		GET: {
			scope: 'bank-connections:read',
			summary: 'The bank connections: their state and last sync, newest first, one page at a time.',
			query: page,
			response: z.object({
				data: z.array(
					z.object({
						id,
						bank: z.string().nullable(),
						state: z
							.enum(['active', 'soon', 'ended'])
							.describe(
								`\`soon\`: to renew within ${CONSENT_SOON_DAYS} days. \`ended\`: no sync until renewed.`
							),
						expiresOn: day.nullable().describe('Null when the bank gave no date.'),
						lastSyncAt: z.iso
							.datetime()
							.nullable()
							.describe('The last try, whether it worked or not. Null: none yet.'),
						lastSyncOk: z
							.boolean()
							.nullable()
							.describe('Whether the last finished sync worked. Null when that is not known.'),
						accountIds: z.array(id).describe('The accounts it fills.')
					})
				),
				nextCursor
			})
		}
	},
	'/api/v1/statement-balances': {
		GET: {
			scope: 'statement-balances:read',
			summary:
				'The last statement balance recorded for each account, against its transactions, newest account first, one page at a time.',
			query: page,
			response: z.object({
				data: z.array(
					z.object({
						accountId: id,
						date: day,
						balance: amount.describe('What the statement says.'),
						difference: amount
							.nullable()
							.describe(
								'`balance` less the starting balance and the transactions up to that day. Null when they cannot be added up.'
							),
						currency
					})
				),
				nextCursor
			})
		}
	},
	'/api/v1/statement-balances/[id]': {
		PATCH: {
			scope: 'statement-balances:write',
			summary:
				'Record what a statement says an account holds. `id` is the one of the account. Refused when its transactions say otherwise.',
			query: noParameters,
			body: z.strictObject({
				date: bound.describe('The last day of the statement, not before the one recorded last.'),
				balance: newBalance.describe('A decimal number as text, in the currency of the account.')
			}),
			response: z.object({
				data: z.object({
					id,
					compared: z
						.boolean()
						.describe(
							'False for the first statement of an account: it sets the starting balance, with nothing to compare.'
						)
				})
			})
		}
	},
	'/api/v1/receipts': {
		GET: {
			scope: 'receipts:read',
			summary: 'The receipts, without their files, newest first, one page at a time.',
			query: page,
			response: z.object({
				data: z.array(
					z.object({
						id,
						transactionId: id,
						fileName: z.string(),
						mediaType: z.enum(RECEIPT_MEDIA_TYPES),
						size: z.int().describe('In bytes.'),
						addedAt: z.iso.datetime(),
						available: z
							.boolean()
							.describe('False when a restored backup did not bring its file back yet.')
					})
				),
				nextCursor
			})
		}
	},
	'/api/v1/receipts/[id]': {
		DELETE: deletion('receipts:delete', 'Delete a receipt, file included.')
	},
	'/api/v1/receipts/[id]/file': {
		GET: {
			scope: 'receipts:read',
			summary: 'The file of a receipt, as a download.',
			query: noParameters,
			file: RECEIPT_MEDIA_TYPES
		}
	}
} as const satisfies Record<string, ApiRoute>;

export type ApiRouteId = keyof typeof API_ROUTES;
type Routes = typeof API_ROUTES;
/** The routes that answer to one method. */
export type RouteWith<M extends ApiMethod> = {
	[Id in ApiRouteId]: Routes[Id] extends Record<M, ApiOperation> ? Id : never;
}[ApiRouteId];
type Operation<Id extends ApiRouteId, M extends ApiMethod> =
	Routes[Id] extends Record<M, infer Op extends ApiOperation> ? Op : never;
export type ApiQuery<Id extends ApiRouteId, M extends ApiMethod = 'GET'> = z.output<
	Operation<Id, M>['query']
>;
export type ApiAnswer<Id extends ApiRouteId, M extends ApiMethod = 'GET'> =
	Operation<Id, M> extends { response: infer Schema extends z.ZodObject } ? z.input<Schema> : never;
export type ApiBody<Id extends ApiRouteId, M extends ApiMethod> = z.output<
	NonNullable<Operation<Id, M>['body']>
>;

export function isApiRouteId(value: string | null): value is ApiRouteId {
	return value !== null && Object.hasOwn(API_ROUTES, value);
}

/** What a method of a route does, or undefined when the route does not take it. */
export function operationOf(route: ApiRouteId, method: string): ApiOperation | undefined {
	const operations: ApiRoute = API_ROUTES[route];
	return API_METHODS.some((each) => each === method) ? operations[method as ApiMethod] : undefined;
}

/** Every scope an operation needs. */
export const scopesOf = ({ scope, also }: Pick<ApiOperation, 'scope' | 'also'>): ApiScope[] =>
	[scope, also].filter((each) => each != null);

/** A route a token with these scopes can read, for the command shown with a new token. */
export function firstRouteOf(scopes: readonly ApiScope[]): ApiRouteId | undefined {
	return (Object.keys(API_ROUTES) as ApiRouteId[]).find((route) => {
		const read = operationOf(route, 'GET');
		return read?.scope != null && scopes.includes(read.scope);
	});
}

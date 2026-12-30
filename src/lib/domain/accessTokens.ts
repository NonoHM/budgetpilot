/**
 * What a member chooses when creating an access token (#1523), shared by the form and the server.
 *
 * Every token ends, and there is no « never ». A forgotten token in an old script is the common way
 * one leaks, and an end date bounds it without anyone having to remember.
 */

/** What the instance allows, in whole days: `BP_API_TOKEN_MIN_DAYS` and `BP_API_TOKEN_MAX_DAYS`. */
export interface TokenLife {
	min: number;
	max: number;
}

const USUAL_DAYS = [30, 90, 365];
const DEFAULT_DAYS = 90;

/** The lives offered in one tap: the usual ones allowed, and the longest when it is shorter than a year. */
export function accessTokenDayChoices({ min, max }: TokenLife): number[] {
	const usual = USUAL_DAYS.filter((days) => days >= min && days <= max);
	return max < 365 && !usual.includes(max) ? [...usual, max] : usual;
}

/** 90 days, or the longest offered under it, or the shortest offered. */
export function defaultAccessTokenDays(life: TokenLife): number {
	const offered = accessTokenDayChoices(life);
	return offered.findLast((days) => days <= DEFAULT_DAYS) ?? offered[0];
}

/**
 * What a token may do, each one a choice when creating it. Categories come with the transactions:
 * they are what a transaction is filed under. Stored by name, so no update of the app ever adds one
 * to a token that exists: a token made to read stays one (#1731). A name is final once a token holds
 * it: #1747 has the table of them all, those still to come included.
 */
export const API_READ_SCOPES = [
	'accounts:read',
	'transactions:read',
	'budgets:read',
	'net-worth:read',
	'net-worth-history:read',
	'goals:read',
	'rules:read',
	'notes:read',
	'recurring:read',
	'alerts:read',
	'exchange-rates:read',
	'reports:read',
	'imports:read',
	'bank-connections:read',
	'statement-balances:read',
	'receipts:read'
] as const;
/** What the form ticks: the reads of 1.6. A later one is the member's own choice (#1799). */
export const DEFAULT_API_SCOPES = API_READ_SCOPES.slice(0, 4);
/** Never chosen for the member: the form offers them unticked. */
export const API_WRITE_SCOPES = [
	'accounts:write',
	'transactions:write',
	'categories:write',
	'tags:write',
	'budgets:write',
	'net-worth:write',
	'goals:write',
	'rules:write',
	'recurring:write',
	'alerts:write',
	'exchange-rates:write',
	'transaction-details:write',
	'receipts:write',
	'statement-balances:write'
] as const;
export const API_SCOPES = [...API_READ_SCOPES, ...API_WRITE_SCOPES] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const isWriteScope = (scope: ApiScope): boolean => scope.endsWith(':write');

/** What a permission is about: its name without the verb. */
export type ApiSubject = ApiScope extends `${infer Subject}:${string}` ? Subject : never;

/** Where the form shows each subject (#1856). Each one is in one family, once. */
export const API_SUBJECT_FAMILIES = {
	transactions: [
		'transactions',
		'notes',
		'categories',
		'tags',
		'transaction-details',
		'receipts',
		'rules'
	],
	accounts: ['accounts', 'statement-balances', 'imports', 'bank-connections'],
	budgets: ['budgets', 'goals', 'recurring', 'alerts', 'reports'],
	'net-worth': ['net-worth', 'net-worth-history', 'exchange-rates']
} as const satisfies Record<string, readonly ApiSubject[]>;
export type ApiFamily = keyof typeof API_SUBJECT_FAMILIES;

/**
 * The one choice a subject takes in the form. « write » alone stays possible: a script that only adds
 * an expense has no need to read the account.
 */
const LEVEL_VERBS = {
	none: [],
	read: ['read'],
	write: ['write'],
	both: ['read', 'write']
} as const;
export type AccessLevel = keyof typeof LEVEL_VERBS;
const ACCESS_LEVELS = Object.keys(LEVEL_VERBS) as AccessLevel[];

const scopesAt = (subject: ApiSubject, level: AccessLevel): string[] =>
	LEVEL_VERBS[level].map((verb) => `${subject}:${verb}`);

/** The levels that exist for a subject: some can only be read, others only changed. */
export const accessLevelsOf = (subject: ApiSubject): AccessLevel[] =>
	ACCESS_LEVELS.filter((level) =>
		scopesAt(subject, level).every((name) => API_SCOPES.some((scope) => scope === name))
	);

export const accessLevelOf = (granted: readonly ApiScope[], subject: ApiSubject): AccessLevel => {
	const held = granted.filter((scope) => scopesAt(subject, 'both').includes(scope));
	return ACCESS_LEVELS.findLast((level) =>
		scopesAt(subject, level).every((name) => held.some((scope) => scope === name))
	)!;
};

/** The same permissions with this subject at `level`, in the order of `API_SCOPES`. */
export const withAccessLevel = (
	granted: readonly ApiScope[],
	subject: ApiSubject,
	level: AccessLevel
): ApiScope[] =>
	API_SCOPES.filter((scope) =>
		scopesAt(subject, 'both').includes(scope)
			? scopesAt(subject, level).includes(scope)
			: granted.includes(scope)
	);

/** The posted choices, or null when there is none or one this version does not know. */
export function parseAccessTokenScopes(values: readonly string[]): ApiScope[] | null {
	const scopes = API_SCOPES.filter((scope) => values.includes(scope));
	const known = values.every((value) => scopes.some((scope) => scope === value));
	return scopes.length > 0 && known ? scopes : null;
}

export const ACCESS_TOKEN_NAME_MAX = 60;

/** The posted number of days, or null: anything the instance does not allow is refused, never rounded. */
export function parseAccessTokenDays(value: string, { min, max }: TokenLife): number | null {
	const days = /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 0;
	return days >= min && days <= max ? days : null;
}

/** The name as stored, or null when there is none to store. */
export function parseAccessTokenName(value: string): string | null {
	const name = value.trim().replace(/\s+/g, ' ');
	return name && name.length <= ACCESS_TOKEN_NAME_MAX && !/\p{Cc}/u.test(name) ? name : null;
}

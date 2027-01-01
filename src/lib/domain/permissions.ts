import type { ApiScope, FORCE_DELETION } from './accessTokens';

/**
 * Everything a role can give, in a closed list (#2010). A person has one role in one place: the
 * instance, or a space that holds accounts and budgets. The two never mix: an administrator gets
 * nothing in a space they are not in, and a right in a space gives nothing on the instance.
 */
export const INSTANCE_PERMISSIONS = [
	'members:read',
	'members:invite',
	'members:delete',
	'settings:read',
	'settings:write',
	/**
	 * What no other role may ever be given, since each of them opens the rest: naming an
	 * administrator, resetting a password, the settings of sign-in, of the API and of the AI.
	 */
	'administrator'
] as const;
export type InstancePermission = (typeof INSTANCE_PERMISSIONS)[number];

/**
 * In a space, the words the scopes of the API already use, and what the API does not offer. Reading
 * is a single permission: hiding one subject would leak through the totals, the search and the
 * exports.
 */
export type SpacePermission =
	| 'space:read'
	| Exclude<ApiScope, typeof FORCE_DELETION | `${string}:read`>
	| 'imports:write'
	| 'bank-connections:write'
	| 'base-currency:write'
	| 'backup:restore';

export type Permission = InstancePermission | SpacePermission;

const isOfInstance = (permission: Permission): permission is InstancePermission =>
	INSTANCE_PERMISSIONS.some((each) => each === permission);

/** Everybody is alone in their own space, and may do everything there. */
export const holds = ({ role }: { role: string }, permission: Permission): boolean =>
	role === 'ADMIN' || !isOfInstance(permission);

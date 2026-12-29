import type { Role } from '$lib/server/database/types';
import { readChoiceSetting } from '$lib/server/env/readSetting';

/**
 * WHOM THE INSTANCE ASKS TWO-FACTOR OF (#1740), and the only place that decides it. A member it
 * applies to, whose two-factor is off, reaches `/two-factor-setup` and nothing else (`handleAuth`),
 * and their access tokens are refused until then. Read at each request, so a change reaches the
 * sessions already open.
 *
 * Nobody is locked out: setting it up asks for the password and a code from the new app, and
 * `BP_REQUIRE_TWO_FACTOR=off` in `.env` wins over the value stored from /admin
 * (`env/instanceSettings.ts`).
 */
export type TwoFactorRequirement = 'off' | 'admins' | 'everyone';

/** The registry refuses any other value (`env/settings.ts`). */
const inForce = () => readChoiceSetting('BP_REQUIRE_TWO_FACTOR') as TwoFactorRequirement;

export function isTwoFactorRequired(role: Role): boolean {
	const required = inForce();
	return required === 'everyone' || (required === 'admins' && role === 'ADMIN');
}

export const needsTwoFactorSetup = (user: { role: Role; totpEnabled: boolean }): boolean =>
	!user.totpEnabled && isTwoFactorRequired(user.role);

/** The members `required` would hold back, as a query. */
export const heldBackWhere = (required: Exclude<TwoFactorRequirement, 'off'>) => ({
	totpEnabled: false,
	...(required === 'admins' && { role: 'ADMIN' as const })
});

/** `needsTwoFactorSetup` false, as a query on the member. */
export function notHeldBackWhere() {
	const required = inForce();
	return required === 'off' ? {} : { NOT: heldBackWhere(required) };
}

export function assertRequireTwoFactorConfigured(): void {
	inForce();
}

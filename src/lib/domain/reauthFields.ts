/**
 * The form field names a re-authentication reads, defined once for both sides of the wire.
 *
 * `server/auth/reauth.ts` reads them off the posted form and `components/ui/ReauthFields.svelte`
 * renders inputs carrying them. A name retyped on one side and not the other is a form whose
 * password never arrives, which the server answers as « missing password » forever: the defect
 * would look exactly like a user who left the field empty.
 */
export const REAUTH_FIELDS = {
	password: 'currentPassword',
	code: 'code'
} as const;

/** The code of the authenticator being set up in place of another, beside the two above (#1740). */
export const NEW_TOTP_CODE_FIELD = 'newCode';

/**
 * The ways a member can confirm access where one factor is enough, each with the field it posts. The
 * page offers the ones the account has, in this order. A further method (#193) adds its name here,
 * its field in `ReauthFields.svelte` and its judgement in `decideOneFactor`.
 */
export type AccessMethod = keyof typeof REAUTH_FIELDS;

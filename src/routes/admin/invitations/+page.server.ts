import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { isNonAsciiEmail, requireAdmin, validateNewEmail } from '$lib/server/auth';
import { asAdministrator } from '$lib/server/auth/administrators';
import {
	createInvitation,
	listPendingInvitations,
	readInvitationFilter,
	revokeInvitation
} from '$lib/server/auth/invitations';
import { env } from '$env/dynamic/private';
import { logAdminAction } from '$lib/server/logging/authz';
import { configuredOrigin } from '$lib/server/origin';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	requireAdmin(locals.user);
	return listPendingInvitations(
		readInvitationFilter(url.searchParams),
		url.searchParams.get('page')
	);
};

export const actions: Actions = {
	createInvitation: async ({ locals, request }) => {
		const admin = requireAdmin(locals.user);
		const formData = await request.formData();
		const rawEmail = getFormValue(formData, 'email');
		const email = rawEmail ? validateNewEmail(rawEmail) : null;
		if (rawEmail && !email) {
			// Same split as /register: an address rejected only by the ASCII rule is well-formed,
			// so saying "invalid" would send the admin looking for a typo that is not there.
			return fail(400, {
				inviteError: isNonAsciiEmail(rawEmail)
					? m.admin_error_email_non_ascii()
					: m.admin_error_invalid_email()
			});
		}

		// #1147: the link carries the token, so it is never built on the request's host. Checked
		// before the row exists, so a refusal leaves no invitation nobody can hand out. No log line:
		// nothing is written, and under `node build` boot already reports config_origin_unset.
		const origin = configuredOrigin(env);
		if (!origin) return fail(503, { inviteError: m.admin_error_invite_origin_unset() });

		const invitation = await asAdministrator(admin, (tx) => createInvitation(admin.id, email, tx));
		logAdminAction(admin.id, 'create_invitation');
		const inviteUrl = new URL(`/register?invite=${invitation.token}`, origin).toString();

		return {
			inviteUrl,
			inviteEmail: invitation.email,
			inviteExpiresAt: invitation.expiresAt.toISOString()
		};
	},
	revokeInvitation: async ({ locals, request }) => {
		const admin = requireAdmin(locals.user);
		const formData = await request.formData();
		const invitationId = getFormValue(formData, 'invitationId');
		if (!invitationId)
			return fail(400, { revokeInviteError: m.admin_error_invitation_not_found() });

		const revoked = await asAdministrator(admin, (tx) => revokeInvitation(invitationId, tx));
		// authz-exempt: admin power is unscoped by design, so a missing invitation is not an authorization failure (L4a)
		if (!revoked) return fail(404, { revokeInviteError: m.admin_error_invitation_not_found() });
		logAdminAction(admin.id, 'revoke_invitation');

		return { revokeInviteSuccess: m.admin_invitation_revoked() };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

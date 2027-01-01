import { env } from '$env/dynamic/private';
import { heldConsents, withdrawConsents } from '$lib/server/banking/sync/consent';
import { fail, redirect, type Actions, type Cookies, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { sendSecurityNoticeTo } from '$lib/server/auth/securityNotice';
import { cancelAssistant } from '$lib/server/assistant/answer';
import { commitWithRotatedToken, hashPassword, requireAdmin } from '$lib/server/auth';
import { judgeAdministrator } from '$lib/server/auth/administrators';
import { endMemberAccess, reactivateMember, suspendMember } from '$lib/server/auth/suspension';
import { listMembers, readMemberFilter } from '$lib/server/auth/members';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { TransactionClient } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import type { PageServerLoad } from './$types';
import {
	generateTemporaryPassword,
	setTemporaryPassword,
	temporaryPasswordEndsAt
} from '$lib/server/auth/temporaryPassword';
import { logAccessTokensRevoked } from '$lib/server/logging/authn';
import { logAdminAction } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { flushReceiptRemovals, queueReceiptFiles } from '$lib/server/receipts/removals';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { isMissingRecord } from '$lib/server/database/upsert';
import { removeUpdateCopyWithAccount } from '$lib/server/database/updateCopyRetention';

export const load: PageServerLoad = async ({ locals, url }) => {
	const admin = requireAdmin(locals.user);
	// The address of the settings before they had pages (#1878), still in bookmarks.
	if (url.searchParams.get('view') === 'settings') redirect(307, '/admin/settings');

	const [{ members, paging }, adminAccount] = await Promise.all([
		listMembers(readMemberFilter(url.searchParams), url.searchParams.get('page')),
		// Whether the admin's OWN re-authentication asks for a code (#229): the dialogs render the
		// field only then, and the server asks for it regardless of what the page rendered.
		prisma.user.findUnique({ where: { id: admin.id }, select: { totpEnabled: true } })
	]);

	return {
		currentUserId: admin.id,
		reauthAsksCode: adminAccount?.totpEnabled === true,
		temporaryPasswordHours: readIntegerSetting('BP_TEMPORARY_PASSWORD_HOURS'),
		members,
		paging
	};
};

/**
 * The two roles, and what the log calls giving each. A closed list: what is posted is looked up in it.
 */
const ROLE_ACTIONS = { ADMIN: 'grant_admin', USER: 'revoke_admin' } as const;

/**
 * Commits a change to ANOTHER account, or answers null when that account is gone. Whoever makes it is
 * an administrator still, so one is left whatever became of the other (#438): somebody demoted a
 * moment ago changes nothing.
 */
async function changeAccount<T>(
	admin: ReturnType<typeof requireAdmin>,
	cookies: Cookies,
	change: (tx: TransactionClient) => Promise<T>
): Promise<T | null> {
	try {
		return await commitWithRotatedToken(admin, cookies, async (tx) => {
			await judgeAdministrator(tx, admin);
			return change(tx);
		});
	} catch (caught) {
		if (isMissingRecord(caught)) return null;
		throw caught;
	}
}

/** The account an access action is about: its id, or the refusal to answer. */
async function accessTarget(
	action: 'suspendUser' | 'reactivateUser' | 'endSessions',
	{
		getClientAddress,
		locals,
		request
	}: Pick<RequestEvent, 'getClientAddress' | 'locals' | 'request'>
) {
	const admin = requireAdmin(locals.user);
	const ip = resolveClientAddress({ getClientAddress, request });
	const form = await request.formData();
	const targetUserId = getFormValue(form, 'targetUserId');
	if (!targetUserId) return fail(400, { accessError: m.admin_error_invalid_user() });

	const reauth = await reauthenticate(action, { user: admin, ip, form });
	if (!reauth.ok) return fail(400, { accessError: reauthRefusalMessage(reauth) });

	const target = await prisma.user.findUnique({
		where: { id: targetUserId },
		select: { id: true }
	});
	// authz-exempt: admin power is unscoped by design, so a missing target is not an authorization failure (L4a)
	if (!target) return accountGone();
	// Another administrator does it, so there is always one left. One's own sessions are in the settings.
	if (target.id === admin.id) return fail(400, { accessError: m.admin_error_self_access() });
	return { admin, id: target.id };
}

// authz-exempt: as above
const accountGone = () => fail(404, { accessError: m.admin_error_user_not_found() });

/**
 * Every action below compares the account FOUND with the administrator's own, never the id posted:
 * MySQL and MariaDB find a row whatever the capitals of its id and the spaces after it (#1045).
 */
export const actions: Actions = {
	setRole: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const targetUserId = getFormValue(formData, 'targetUserId');
		const role = (['ADMIN', 'USER'] as const).find((one) => one === formData.get('role'));

		if (!targetUserId || !role) return fail(400, { roleError: m.admin_error_invalid_user() });

		// As the two actions below: it opens, or closes, the whole panel.
		const reauth = await reauthenticate('setRole', { user: admin, ip, form: formData });
		if (!reauth.ok) return fail(400, { roleError: reauthRefusalMessage(reauth) });

		const target = await prisma.user.findUnique({
			where: { id: targetUserId },
			select: { id: true }
		});
		// authz-exempt: admin power is unscoped by design, so a missing target is not an authorization failure (L4a)
		if (!target) return fail(404, { roleError: m.admin_error_user_not_found() });
		// Another administrator does it, so there is always one left.
		if (target.id === admin.id) return fail(400, { roleError: m.admin_error_self_role() });

		const changed = await changeAccount(admin, cookies, async (tx) => {
			const { count } = await tx.user.updateMany({
				where: { id: target.id, role: { not: role } },
				data: { role }
			});
			// Throws when there is none: no row changed for lack of an account.
			if (count === 0) await tx.user.findUniqueOrThrow({ where: { id: target.id } });
			return count === 1;
		});
		// authz-exempt: as above, for an account deleted since
		if (changed === null) return fail(404, { roleError: m.admin_error_user_not_found() });
		// Sent twice, or already done from another screen: nothing changed, so nothing is logged.
		if (changed) logAdminAction(admin.id, ROLE_ACTIONS[role], target.id);
		return { roleSuccess: m.admin_role_success() };
	},
	deleteUser: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const targetUserId = getFormValue(formData, 'targetUserId');

		if (!targetUserId) return fail(400, { deleteError: m.admin_error_invalid_user() });

		// #229: the ADMIN proves their own password, plus TOTP when they have it, before acting on
		// another account. Ahead of the target lookup, so an admin session alone learns nothing more.
		const reauth = await reauthenticate('deleteUser', { user: admin, ip, form: formData });
		if (!reauth.ok) return fail(400, { deleteError: reauthRefusalMessage(reauth) });

		const target = await prisma.user.findUnique({
			where: { id: targetUserId },
			select: { id: true }
		});
		// authz-exempt: admin power is unscoped by design, so a missing target is not an authorization failure (L4a)
		if (!target) return fail(404, { deleteError: m.admin_error_user_not_found() });
		if (target.id === admin.id) return fail(400, { deleteError: m.admin_error_self_delete() });

		// The ADMIN's session token is replaced in the same commit (#249).
		// The count is returned from the callback, the committed attempt's own answer (L4b-2).
		const deleted = await changeAccount(admin, cookies, async (tx) => {
			await queueReceiptFiles(tx, target.id);
			await tx.session.deleteMany({ where: { userId: target.id } });
			// Transactions before the user — see the identical comment in settings/+page.server.ts's
			// deleteAccount. Deleting the user cascades into Category and Transaction in an order
			// the engine chooses, and TransactionSplit is RESTRICT on Category, so on PostgreSQL
			// the delete fails outright for any user who has ever split a transaction.
			const { count } = await tx.transaction.deleteMany({ where: { userId: target.id } });
			const consents = await heldConsents(tx, target.id);
			await tx.user.delete({ where: { id: target.id } });
			return { count, consents };
		});
		// authz-exempt: as above, for an account deleted since
		if (deleted === null) return fail(404, { deleteError: m.admin_error_user_not_found() });
		cancelAssistant(target.id);
		await flushReceiptRemovals();
		removeUpdateCopyWithAccount();
		logAdminAction(admin.id, 'delete_user', target.id);
		logSensitiveDelete(admin.id, deleted.count, 'delete_user', target.id);
		const consentsKept = await withdrawConsents(deleted.consents, env);
		return {
			deleteSuccess: m.admin_delete_success(),
			// Not which bank: an administrator is never shown where a member banks. That there was one is
			// said on purpose, since nobody else can tell the member.
			...(consentsKept.length > 0 && { consentKept: true })
		};
	},
	resetPassword: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const targetUserId = getFormValue(formData, 'targetUserId');

		if (!targetUserId) return fail(400, { resetError: m.admin_error_invalid_user() });

		// #229: same gate as deleteUser. A reset hands whoever holds the session a working password
		// for another account, so a session alone must not be enough.
		const reauth = await reauthenticate('resetPassword', { user: admin, ip, form: formData });
		if (!reauth.ok) return fail(400, { resetError: reauthRefusalMessage(reauth) });

		const target = await prisma.user.findUnique({
			where: { id: targetUserId },
			select: { id: true, email: true }
		});
		// authz-exempt: admin power is unscoped by design, so a missing target is not an authorization failure (L4a)
		if (!target) return fail(404, { resetError: m.admin_error_user_not_found() });
		if (target.id === admin.id) return fail(400, { resetError: m.admin_error_self_reset() });

		const temporaryPassword = generateTemporaryPassword();
		const passwordHash = await hashPassword(temporaryPassword);
		const expiresAt = temporaryPasswordEndsAt(readIntegerSetting('BP_TEMPORARY_PASSWORD_HOURS'));

		const tokens = await changeAccount(admin, cookies, (tx) =>
			setTemporaryPassword(tx, target.id, { passwordHash, expiresAt }, 'password_reset_by_admin')
		);
		// authz-exempt: as above, for an account deleted since
		if (tokens === null) return fail(404, { resetError: m.admin_error_user_not_found() });
		logAdminAction(admin.id, 'reset_password', target.id);
		sendSecurityNoticeTo(target.id, 'password_reset_by_admin', { locale: getLocale() });
		logAccessTokensRevoked(target.id, 'password_reset_by_admin', tokens);

		return {
			resetTargetUserId: target.id,
			resetTargetEmail: target.email,
			temporaryPassword,
			temporaryPasswordExpiresAt: expiresAt
		};
	},
	suspendUser: async (event) => {
		const target = await accessTarget('suspendUser', event);
		if (!('admin' in target)) return target;
		const { admin, id } = target;
		const done = await changeAccount(admin, event.cookies, async (tx) => ({
			ended: await suspendMember(tx, id)
		}));
		if (!done) return accountGone();
		cancelAssistant(id);
		// Sent twice, or already done from another screen: nothing changed, so nothing is logged.
		if (done.ended) {
			logAdminAction(admin.id, 'suspend_user', id);
			logAccessTokensRevoked(id, 'suspended_by_admin', done.ended.tokens);
		}
		return { accessSuccess: m.admin_suspend_success() };
	},
	reactivateUser: async (event) => {
		const target = await accessTarget('reactivateUser', event);
		if (!('admin' in target)) return target;
		const { admin, id } = target;
		const changed = await changeAccount(admin, event.cookies, (tx) => reactivateMember(tx, id));
		if (changed === null) return accountGone();
		if (changed) logAdminAction(admin.id, 'reactivate_user', id);
		return { accessSuccess: m.admin_reactivate_success() };
	},
	endSessions: async (event) => {
		const target = await accessTarget('endSessions', event);
		if (!('admin' in target)) return target;
		const { admin, id } = target;
		const done = await changeAccount(admin, event.cookies, async (tx) => ({
			ended: await endMemberAccess(tx, id)
		}));
		if (!done) return accountGone();
		cancelAssistant(id);
		if (done.ended) {
			logAdminAction(admin.id, 'end_sessions', id);
			logAccessTokensRevoked(id, 'sessions_ended_by_admin', done.ended.tokens);
		}
		return { accessSuccess: m.admin_end_sessions_success() };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

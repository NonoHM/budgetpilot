import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { commitWithRotatedToken, hashPassword, requireAdmin } from '$lib/server/auth';
import { listMembers, readMemberFilter } from '$lib/server/auth/members';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { prisma } from '$lib/server/db';
import type { PageServerLoad } from './$types';
import {
	generateTemporaryPassword,
	setTemporaryPassword
} from '$lib/server/auth/temporaryPassword';
import { logAccessTokensRevoked } from '$lib/server/logging/authn';
import { logAdminAction } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { flushReceiptRemovals, queueReceiptFiles } from '$lib/server/receipts/removals';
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
		members,
		paging
	};
};

export const actions: Actions = {
	deleteUser: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const targetUserId = getFormValue(formData, 'targetUserId');

		if (!targetUserId) return fail(400, { deleteError: m.admin_error_invalid_user() });
		if (targetUserId === admin.id) return fail(400, { deleteError: m.admin_error_self_delete() });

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

		// The ADMIN's session token is replaced in the same commit (#249).
		// The count is returned from the callback, the committed attempt's own answer (L4b-2).
		const deleted = await commitWithRotatedToken(admin, cookies, async (tx) => {
			await queueReceiptFiles(tx, targetUserId);
			await tx.session.deleteMany({ where: { userId: targetUserId } });
			// Transactions before the user — see the identical comment in settings/+page.server.ts's
			// deleteAccount. Deleting the user cascades into Category and Transaction in an order
			// the engine chooses, and TransactionSplit is RESTRICT on Category, so on PostgreSQL
			// the delete fails outright for any user who has ever split a transaction.
			const { count } = await tx.transaction.deleteMany({ where: { userId: targetUserId } });
			await tx.user.delete({ where: { id: targetUserId } });
			return count;
		});
		await flushReceiptRemovals();
		removeUpdateCopyWithAccount();
		logAdminAction(admin.id, 'delete_user', target.id);
		logSensitiveDelete(admin.id, deleted, 'delete_user', target.id);
		return { deleteSuccess: m.admin_delete_success() };
	},
	resetPassword: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const targetUserId = getFormValue(formData, 'targetUserId');

		if (!targetUserId) return fail(400, { resetError: m.admin_error_invalid_user() });
		if (targetUserId === admin.id) return fail(400, { resetError: m.admin_error_self_reset() });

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

		const temporaryPassword = generateTemporaryPassword();
		const passwordHash = await hashPassword(temporaryPassword);

		const tokens = await commitWithRotatedToken(admin, cookies, (tx) =>
			setTemporaryPassword(tx, targetUserId, passwordHash, 'password_reset_by_admin')
		);
		logAdminAction(admin.id, 'reset_password', target.id);
		logAccessTokensRevoked(target.id, 'password_reset_by_admin', tokens);

		return {
			resetTargetUserId: targetUserId,
			resetTargetEmail: target.email,
			temporaryPassword
		};
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

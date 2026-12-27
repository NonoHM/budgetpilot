import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	commitWithRotatedToken,
	hashPassword,
	requireUser,
	revokeSessionsOtherThan,
	verifyPassword
} from '$lib/server/auth';
import {
	newPasswordMinLength,
	passwordRefusalMessage,
	refuseNewPassword
} from '$lib/server/auth/passwordPolicy';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { prisma } from '$lib/server/db';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	if (!user.forcePasswordChange) throw redirect(303, '/');
	return { email: user.email, passwordMinLength: newPasswordMinLength() };
};

export const actions: Actions = {
	default: async ({ cookies, locals, request }) => {
		const user = requireUser(locals.user);
		if (!user.forcePasswordChange) throw redirect(303, '/');

		const formData = await request.formData();
		const newPassword = getFormValue(formData, 'newPassword');
		const confirmPassword = getFormValue(formData, 'confirmPassword');

		if (newPassword !== confirmPassword) {
			return fail(400, { passwordError: m.settings_password_mismatch() });
		}
		const refusal = refuseNewPassword(newPassword, user);
		if (refusal) return fail(400, { passwordError: passwordRefusalMessage(refusal) });

		// ASVS v5.0.0-6.4.1: an initial secret never becomes the long term password. Whoever set or
		// passed on the temporary one would keep it.
		const stored = await prisma.user.findUnique({
			where: { id: user.id },
			select: { passwordHash: true }
		});
		if (!stored || (await verifyPassword(newPassword, stored.passwordHash))) {
			return fail(400, { passwordError: m.password_error_temporary() });
		}

		const newPasswordHash = await hashPassword(newPassword);

		// The same end state as `changePassword` (R3 on #841): every other session revoked and this
		// one's token replaced in the same commit, so no token that predates the new password outlives
		// it (#249). No current password is asked here; whether one should be is #880's question.
		await commitWithRotatedToken(user, cookies, async (tx) => {
			await tx.user.update({
				where: { id: user.id },
				data: {
					passwordHash: newPasswordHash,
					forcePasswordChange: false
				}
			});

			await revokeSessionsOtherThan(tx, user);
			await recordSecurityEvent(tx, user.id, 'password_changed');
		});

		throw redirect(303, '/');
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

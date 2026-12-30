import { fail, type Actions, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	commitWithRotatedToken,
	hashPassword,
	isNonAsciiEmail,
	readAccessConfirmedUntil,
	requireAdmin,
	validateNewEmail,
	type AuthUser
} from '$lib/server/auth';
import {
	createInvitation,
	listPendingInvitations,
	revokeInvitation
} from '$lib/server/auth/invitations';
import { claimMailTest } from '$lib/server/auth/rateLimit';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { AccessMethod } from '$lib/domain/reauthFields';
import { isOffered, SECURITY_SETTINGS } from '$lib/domain/instanceSettings';
import { isUniqueConstraintViolation } from '$lib/server/database/upsert';
import { isFixedInEnv, panelIsOff } from '$lib/server/env/instanceSettings';
import {
	readPanelSettings,
	readSettingLosses,
	refreshStoredSettings,
	storeSetting
} from '$lib/server/instance/settings';
import { prisma } from '$lib/server/db';
import { env } from '$env/dynamic/private';
import { configuredOrigin } from '$lib/server/origin';
import { haltInference, liftInferenceHalt, readInferenceHalt } from '$lib/server/ai/inferenceHalt';
import { isLocalLlmEnabled } from '$lib/server/insights/modelHostConfig';
import { log } from '$lib/server/logging';
import { ATTRIBUTE, EVENT } from '$lib/server/logging/names';
import { logUserPseudonym } from '$lib/server/logging/pseudonym';
import type { PageServerLoad } from './$types';
import {
	generateTemporaryPassword,
	setTemporaryPassword
} from '$lib/server/auth/temporaryPassword';
import { logAccessTokensRevoked, logWorkRateLimited } from '$lib/server/logging/authn';
import { logAdminAction } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { sendMail, type MailResult } from '$lib/server/mail/send';
import { readMailServer } from '$lib/server/mail/server';
import { flushReceiptRemovals, queueReceiptFiles } from '$lib/server/receipts/removals';
import { removeUpdateCopyWithAccount } from '$lib/server/database/updateCopyRetention';

const PAGE_SIZE = 20;

export const load: PageServerLoad = async ({ locals, url }) => {
	const admin = requireAdmin(locals.user);
	const page = parsePositiveInteger(url.searchParams.get('page')) ?? 1;

	const totalUsers = await prisma.user.count();
	const totalPages = Math.max(1, Math.ceil(totalUsers / PAGE_SIZE));
	const safePage = Math.min(page, totalPages);

	const [users, invitations, adminAccount, inferenceHalt] = await Promise.all([
		prisma.user.findMany({
			select: {
				id: true,
				email: true,
				role: true,
				createdAt: true,
				_count: {
					select: {
						transactions: true,
						categories: true,
						monthlyBudgets: true
					}
				}
			},
			orderBy: { createdAt: 'asc' },
			skip: (safePage - 1) * PAGE_SIZE,
			take: PAGE_SIZE
		}),
		listPendingInvitations(),
		// Whether the admin's OWN re-authentication asks for a code (#229): the dialogs render the
		// field only then, and the server asks for it regardless of what the page rendered.
		prisma.user.findUnique({ where: { id: admin.id }, select: { totpEnabled: true } }),
		readInferenceHalt()
	]);

	const now = new Date();
	const panel =
		url.searchParams.get('view') === 'settings'
			? {
					rows: readPanelSettings(),
					losses: await readSettingLosses(admin, now),
					panelOff: panelIsOff(),
					mail: describeMail(admin),
					access: {
						confirmed: (await readAccessConfirmedUntil(admin, now)) !== null,
						methods: (adminAccount?.totpEnabled
							? ['password', 'code']
							: ['password']) as AccessMethod[]
					}
				}
			: null;

	return {
		panel,
		currentUserId: admin.id,
		reauthAsksCode: adminAccount?.totpEnabled === true,
		users: users.map((user) => ({
			id: user.id,
			email: user.email,
			role: user.role,
			createdAt: user.createdAt,
			transactionCount: user._count.transactions,
			categoryCount: user._count.categories,
			budgetCount: user._count.monthlyBudgets
		})),
		pagination: {
			page: safePage,
			totalPages,
			totalUsers,
			hasPrevious: safePage > 1,
			hasNext: safePage < totalPages
		},
		invitations,
		inferenceHalt,
		// Whether the connection is turned on in the configuration (`LLM_ENABLED=true` and the
		// `ollama` provider): the badge reads « Enabled » or « Off » from it, and the halt applies
		// either way. Not whether a call would succeed: an address the allowlist refuses still reads
		// « Enabled », which is why the badge does not say « Running ».
		aiConfigured: isLocalLlmEnabled()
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
	},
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

		const invitation = await createInvitation(admin.id, email);
		logAdminAction(admin.id, 'create_invitation');
		const inviteUrl = new URL(`/register?invite=${invitation.token}`, origin).toString();

		return {
			inviteUrl,
			inviteEmail: invitation.email,
			inviteExpiresAt: invitation.expiresAt.toISOString()
		};
	},
	// #986: halts every member's AI inference at once (AISVS 1.0 C9.6.1). An admin session alone,
	// no password: it only takes a capability away, and an admin in an incident must not be slowed.
	// Logged once per halt (C12.4.3); a second press keeps the first record and writes nothing.
	haltInference: async ({ locals }) => {
		const admin = requireAdmin(locals.user);
		if (await haltInference(admin.id)) {
			log({
				event: EVENT.aiInferenceHalted,
				attributes: { [ATTRIBUTE.userPseudonym]: logUserPseudonym(admin.id) }
			});
		}
		return { haltSuccess: m.admin_ai_halted_notice() };
	},
	// #986: turns AI back on for every member, so the admin proves their own secrets first, like the
	// two actions above. The delete commits with the rotated session or not at all, and the line is
	// written only after that commit returns (design pass F3).
	liftInferenceHalt: async ({ cookies, getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();

		const reauth = await reauthenticate('liftInferenceHalt', { user: admin, ip, form: formData });
		if (!reauth.ok) return fail(400, { haltError: reauthRefusalMessage(reauth) });

		const lifted = await commitWithRotatedToken(admin, cookies, (tx) => liftInferenceHalt(tx));
		if (lifted) {
			log({
				event: EVENT.aiInferenceResumed,
				attributes: { [ATTRIBUTE.userPseudonym]: logUserPseudonym(admin.id) }
			});
		}
		return { haltSuccess: m.admin_ai_resumed_notice() };
	},
	saveSecuritySetting: (event) =>
		saveSetting('saveSecuritySetting', requireAdmin(event.locals.user), event),
	saveInstanceSetting: (event) =>
		saveSetting('saveInstanceSetting', requireAdmin(event.locals.user), event),
	revokeInvitation: async ({ locals, request }) => {
		const admin = requireAdmin(locals.user);
		const formData = await request.formData();
		const invitationId = getFormValue(formData, 'invitationId');
		if (!invitationId)
			return fail(400, { revokeInviteError: m.admin_error_invitation_not_found() });

		const revoked = await revokeInvitation(invitationId);
		// authz-exempt: admin power is unscoped by design, so a missing invitation is not an authorization failure (L4a)
		if (!revoked) return fail(404, { revokeInviteError: m.admin_error_invitation_not_found() });
		logAdminAction(admin.id, 'revoke_invitation');

		return { revokeInviteSuccess: m.admin_invitation_revoked() };
	},
	// #1735: one fixed message, to the address of the administrator who asks and to no other, so a
	// session held by somebody else cannot write to anyone with it. No password: nothing is changed.
	sendTestMail: async ({ getClientAddress, locals, request }) => {
		const admin = requireAdmin(locals.user);
		const server = readMailServer();
		if (!server) return fail(409, { mailError: m.admin_mail_off() });

		const trip = await claimMailTest(admin.id, resolveClientAddress({ getClientAddress, request }));
		if (trip) {
			logWorkRateLimited('MAIL_TEST', trip, admin.id);
			return fail(429, { mailError: m.alert_push_error_rate() });
		}
		const result = await sendMail(
			server,
			{ to: admin.email, subject: m.admin_mail_subject(), text: m.admin_mail_text() },
			'test'
		);
		if (result.outcome === 'sent') return { mailSent: true };
		return fail(502, { mailError: mailError(result, admin.email) });
	}
};

/** What /admin says of the mail server (#1735): never the password, nor the user it goes with. */
function describeMail(admin: AuthUser) {
	const server = readMailServer();
	if (!server) return null;
	const { host, port, encryption, from } = server;
	return {
		server: `${host.includes(':') ? `[${host}]` : host}:${port}`,
		encrypted: encryption !== 'off',
		from,
		to: admin.email
	};
}

function mailError({ outcome, reply }: MailResult, to: string): string {
	const text = {
		unreachable: m.admin_mail_error_unreachable,
		no_answer: m.admin_mail_error_no_answer,
		encryption: m.admin_mail_error_encryption,
		certificate: m.admin_mail_error_certificate,
		login: m.admin_mail_error_login,
		sender: m.admin_mail_error_sender,
		recipient: () => m.admin_mail_error_recipient({ to }),
		refused: m.admin_mail_error_refused
	}[outcome as Exclude<MailResult['outcome'], 'sent'>]();
	return reply === undefined ? text : `${text} ${m.admin_mail_reply({ reply })}`;
}

/**
 * #1737: one instance setting, named and valued from the closed list. Two actions because they ask
 * for different proofs, so each refuses the other's names: a setting that decides who gets in must
 * not pass on a recent confirmation.
 */
async function saveSetting(
	action: 'saveSecuritySetting' | 'saveInstanceSetting',
	admin: AuthUser,
	{ cookies, getClientAddress, request }: RequestEvent
) {
	const ip = resolveClientAddress({ getClientAddress, request });
	const form = await request.formData();
	const name = getFormValue(form, 'name');
	const value = getFormValue(form, 'value');
	if (
		!isOffered(name, value) ||
		SECURITY_SETTINGS.includes(name) !== (action === 'saveSecuritySetting')
	) {
		return fail(400, { settingError: m.admin_settings_error_value() });
	}
	if (isFixedInEnv(name)) return fail(409, { settingError: m.admin_settings_error_fixed() });

	// #1740: whoever requires it uses it, so the first account it holds back is never their own.
	if (name === 'BP_REQUIRE_TWO_FACTOR' && value !== 'off' && !admin.totpEnabled) {
		return fail(409, { settingError: m.admin_settings_two_factor_own_first() });
	}

	const proof = { user: admin, ip, form };
	let accessConfirmedUntil: Date | undefined;
	if (action === 'saveInstanceSetting') {
		const reauth = await reauthenticate(action, proof);
		if (!reauth.ok) return fail(400, { settingError: reauthRefusalMessage(reauth) });
		accessConfirmedUntil = reauth.accessConfirmedUntil;
	} else {
		const reauth = await reauthenticate(action, proof);
		if (!reauth.ok) return fail(400, { settingError: reauthRefusalMessage(reauth) });
	}

	let previous: string;
	try {
		previous = await commitWithRotatedToken(
			admin,
			cookies,
			(tx) => storeSetting(tx, name, value),
			// Only the one-factor proof opens a window, or keeps the one still open.
			{ accessConfirmedUntil }
		);
	} catch (caught) {
		// Another administrator stored the same setting at the same moment; nothing was written.
		if (!isUniqueConstraintViolation(caught)) throw caught;
		return fail(409, { settingError: m.admin_settings_error_conflict() });
	}
	if (previous !== value) {
		// Before it is applied, so a failure there still leaves the record of a stored change.
		log({
			event: EVENT.configSettingChanged,
			attributes: {
				[ATTRIBUTE.userPseudonym]: logUserPseudonym(admin.id),
				[ATTRIBUTE.configName]: name,
				[ATTRIBUTE.configSettingPrevious]: previous,
				[ATTRIBUTE.configSettingValue]: value
			}
		});
	}
	// Stored already, so a failure here is not a refused change: the minute's reload applies it.
	await refreshStoredSettings().catch(() => {});
	return { settingSaved: name };
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function parsePositiveInteger(value: string | null): number | null {
	if (!value || !/^\d+$/.test(value)) return null;
	const parsed = Number(value);
	return parsed > 0 ? parsed : null;
}

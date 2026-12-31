import type { AccessMethod } from '$lib/domain/reauthFields';
import { parseSettingsView } from '$lib/domain/settingsView';
import { megabytesDown } from '$lib/domain/megabytes';
import { existsSync } from 'node:fs';
import { APP_VERSION } from '$lib/server/appVersion';
import { fail, isHttpError, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { isUploadedFile } from '$lib/server/uploadedFile';
import {
	clearSessionCookie,
	clearSiteData,
	commitEndingSession,
	commitWithRotatedToken,
	hashPassword,
	listLiveSessions,
	readAccessConfirmedUntil,
	requireUser,
	revokeSessionsOtherThan
} from '$lib/server/auth';
import {
	newPasswordMinLength,
	passwordRefusalMessage,
	refuseNewPassword
} from '$lib/server/auth/passwordPolicy';
import { enrolTotp, offerTotp, replaceTotp } from '$lib/server/auth/totpEnrolment';
import { isTwoFactorRequired } from '$lib/server/auth/twoFactorPolicy';
import { clearTwoFactor } from '$lib/server/auth/twoFactorReset';
import { isApiOn } from '$lib/server/auth/accessTokenPolicy';
import { countLiveAccessTokens } from '$lib/server/auth/accessTokens';
import { claimPasswordChange } from '$lib/server/auth/rateLimit';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { readFactorState } from '$lib/server/auth/totpAcceptance';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { prisma } from '$lib/server/db';
import { BackupImportError, restoreBackup } from '$lib/server/backup/import';
import {
	parseBackupExport,
	MAX_RESTORED,
	restoreRefusal,
	type RestoreDateKind,
	type RestoreRefusal
} from '$lib/server/backup/schema';
import type { RestoreFileRefusal } from '$lib/server/logging/events';
import { STORABLE_YEAR_BOUNDS } from '$lib/i18n/refusalLabel';
import {
	backupMaxBytes,
	countJsonNodes,
	resolveBackupMaxJsonNodes
} from '$lib/server/backup/parseBounds';
import { countTags } from '$lib/server/tags/service';
import { countStatementAccounts } from '$lib/server/accounts/list';
import { countColumnMappings } from '$lib/server/import/mapping/store';
import { countRememberedAccounts } from '$lib/server/import/accountMemory';
import { COUNTED_ROWS } from '$lib/domain/paging';
import { transactionAccounts } from '$lib/server/transactions/accountOptions';
import type { PageServerLoad } from './$types';
import { readPrimaryLook, readTheme, writePrimaryLook, writeTheme } from '$lib/server/appearance';
import { setBaseCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { profileRefusal, readProfile, saveProfile, typedProfile } from '$lib/server/auth/profile';
import { personName } from '$lib/domain/personName';
import {
	logAccessTokensRevoked,
	logPasswordChanged,
	logRateLimited,
	logSecondFactorChanged,
	logSessionsRevoked
} from '$lib/server/logging/authn';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { hasOtherAlertAddress } from '$lib/server/auth/alertAddresses';
import { endOtherAlerts } from '$lib/server/auth/otherAlerts';
import { readSecurityActivity, recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { logRestoreRefused, logSensitiveDelete } from '$lib/server/logging/data';
import { makesPhotosLighter, PHOTO_WEIGHT_COOKIE } from '$lib/domain/receipts/photoFormats';
import { MAX_RECEIPT_BYTES } from '$lib/domain/receipts/limits';
import { missingReceipts, returnReceiptFile } from '$lib/server/receipts/service';
import { throughUploadGate } from '$lib/server/receipts/uploadGate';
import { flushReceiptRemovals, queueReceiptFiles } from '$lib/server/receipts/removals';
import { removeUpdateCopyWithAccount } from '$lib/server/database/updateCopyRetention';

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const user = requireUser(locals.user);

	const now = new Date();
	const [
		account,
		sessions,
		latestSession,
		factorState,
		securityActivity,
		accessConfirmedUntil,
		accessTokens,
		profile,
		otherAlertAddress
	] = await Promise.all([
		prisma.user.findUniqueOrThrow({
			where: { id: user.id },
			select: {
				email: true,
				role: true
			}
		}),
		listLiveSessions(user),
		// « Last session », over ended ones too.
		prisma.session.findFirst({
			where: { userId: user.id },
			select: { createdAt: true },
			orderBy: { createdAt: 'desc' }
		}),
		// The verdict alone: the ciphertext is read and decrypted in `totpAcceptance.ts` (#904).
		readFactorState(user.id),
		// #1192: the caller's own rows, newest first, within retention.
		readSecurityActivity(user.id, now),
		readAccessConfirmedUntil(user, now),
		countLiveAccessTokens(user.id),
		readProfile(user.id),
		hasOtherAlertAddress(prisma, user.id)
	]);
	const view = parseSettingsView(url.searchParams.get('view'));

	return {
		view,
		lists: view === 'data' ? await countLists(user.id) : null,
		// What the export dialog offers, on the only tab that opens it.
		exportAccounts: view === 'data' ? await transactionAccounts(user.id) : [],
		todayIso: now.toISOString().slice(0, 10),
		// Where `/settings/export` sends a browser past the export limit.
		backupRefused: view === 'data' && url.searchParams.get('backup') === 'limit',
		missingReceipts:
			view === 'data' ? await missingReceipts(user.id) : { sizes: [], transactionIds: [] },
		account: {
			email: account.email,
			role: account.role,
			name: personName(profile),
			firstName: profile.firstName ?? '',
			lastName: profile.lastName ?? '',
			birthDate: profile.birthDate?.toISOString().slice(0, 10) ?? ''
		},
		apiOn: isApiOn(),
		passwordMinLength: newPasswordMinLength(),
		// Recomputed per view, never stored (#904): `storedFactorState` says why. Shown, not judged, so
		// an unreadable secret writes no log line here.
		mfa: {
			status: factorState,
			required: isTwoFactorRequired(user.role)
		},
		// What ending a session asks for. An unreadable factor can pass no code, so none is offered.
		access: {
			confirmed: accessConfirmedUntil !== null,
			methods: (factorState === 'enabled' ? ['password', 'code'] : ['password']) as AccessMethod[]
		},
		security: {
			authMode: 'locale',
			runtime: detectRuntime(),
			version: APP_VERSION,
			latestSessionCreatedAt: latestSession?.createdAt ?? null
		},
		sessions,
		accessTokens,
		otherAlertAddress,
		securityActivity: securityActivity.rows,
		securityActivityRetentionDays: securityActivity.retentionDays,
		primaryLook: readPrimaryLook(cookies),
		theme: readTheme(cookies),
		lighterPhotos: makesPhotosLighter(cookies.get(PHOTO_WEIGHT_COOKIE)),
		// #1451: every total is in it. The code only; the picker offers `CURRENCY_CODES`.
		baseCurrency: (await totalsCurrency(user.id)).currency,
		backupMaxBytes: backupMaxBytes()
	};
};

/** How many rows each list with a page of its own holds, counted no further than that page would. */
async function countLists(userId: string) {
	const most = COUNTED_ROWS + 1;
	const [tags, accounts, columnMappings, rememberedAccounts] = await Promise.all([
		countTags(userId, most),
		countStatementAccounts(userId, most),
		countColumnMappings(userId, most),
		countRememberedAccounts(userId, most)
	]);
	return { tags, accounts, columnMappings, rememberedAccounts };
}

/** The log reason for each way the validator refuses a file. `unreadable` (#1608) is the
 *  validator raising, kept apart so a raise on a real export does not hide as a bad file. */
const RESTORE_REFUSAL_LOG = {
	'date-out-of-range': 'date_out_of_range',
	'too-many': 'too_many_records',
	unreadable: 'schema_unreadable',
	invalid: 'schema_invalid'
} as const satisfies Record<RestoreRefusal['reason'], RestoreFileRefusal>;

export const actions: Actions = {
	// #1237. A display preference, per browser: the closed list is the control (ASVS v5.0.0-2.2.1).
	setPrimaryLook: async ({ cookies, locals, request }) => {
		requireUser(locals.user);
		const formData = await request.formData();
		const primaryLook = writePrimaryLook(cookies, formData.get('look'));
		if (primaryLook === null) return fail(400, { primaryLookError: true });
		return { primaryLook };
	},
	// #1462. Same rule for the theme: per browser, from the closed list only.
	setTheme: async ({ cookies, locals, request }) => {
		requireUser(locals.user);
		const formData = await request.formData();
		const theme = writeTheme(cookies, formData.get('theme'));
		if (theme === null) return fail(400, { themeError: true });
		return { theme };
	},
	// #1451. Stored per member: every total and every new budget, goal and account follows it.
	// The table in `setBaseCurrency` is the control; the select is an affordance.
	setBaseCurrency: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const posted = (await request.formData()).get('currency');
		try {
			const base = await setBaseCurrency(user.id, typeof posted === 'string' ? posted : '');
			return { baseCurrency: base.currency };
		} catch (caught) {
			if (isHttpError(caught))
				return fail(caught.status, { baseCurrencyError: caught.body.message });
			throw caught;
		}
	},
	// #1905. The member's own row only; the parsers in `saveProfile` are the control.
	saveProfile: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const outcome = await saveProfile(user.id, typedProfile(await request.formData()), new Date());
		if (outcome === 'saved') return { profileSaved: true };
		return fail(400, profileRefusal(outcome));
	},
	changePassword: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();
		const newPassword = getFormValue(formData, 'newPassword');
		const confirmPassword = getFormValue(formData, 'confirmPassword');

		// The NEW password's shape is the person's own input (#854 class 1), so it is refused before
		// any secret is read and without consuming a re-authentication attempt.
		if (newPassword !== confirmPassword) {
			return fail(400, { passwordError: m.settings_password_mismatch() });
		}
		const trip = await claimPasswordChange(user.sessionId, ip);
		if (trip) {
			logRateLimited('PASSWORD_CHANGE', trip, ip, user.id);
			return fail(429, { passwordError: m.settings_error_reauth_too_many() });
		}
		const refusal = refuseNewPassword(newPassword, user);
		if (refusal) return fail(400, { passwordError: passwordRefusalMessage(refusal) });

		// R3 on #841: password, plus TOTP when enabled (7.5.1). It checked the password only before.
		const reauth = await reauthenticate('changePassword', { user, ip, form: formData });
		if (!reauth.ok) return fail(400, { passwordError: reauthRefusalMessage(reauth) });

		const newPasswordHash = await hashPassword(newPassword);

		// R3 on #841: every session but this one is revoked, and this one's token is replaced in the
		// same commit (#249), so no token that existed before the new password outlives it.
		const { count, tokens, alertAddressErased } = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				await tx.user.update({
					where: { id: user.id },
					data: {
						passwordHash: newPasswordHash
					}
				});

				const ended = await revokeSessionsOtherThan(tx, user);
				const alertAddressErased = await endOtherAlerts(tx, user.id, origin);
				await recordSecurityEvent(tx, user.id, 'password_changed', origin);
				return { ...ended, alertAddressErased };
			}
		);
		logPasswordChanged(user.id, 'settings');
		logSessionsRevoked(user.id, count);
		logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

		return {
			passwordSuccess: m.settings_success_password_updated(),
			alertAddressErased
		};
	},
	// #253, R3 on #841: one factor (7.5.2). Without it, a stolen cookie could evict the owner from
	// every other device, and the control the owner would reach for is the one that removed them.
	revokeOtherSessions: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();

		const reauth = await reauthenticate('revokeOtherSessions', {
			user,
			ip,
			form: formData
		});
		if (!reauth.ok) return fail(400, { sessionsError: reauthRefusalMessage(reauth) });

		const { count, tokens } = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				const ended = await revokeSessionsOtherThan(tx, user);
				// #1192: a row only when something was in fact ended, so the activity never claims it. A
				// token alone has a row of its own kind (#1523).
				if (ended.count > 0) await recordSecurityEvent(tx, user.id, 'other_sessions_ended', origin);
				else if (ended.tokens > 0)
					await recordSecurityEvent(tx, user.id, 'access_token_revoked', origin);
				return ended;
			},
			{ accessConfirmedUntil: reauth.accessConfirmedUntil }
		);
		logSessionsRevoked(user.id, count);
		logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

		return {
			sessionsSuccess: m.settings_success_sessions_revoked()
		};
	},
	revokeSession: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();
		const sessionId = getFormValue(formData, 'sessionId');

		if (!sessionId) {
			return fail(400, { sessionsError: m.settings_error_session_revoke_failed() });
		}

		// Before the lookup, so a caller who has not re-authenticated learns nothing about which
		// session ids exist (#253, R3 on #841: one factor, 7.5.2).
		const reauth = await reauthenticate('revokeSession', { user, ip, form: formData });
		if (!reauth.ok) return fail(400, { sessionsError: reauthRefusalMessage(reauth) });

		// `userId` IN the where clause (R6 on #841, the revokeSession half of #830): another account's
		// session id resolves to nothing, exactly like one that does not exist. Asserted against a real
		// engine in `reauth.db-smoke.ts`.
		const target = await prisma.session.findFirst({
			where: { id: sessionId, userId: user.id },
			select: { id: true }
		});
		if (!target) {
			logReferenceRefused(user.id, 'session');
			return fail(404, { sessionsError: m.settings_error_session_revoke_failed() });
		}
		if (target.id === user.sessionId) {
			return fail(400, { sessionsError: m.settings_error_session_revoke_current() });
		}

		const count = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				const { count } = await tx.session.updateMany({
					where: { id: sessionId, userId: user.id, revokedAt: null },
					data: { revokedAt: new Date() }
				});
				// #1192: an already-ended session ends nothing, so it writes no row.
				if (count > 0) await recordSecurityEvent(tx, user.id, 'session_ended', origin);
				return count;
			},
			{ accessConfirmedUntil: reauth.accessConfirmedUntil }
		);

		logSessionsRevoked(user.id, count);

		return {
			sessionsSuccess: m.settings_success_session_revoked()
		};
	},
	deleteAccount: async ({ cookies, getClientAddress, locals, request, setHeaders }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const confirmation = getFormValue(formData, 'confirmation');

		// The phrase confirms INTENT and is checked first, before the limiter and before any secret:
		// it is a fixed word, not a secret, so a mistyped phrase must never consume a re-auth attempt
		// (otherwise fumbling the confirmation would lock the owner out of their own delete). Compared
		// against the localised phrase (#203) so an English user types DELETE, not SUPPRIMER.
		if (confirmation !== m.settings_delete_confirmation_phrase()) {
			return fail(400, { deleteError: m.settings_error_confirmation_required() });
		}

		// The phrase confirms intent; the credential authenticates (R3 on #841: password, plus TOTP
		// when enabled, 7.5.1).
		const reauth = await reauthenticate('deleteAccount', { user, ip, form: formData });
		if (!reauth.ok) return fail(400, { deleteError: reauthRefusalMessage(reauth) });

		// The session is claimed first and deleted with the rest (#249): one that ended before the
		// claim deletes nothing.
		// The count is the committed attempt's own answer, returned from the callback: a commit retries
		// whole, so a variable assigned inside an attempt could hold one that rolled back (L4b-2).
		const deleted = await commitEndingSession(user, cookies, async (tx) => {
			await queueReceiptFiles(tx, user.id);
			await tx.session.deleteMany({
				where: { userId: user.id }
			});
			// Transactions BEFORE the user, and this ordering is load-bearing rather than tidy.
			//
			// Deleting the user cascades to both Category and Transaction, and the database picks
			// the order. TransactionSplit cascades from Transaction but is RESTRICT on Category —
			// deliberately, so deleting a category can never destroy money. If the engine happens
			// to cascade into Category first, that RESTRICT fires and the whole delete fails.
			//
			// Provider-divergent, which is what makes it dangerous: SQLite and MySQL happen to
			// reach Transaction first and succeed, PostgreSQL does not. Measured, not reasoned —
			// found when a db-smoke suite's cleanup failed on one engine of three with
			// `Foreign key constraint violated on the constraint: TransactionSplit_categoryId_fkey`.
			// Without this line a PostgreSQL user who has ever split a transaction cannot delete
			// their own account at all.
			const { count } = await tx.transaction.deleteMany({ where: { userId: user.id } });
			await tx.user.delete({
				where: { id: user.id }
			});
			return count;
		});
		await flushReceiptRemovals();
		removeUpdateCopyWithAccount();
		logSensitiveDelete(user.id, deleted, 'delete_account');
		clearSessionCookie(cookies);
		clearSiteData(setHeaders);
		throw redirect(303, '/login');
	},
	restoreData: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const formData = await request.formData();
		const backupFile = formData.get('backupFile');

		if (!isUploadedFile(backupFile) || backupFile.size === 0) {
			return fail(400, { restoreError: m.settings_error_restore_no_file() });
		}

		const maxBytes = backupMaxBytes();
		if (backupFile.size > maxBytes) {
			// Before re-authentication on purpose: the size is all that was read (L4b-2).
			logRestoreRefused(user.id, 'too_large');
			return fail(400, {
				restoreError: m.settings_error_restore_too_large({
					max: megabytesDown(maxBytes)
				})
			});
		}

		// #228: a restore replaces every record the account owns, as destructive as deleteAccount, so
		// it asks what deleteAccount asks. Placed BEFORE the file is read, counted and parsed: a caller
		// who has not re-authenticated spends none of that work and learns nothing about the file.
		const reauth = await reauthenticate('restoreData', { user, ip, form: formData });
		if (!reauth.ok) return fail(400, { restoreError: reauthRefusalMessage(reauth) });

		let rawText: string;
		try {
			rawText = await backupFile.text();
		} catch {
			return fail(400, { restoreError: m.settings_error_restore_read_failed() });
		}

		// BEFORE `JSON.parse`, and the placement is the whole fix (#276). The byte cap above and the
		// schema below both bound something real and neither bounds this: 20 MB of `[{},{},...]`
		// passes the cap, costs 801 MB inside the parse, and is refused microseconds later for
		// having no `formatVersion`. Every byte is spent before the first check runs, so the bound
		// has to sit ahead of the parse. A linear scan, 28.5 ms on a 20 MB payload.
		const maxJsonNodes = resolveBackupMaxJsonNodes();
		const jsonNodes = countJsonNodes(rawText);
		if (jsonNodes > maxJsonNodes) {
			logRestoreRefused(user.id, 'too_complex');
			return fail(400, {
				restoreError: m.settings_error_restore_too_complex({ max: maxJsonNodes })
			});
		}

		let rawJson: unknown;
		try {
			rawJson = JSON.parse(rawText);
		} catch {
			logRestoreRefused(user.id, 'invalid_json');
			return fail(400, { restoreError: m.settings_error_restore_invalid_json() });
		}

		if (
			typeof rawJson !== 'object' ||
			rawJson === null ||
			!('formatVersion' in rawJson) ||
			(rawJson as { formatVersion?: unknown }).formatVersion !== 1
		) {
			logRestoreRefused(user.id, 'unsupported_format');
			return fail(400, { restoreError: m.settings_error_restore_unsupported_format() });
		}

		const parsed = parseBackupExport(rawJson);
		if (!parsed.success) {
			// #758: a date no engine stores faithfully is not corruption. An install on SQLite
			// accepted such a row before the import parser refused it, and exported it faithfully;
			// the sentence names the kinds of record to look in.
			const refusal = restoreRefusal(parsed.error);
			logRestoreRefused(user.id, RESTORE_REFUSAL_LOG[refusal.reason]);
			return fail(400, {
				restoreError: restoreRefusalSentence(refusal)
			});
		}

		let counts: Awaited<ReturnType<typeof restoreBackup>>;
		try {
			// The restore and the new session token commit together (#249). A refusal above, about the
			// file, changes nothing, the token included.
			counts = await restoreBackup(user.id, parsed.data, (change, options) =>
				commitWithRotatedToken(user, cookies, change, options)
			);
		} catch (caught) {
			if (caught instanceof BackupImportError) {
				logRestoreRefused(user.id, caught.reason);
				return fail(400, { restoreError: caught.message });
			}
			if (isPrismaUniqueError(caught)) {
				logRestoreRefused(user.id, 'duplicate');
				return fail(400, { restoreError: m.settings_error_restore_duplicate() });
			}
			throw caught;
		}
		await flushReceiptRemovals();
		logSensitiveDelete(user.id, counts.deleted, 'restore', counts.restored);

		return {
			restoreSuccess: m.settings_success_restored()
		};
	},
	/** One receipt of a restored archive. It fills a row that waits for these bytes, or nothing. */
	returnReceipt: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const answer = await throughUploadGate(user.id, request, async () => {
			const file = (await request.formData()).get('receipt');
			if (!isUploadedFile(file) || file.size > MAX_RECEIPT_BYTES) {
				return fail(400, { returnReason: 'too-large' });
			}
			const result = await returnReceiptFile(user.id, new Uint8Array(await file.arrayBuffer()));
			return result.ok ? { returned: true } : fail(400, { returnReason: result.reason });
		});
		return answer ?? fail(429, { returnReason: 'busy' });
	},
	startTotpSetup: async ({ locals }) => {
		const user = requireUser(locals.user);
		return { totpSetupPending: await offerTotp(user.email) };
	},
	confirmTotpSetup: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const result = await enrolTotp(user, await request.formData(), {
			cookies,
			ip: resolveClientAddress({ getClientAddress, request }),
			origin: requestOrigin({ getClientAddress, request })
		});
		if (!result.ok) {
			return fail(400, { totpSetupError: result.message, totpSetupPending: result.retry });
		}
		const { recoveryCodes, alertAddressErased } = result;
		return { totpEnableSuccess: true, recoveryCodes, alertAddressErased };
	},
	replaceTotp: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const result = await replaceTotp(user, await request.formData(), {
			cookies,
			ip: resolveClientAddress({ getClientAddress, request }),
			origin: requestOrigin({ getClientAddress, request })
		});
		if (!result.ok) {
			return fail(400, { totpSetupError: result.message, totpSetupPending: result.retry });
		}
		const { recoveryCodes, alertAddressErased } = result;
		return { totpEnableSuccess: true, recoveryCodes, alertAddressErased };
	},
	disableTotp: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		// #1740, before any secret is judged: the page offers `replaceTotp` instead, so this is a page
		// read before the instance required it.
		if (isTwoFactorRequired(user.role)) {
			return fail(409, { totpDisableError: m.settings_mfa_error_required() });
		}
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();

		// R3 on #841: password plus TOTP, and the account must have a second factor to disable. The
		// limiter matters most here: without it the six-digit code protecting the account could itself
		// be guessed off by anyone holding a session.
		const reauth = await reauthenticate('disableTotp', { user, ip, origin, form: formData });
		if (!reauth.ok) return fail(400, { totpDisableError: reauthRefusalMessage(reauth) });

		const { count, tokens, alertAddressErased } = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				await clearTwoFactor(tx, user.id);
				// #949: turning it off is a change to how the account signs in too, so it ends every other
				// session and every sign-in waiting at its code step, one rule for every factor change.
				const ended = await revokeSessionsOtherThan(tx, user);
				const alertAddressErased = await endOtherAlerts(tx, user.id, origin);
				await recordSecurityEvent(tx, user.id, 'two_factor_disabled', origin);
				return { ...ended, alertAddressErased };
			}
		);
		logSecondFactorChanged(user.id, 'disabled');
		logSessionsRevoked(user.id, count);
		logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

		return { totpDisableSuccess: m.settings_mfa_success_disabled(), alertAddressErased };
	}
};

function detectRuntime(): 'docker' | 'local' {
	return existsSync('/.dockerenv') ? 'docker' : 'local';
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function isPrismaUniqueError(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		'code' in err &&
		(err as { code: string }).code === 'P2002'
	);
}

/**
 * A kind of record a restore refusal names (#758). Dedicated keys rather than the navigation's
 * labels, which were capitalised as headings and, in English, did not name the record (« Upcoming »):
 * these sit mid-sentence inside a parenthesis, lower case in both locales. A switch with no default
 * arm, so a kind added to `RESTORE_DATE_KINDS` fails to compile until it is named here.
 */
function restoreDateKindLabel(kind: RestoreDateKind): string {
	switch (kind) {
		case 'exportedAt':
			return m.settings_restore_kind_export_date();
		case 'profile':
			return m.settings_restore_kind_birth_date();
		case 'accounts':
			return m.settings_restore_kind_accounts();
		case 'bankConnections':
			return m.settings_restore_kind_bank_connections();
		case 'importBatches':
			return m.settings_restore_kind_imports();
		case 'transactions':
			return m.settings_restore_kind_transactions();
		case 'receipts':
			return m.settings_restore_kind_receipts();
		case 'categoryRules':
			return m.settings_restore_kind_category_rules();
		// Two kinds, one word for the reader: a net worth line and its snapshots are both patrimoine.
		case 'netWorthAccounts':
		case 'netWorthSnapshots':
			return m.settings_restore_kind_net_worth();
		case 'savingsGoals':
			return m.settings_restore_kind_savings_goals();
		case 'recurringStreamActions':
		case 'scheduledTransactions':
			return m.settings_restore_kind_upcoming_bills();
		case 'memberRates':
			return m.settings_restore_kind_exchange_rates();
	}
}

/** The same switch for the kinds a restore counts, so the sentence can say « more than 5,000 tags ». */
function restoreCountKindLabel(kind: keyof typeof MAX_RESTORED): string {
	switch (kind) {
		case 'categories':
			return m.settings_restore_kind_categories();
		case 'tags':
			return m.settings_restore_kind_tags();
		case 'netWorthAccounts':
			return m.settings_restore_kind_net_worth_accounts();
		default:
			return restoreDateKindLabel(kind);
	}
}

function restoreRefusalSentence(refusal: RestoreRefusal): string {
	switch (refusal.reason) {
		case 'date-out-of-range':
			return m.settings_error_restore_date_out_of_range({
				...STORABLE_YEAR_BOUNDS,
				kinds: restoreDateKindsSentence(refusal.kinds)
			});
		case 'too-many':
			return m.settings_error_restore_too_many({
				max: MAX_RESTORED[refusal.kind].toLocaleString(getLocale()),
				kind: restoreCountKindLabel(refusal.kind)
			});
		case 'unreadable':
		case 'invalid':
			return m.settings_error_restore_corrupted();
	}
}

/** The kinds at fault as the sentence lists them: labelled, then each label once, in file order. */
function restoreDateKindsSentence(kinds: readonly RestoreDateKind[]): string {
	return [...new Set(kinds.map(restoreDateKindLabel))].join(', ');
}

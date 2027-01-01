import { fail, type Actions, type RequestEvent } from '@sveltejs/kit';
import { isOffered, SECURITY_SETTINGS } from '$lib/domain/instanceSettings';
import type { AccessMethod } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { haltInference, liftInferenceHalt, readInferenceHalt } from '$lib/server/ai/inferenceHalt';
import {
	commitWithRotatedToken,
	readAccessConfirmedUntil,
	requireAdmin,
	type AuthUser
} from '$lib/server/auth';
import { judgeAdministrator } from '$lib/server/auth/administrators';
import { claimMailTest } from '$lib/server/auth/rateLimit';
import { sendSecurityMailsOff } from '$lib/server/auth/securityNotice';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { isUniqueConstraintViolation } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { isFixedInEnv, panelIsOff } from '$lib/server/env/instanceSettings';
import { isLocalLlmEnabled } from '$lib/server/insights/modelHostConfig';
import {
	readPanelSettings,
	readSettingLosses,
	refreshStoredSettings,
	storeSetting
} from '$lib/server/instance/settings';
import { log } from '$lib/server/logging';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { ATTRIBUTE, EVENT } from '$lib/server/logging/names';
import { logUserPseudonym } from '$lib/server/logging/pseudonym';
import { sendMail, type MailResult } from '$lib/server/mail/send';
import { readMailServer } from '$lib/server/mail/server';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { eodhdKey } from '$lib/server/prices/sources';
import type { PageServerLoad } from './$types';

/**
 * Every category at once, and no read of which one is open: going from one to the next then asks the
 * server nothing, and a change that waits its turn outlives the move.
 */
export const load: PageServerLoad = async ({ locals }) => {
	const admin = requireAdmin(locals.user);
	const now = new Date();
	const [account, losses, confirmedUntil, inferenceHalt] = await Promise.all([
		// Whether the admin's OWN re-authentication asks for a code (#229): the dialogs render the
		// field only then, and the server asks for it regardless of what the page rendered.
		prisma.user.findUnique({ where: { id: admin.id }, select: { totpEnabled: true } }),
		readSettingLosses(admin, now),
		readAccessConfirmedUntil(admin, now),
		readInferenceHalt()
	]);
	const asksCode = account?.totpEnabled === true;
	const methods: AccessMethod[] = asksCode ? ['password', 'code'] : ['password'];

	return {
		settings: {
			rows: readPanelSettings(),
			losses,
			panelOff: panelIsOff(),
			mail: describeMail(admin),
			access: { confirmed: confirmedUntil !== null, methods },
			asksCode
		},
		inferenceHalt,
		// Whether the connection is turned on in the configuration (`LLM_ENABLED=true` and a
		// provider it knows): the badge reads « Enabled » or « Off » from it, and the halt applies
		// either way. Not whether a call would succeed: an address the allowlist refuses still reads
		// « Enabled », which is why the badge does not say « Running ».
		aiConfigured: isLocalLlmEnabled()
	};
};

export const actions: Actions = {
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

		const lifted = await commitWithRotatedToken(admin, cookies, async (tx) => {
			await judgeAdministrator(tx, admin);
			return liftInferenceHalt(tx);
		});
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
			{
				to: admin.email,
				locale: getLocale(),
				subject: m.admin_mail_subject(),
				picture: 'mail',
				lines: [m.admin_mail_line()],
				aside: m.admin_mail_aside()
			},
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

	if (name === 'BP_SECURITY_PRICES' && value === 'eodhd' && !eodhdKey()) {
		return fail(409, { settingError: m.admin_settings_prices_no_key() });
	}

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
			async (tx) => {
				await judgeAdministrator(tx, admin);
				return storeSetting(tx, name, value);
			},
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
		if (name === 'BP_SECURITY_MAIL' && value === 'off') sendSecurityMailsOff(getLocale());
	}
	// Stored already, so a failure here is not a refused change: the minute's reload applies it.
	await refreshStoredSettings().catch(() => {});
	return { settingSaved: name };
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

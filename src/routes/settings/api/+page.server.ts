import { error, fail } from '@sveltejs/kit';
import {
	ACCESS_TOKEN_NAME_MAX,
	parseAccessTokenDays,
	parseAccessTokenName,
	parseAccessTokenScopes
} from '$lib/domain/accessTokens';
import * as m from '$lib/paraglide/messages';
import { keepDeletions, listWaitingDeletions } from '$lib/server/api/deletions';
import { firstRouteOf } from '$lib/server/api/contract';
import { commitWithRotatedToken, requireUser } from '$lib/server/auth';
import { isApiOn, tokenLife } from '$lib/server/auth/accessTokenPolicy';
import {
	AccessTokenLimitReached,
	createAccessToken,
	listAccessTokens,
	revokeAccessToken
} from '$lib/server/auth/accessTokens';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { readFactorState } from '$lib/server/auth/totpAcceptance';
import { logAccessTokenCreated, logAccessTokensRevoked } from '$lib/server/logging/authn';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { Actions, PageServerLoad } from './$types';

/** With the API off, its page and its creation do not exist. Revoking stays: it only takes access away. */
function requireApiOn(): void {
	if (!isApiOn()) error(404); // authz-exempt: the whole API, whoever asks
}

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	requireApiOn();
	const [tokens, factor, deletions] = await Promise.all([
		listAccessTokens(user.id),
		readFactorState(user.id),
		listWaitingDeletions(user.id)
	]);
	return { tokens, deletions, asksCode: factor !== 'disabled', life: tokenLife() };
};

export const actions: Actions = {
	createAccessToken: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		requireApiOn();
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const form = await request.formData();

		// The member's own input first, so a refused name costs no re-authentication attempt.
		const name = parseAccessTokenName(String(form.get('name') ?? ''));
		if (!name) {
			return fail(400, {
				tokenError: m.api_error_name({ max: ACCESS_TOKEN_NAME_MAX }),
				field: 'name'
			});
		}
		const days = parseAccessTokenDays(String(form.get('days') ?? ''), tokenLife());
		if (!days) return fail(400, { tokenError: m.api_error_expiry() });
		const scopes = parseAccessTokenScopes(form.getAll('scope').map(String));
		if (!scopes) return fail(400, { tokenError: m.api_error_scope(), field: 'scope' });

		const reauth = await reauthenticate('createAccessToken', { user, ip, form });
		if (!reauth.ok) return fail(400, { tokenError: reauthRefusalMessage(reauth) });

		try {
			const { token } = await commitWithRotatedToken(user, cookies, async (tx) => {
				const created = await createAccessToken(tx, user.id, { name, days, scopes });
				await recordSecurityEvent(tx, user.id, 'access_token_created', origin);
				return created;
			});
			logAccessTokenCreated(ip, user.id);
			// The one time the token leaves the server.
			return { token, exampleRoute: firstRouteOf(scopes) };
		} catch (caught) {
			if (caught instanceof AccessTokenLimitReached) {
				return fail(400, {
					tokenError: m.api_error_limit({ max: caught.max }),
					field: null
				});
			}
			throw caught;
		}
	},
	// Asks for nothing, unlike ending a session: `accessTokens.ts` says why.
	revokeAccessToken: async ({ getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const origin = requestOrigin({ getClientAddress, request });
		const id = String((await request.formData()).get('id') ?? '');
		if (!(await revokeAccessToken(user.id, id, origin))) {
			logReferenceRefused(user.id, 'access_token');
			return fail(404, { tokenError: m.api_error_revoke() });
		}
		logAccessTokensRevoked(user.id, 'member', 1);
		return { revoked: true };
	},
	// Asks for nothing either: it only keeps what is there.
	keepDeletions: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		const [id, tokenId] = ['id', 'token'].map((name) => String(form.get(name) ?? ''));
		if ((await keepDeletions(user.id, id ? { id } : { tokenId })) === 0) {
			logReferenceRefused(user.id, 'api_deletion');
			return fail(404, { keepError: m.api_error_keep() });
		}
		return { kept: true };
	}
};

import { redirect, type RequestHandler } from '@sveltejs/kit';
import { forgetDevice } from '$lib/server/alerts/devices';
import { clearSessionCookie, clearSiteData, revokeSession } from '$lib/server/auth';
import { logSignedOut } from '$lib/server/logging/authn';

export const POST: RequestHandler = async ({ cookies, locals, setHeaders }) => {
	// By the session the hook resolved, so a logout that started before another tab's
	// re-authenticated change committed still ends the session once its token has been replaced
	// (#249). With no session resolved there is none to end, and its cookie stays: it may be the one
	// that change has just written. This browser's notifications stop either way (#1734).
	if (locals.user) {
		await revokeSession(locals.user.sessionId);
		logSignedOut(locals.user.id);
		clearSessionCookie(cookies);
	}
	await forgetDevice(cookies);
	clearSiteData(setHeaders);
	throw redirect(303, '/login');
};

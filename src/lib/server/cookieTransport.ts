import { configuredOrigin, isOwnMachineOverHttp } from '$lib/server/origin';

/**
 * How the cookies travel. `secure`: over HTTPS only. `lan`: in clear on a network the operator
 * trusts. `local`: over http without leaving this machine.
 */
export type CookieTransport = 'secure' | 'lan' | 'local';

// PUBLIC_INSTANCE is the ONE switch an operator has over the Secure cookie flag, and it is
// fail-secure: anything other than an explicit "false" (unset, empty, "true", a typo)
// yields Secure cookies. Only a deliberate PUBLIC_INSTANCE=false drops the flag, which
// is what a LAN-only instance served over plain http:// needs — browsers reject a Secure
// cookie on http://192.168.x.x, so forcing it there makes login structurally impossible.
//
// One address never takes the flag: an ORIGIN over http on this machine (#2020). Safari before
// version 27 refuses a Secure cookie there, so the default install could not be signed in to, and
// the cookie never leaves the machine. It holds for that address alone: ORIGIN is the request's own
// origin in production, and SvelteKit refuses a form sent from any other, so a sign-in from
// elsewhere sets no cookie. ORIGIN unset or unreadable stays Secure.
//
// NODE_ENV is deliberately NOT consulted: every Docker install runs with
// NODE_ENV=production, so keying off it forced Secure cookies on LAN deployments that
// cannot use them, with no way to opt out. The security posture describes PUBLIC_INSTANCE
// as the mechanism — this is that, and nothing else.
//
// process.env is read directly on purpose (rather than $env/dynamic/private, which would
// force every caller and every test off process.env). `vite dev` doesn't populate
// process.env from .env by itself, so vite.config.ts copies the loaded values across in
// development — see the comment there. Without that, a .env-only PUBLIC_INSTANCE=false
// was invisible in local dev while working under Docker.
export function cookieTransport(): CookieTransport {
	if (process.env.PUBLIC_INSTANCE === 'false') return 'lan';
	return isOwnMachineOverHttp(configuredOrigin(process.env)) ? 'local' : 'secure';
}

export function areSecureCookiesEnabled(): boolean {
	return cookieTransport() === 'secure';
}

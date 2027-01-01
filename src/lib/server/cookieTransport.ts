import { configuredOrigin, isOwnMachineOverHttp } from '$lib/server/origin';

/**
 * How the cookies travel. `secure`: over HTTPS only. `lan`: in clear on a network the operator
 * trusts. `local`: over http, to this machine's own address.
 */
export type CookieTransport = 'secure' | 'lan' | 'local';

// PUBLIC_INSTANCE is the one switch an operator has over the Secure cookie flag, and it is
// fail-secure: anything other than an explicit "false" (unset, empty, "true", a typo) leaves the
// flag on. Only a deliberate PUBLIC_INSTANCE=false drops it, which is what a LAN-only instance
// served over plain http:// needs — browsers reject a Secure cookie on http://192.168.x.x, so
// forcing it there makes login structurally impossible.
//
// One address never takes the flag, whatever the switch says: an ORIGIN over http on this machine
// (#2020). Safari before version 27 refuses a Secure cookie there, so the default install could not
// be signed in to. The browser sends that cookie to its own machine only; a documented SSH tunnel
// encrypts the rest of the way. SvelteKit's own default makes the same exception, for `localhost`.
//
// It holds because a production server takes ORIGIN as its own origin and refuses a form sent from
// any other, so a sign-in from elsewhere sets no cookie. Two ways around it, both outside what is
// documented: a proxy that rewrites the browser's Origin header to match (docs/reverse-proxy.md
// says to set ORIGIN instead), and `vite dev --host`, which checks no origin.
//
// NODE_ENV is deliberately NOT consulted: every Docker install runs with NODE_ENV=production, so
// keying off it forced Secure cookies on LAN deployments that cannot use them, with no way out.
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

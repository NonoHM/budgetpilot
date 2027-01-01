import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_VERSION } from '$lib/server/appVersion';
import { REGISTRY } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

vi.hoisted(() => {
	// The user pseudonym (L3, #250) derives its key from it, and refuses anything but 64 hex.
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		logged.push(event);
	}
}));

// The module writes its startup events when it is imported, below; each test starts from none.
beforeEach(() => {
	logged.length = 0;
});

const auth = vi.hoisted(() => ({
	readSessionUser: vi.fn(),
	// Faithful to its contract by default: no token, or a live session, has no reason.
	deadSessionReason: vi.fn(async (_token: string | undefined) => null as DeadSession | null),
	clearSessionCookie: vi.fn(),
	SESSION_COOKIE: 'budgetpilot_session'
}));

const transport = vi.hoisted(() => ({ cookieTransport: vi.fn(() => 'lan') }));
vi.mock('$lib/server/cookieTransport', () => transport);

// `signInUrl` is the real one: the redirect target is what these tests assert, and a stand-in
// would assert the stand-in.
vi.mock('$lib/server/auth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/auth')>();
	return { ...auth, signInUrl: actual.signInUrl };
});

type DeadSession = { reason: 'unknown' | 'revoked' | 'expired' | 'idle'; userId?: string };

// handleAuth directement : le pipeline sequence() exige le request store interne de SvelteKit.
const { handleAuth: handle } = await import('./hooks.server');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');

describe('hooks auth', () => {
	it('redirige une page protégée vers /login si non authentifié', async () => {
		expect.assertions(1);

		auth.readSessionUser.mockResolvedValue(null);

		await expect(
			handle({
				event: buildEvent('/', undefined) as never,
				resolve: vi.fn()
			})
		).rejects.toMatchObject({ status: 303, location: '/login?redirectTo=%2F' });
	});

	it('laisse passer /login sans session', async () => {
		expect.assertions(2);

		auth.readSessionUser.mockResolvedValue(null);
		const resolve = vi.fn(async () => new Response('ok'));

		const response = await handle({
			event: buildEvent('/login', undefined) as never,
			resolve
		});

		expect(resolve).toHaveBeenCalled();
		expect(await response.text()).toBe('ok');
	});

	it("laisse passer /login/verify-totp sans session (l'utilisateur n'est pas encore pleinement authentifié à ce stade)", async () => {
		expect.assertions(2);

		auth.readSessionUser.mockResolvedValue(null);
		const resolve = vi.fn(async () => new Response('ok'));

		const response = await handle({
			event: buildEvent('/login/verify-totp', undefined) as never,
			resolve
		});

		expect(resolve).toHaveBeenCalled();
		expect(await response.text()).toBe('ok');
	});

	// #249: a token that resolves to no session may be one a re-authenticated change in another tab
	// replaced a moment ago, while that tab's response carrying the new cookie is still in flight.
	// Separates « left in place: the new cookie wins whatever the order » from « deleted: if this
	// answer lands last, the browser loses the new cookie and its owner is signed out ».
	it('leaves a cookie that resolves to no session in place, and serves the request as signed out', async () => {
		expect.assertions(3);

		auth.readSessionUser.mockResolvedValue(null);
		const event = buildEvent('/login', 'token-perime');
		const resolve = vi.fn(async () => new Response('ok'));

		await handle({
			event: event as never,
			resolve
		});

		expect(auth.clearSessionCookie).not.toHaveBeenCalled();
		expect((event.locals as { user?: unknown }).user).toBeNull();
		expect(resolve).toHaveBeenCalled();
	});

	it('redirige un utilisateur forcePasswordChange vers /force-password-change depuis une route protégée arbitraire', async () => {
		expect.assertions(1);

		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			forcePasswordChange: true
		});

		await expect(
			handle({
				event: buildEvent('/transactions', 'token-valide') as never,
				resolve: vi.fn()
			})
		).rejects.toMatchObject({ status: 303, location: '/force-password-change' });
	});

	it('laisse passer /force-password-change malgré le flag forcePasswordChange (évite une boucle de redirection)', async () => {
		expect.assertions(2);

		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			forcePasswordChange: true
		});
		const resolve = vi.fn(async () => new Response('ok'));

		const response = await handle({
			event: buildEvent('/force-password-change', 'token-valide') as never,
			resolve
		});

		expect(resolve).toHaveBeenCalled();
		expect(await response.text()).toBe('ok');
	});

	it('laisse toujours passer /logout malgré le flag forcePasswordChange (échappatoire garantie)', async () => {
		expect.assertions(2);

		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			forcePasswordChange: true
		});
		const resolve = vi.fn(async () => new Response('ok'));

		const response = await handle({
			event: buildEvent('/logout', 'token-valide') as never,
			resolve
		});

		expect(resolve).toHaveBeenCalled();
		expect(await response.text()).toBe('ok');
	});

	it('ne redirige pas un utilisateur sans forcePasswordChange (flag false)', async () => {
		expect.assertions(1);

		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			forcePasswordChange: false
		});
		const resolve = vi.fn(async () => new Response('ok'));

		await handle({
			event: buildEvent('/transactions', 'token-valide') as never,
			resolve
		});

		expect(resolve).toHaveBeenCalled();
	});
});

/** #1740: a member the instance asks two-factor of reaches its setup and the way out, nothing else. */
describe('hooks auth: two-factor required', () => {
	afterEach(() => void vi.unstubAllEnvs());

	async function visit(
		pathname: string,
		required: string,
		member: { role?: 'ADMIN' | 'USER'; totpEnabled?: boolean; forcePasswordChange?: boolean } = {}
	) {
		vi.stubEnv('BP_REQUIRE_TWO_FACTOR', required);
		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			totpEnabled: false,
			forcePasswordChange: false,
			...member
		});
		try {
			await handle({
				event: buildEvent(pathname, 'token') as never,
				resolve: async () => new Response('ok')
			});
			return 'served';
		} catch (thrown) {
			return (thrown as { location: string }).location;
		}
	}

	it('holds the ones it applies to at the setup, wherever they go', async () => {
		const setup = '/two-factor-setup';
		for (const path of ['/', '/settings', '/export', '/login'])
			expect(await visit(path, 'everyone')).toBe(setup);
		expect(await visit('/', 'admins', { role: 'ADMIN' })).toBe(setup);
		expect(await visit(setup, 'everyone')).toBe('served');
		expect(await visit('/logout', 'everyone')).toBe('served');
	});

	it('leaves the others alone', async () => {
		expect(await visit('/', 'off', { role: 'ADMIN' })).toBe('served');
		expect(await visit('/', 'admins')).toBe('served');
		expect(await visit('/', 'everyone', { totpEnabled: true })).toBe('served');
	});

	// Both pages at once would send the browser from one to the other for ever.
	it('asks for the new password first', async () => {
		const both = { forcePasswordChange: true };
		expect(await visit('/', 'everyone', both)).toBe('/force-password-change');
		expect(await visit('/two-factor-setup', 'everyone', both)).toBe('/force-password-change');
		expect(await visit('/force-password-change', 'everyone', both)).toBe('served');
	});
});

/**
 * L3 (#250, contract of 2026-10-08): a cookie that resolves to no session writes one
 * `session.invalid`, with why (`deadSessionReason`, whose engine behaviour is
 * `server/sessionInvalid.db-smoke.ts`'s) and the account's pseudonym when the row names one. No
 * client field: a dead cookie is no authentication attempt (contract, address column « NO »).
 * `readSessionUser` and `deadSessionReason` are both faked here, so what is tested is the hook's
 * use of the answer.
 */
describe('hooks auth: session.invalid (L3)', () => {
	afterEach(() => {
		auth.readSessionUser.mockReset();
		auth.deadSessionReason.mockReset();
		auth.deadSessionReason.mockImplementation(async () => null);
	});

	type LoggedEvent = { event: string; attributes: Record<string, unknown> };
	const sessionEvents = () =>
		(logged as LoggedEvent[]).filter((line) => line.event === E.sessionInvalid);

	async function presentCookie(token: string | undefined) {
		await handle({
			event: buildEvent('/login', token) as never,
			resolve: vi.fn(async () => new Response('ok'))
		});
	}

	// The calibration of the filter above: it names a real event, or every « none » below is
	// satisfied by a filter that matches nothing.
	it('names a session.invalid event', () => {
		expect(E.sessionInvalid).toBe('budgetpilot.session.invalid');
	});

	it.each(['revoked', 'expired', 'idle'] as const)(
		'a session ended as %s writes one event with its reason and the account pseudonym',
		async (reason) => {
			auth.readSessionUser.mockResolvedValue(null);
			auth.deadSessionReason.mockImplementation(async (token) =>
				token === 'token-dead' ? { reason, userId: 'user-a' } : null
			);

			await presentCookie('token-dead');

			expect(auth.deadSessionReason).toHaveBeenCalledWith('token-dead');
			expect(sessionEvents()).toEqual([
				{
					event: E.sessionInvalid,
					attributes: {
						[A.sessionReason]: reason,
						[A.userPseudonym]: logUserPseudonym('user-a')
					}
				}
			]);
		}
	);

	it('an unknown token writes one event with the reason and no user field', async () => {
		auth.readSessionUser.mockResolvedValue(null);
		auth.deadSessionReason.mockImplementation(async (token) =>
			token === 'token-unknown' ? { reason: 'unknown' } : null
		);

		await presentCookie('token-unknown');

		expect(sessionEvents()).toEqual([
			{ event: E.sessionInvalid, attributes: { [A.sessionReason]: 'unknown' } }
		]);
	});

	// Checked on the keys, apart from the whole-object comparison above, so the absence is observed
	// even when that comparison is red; the key names are asserted to exist first.
	it('carries no client pseudonym, subnet label or width', async () => {
		auth.readSessionUser.mockResolvedValue(null);
		auth.deadSessionReason.mockImplementation(async (token) =>
			token === 'token-dead' ? { reason: 'revoked', userId: 'user-a' } : null
		);

		await presentCookie('token-dead');

		const found = sessionEvents();
		expect(found).toHaveLength(1);
		for (const key of [A.clientPseudonym, A.clientSubnetPseudonym, A.clientSubnetPrefixLength]) {
			expect(typeof key).toBe('string');
			expect(Object.keys(found[0].attributes)).not.toContain(key);
		}
	});

	it('the user field is the keyed hash, never the raw id', async () => {
		auth.readSessionUser.mockResolvedValue(null);
		auth.deadSessionReason.mockImplementation(async (token) =>
			token === 'token-dead' ? { reason: 'idle', userId: 'user-a' } : null
		);

		await presentCookie('token-dead');

		const found = sessionEvents();
		expect(found).toHaveLength(1);
		expect(JSON.stringify(found[0])).not.toContain('user-a');
	});

	it('no cookie writes nothing', async () => {
		auth.readSessionUser.mockResolvedValue(null);

		await presentCookie(undefined);

		expect(logged).toEqual([]);
	});

	// A live session is an access, not an event (contract: « that would be an access log »).
	it('a live session writes nothing and asks no reason', async () => {
		auth.readSessionUser.mockResolvedValue({
			id: 'user-a',
			email: 'user-a@example.test',
			role: 'USER',
			forcePasswordChange: false,
			sessionId: 'session-a'
		});

		await presentCookie('token-live');

		expect(logged).toEqual([]);
		expect(auth.deadSessionReason).not.toHaveBeenCalled();
	});
});

// ASVS 5.0 response-header contract, part one of two: the VALUES this hook writes.
//
// The published self-assessment states twelve requirement rows whose entire content is one
// header value that a refactor can drop in silence, and a point-in-time document cannot
// notice when one of them stops being true. Each test below names its requirement id so a
// failure says which published row just became false, rather than only which string moved.
//
// WHAT THIS BLOCK STRUCTURALLY CANNOT SEE, recorded so its green is never read as wider than
// it is. It calls handleSecurityHeaders directly, so it observes the headers THIS HOOK
// writes and nothing else:
//
//   - v5.0.0-4.1.1, the missing charset on rendered pages, lives in SvelteKit's renderer
//     (@sveltejs/kit/src/runtime/server/page/render.js sets `content-type: text/html` with no
//     charset parameter). No direct call to this hook can observe it, which is why that row
//     is asserted against a built server in e2e/security-headers.spec.ts instead.
//   - The CSP header is produced by SvelteKit from kit.config.js, not here. Its directives
//     are pinned in the 'CSP directives' block below and its EMISSION in the same e2e spec.
//   - Cookie attributes (v5.0.0-3.3.1 through 3.3.4) are set by the functions that create the
//     cookies, and are pinned beside them: src/lib/server/auth.spec.ts for the session cookie,
//     src/lib/server/auth/mfaChallenge.spec.ts for the MFA challenge cookie. When the
//     Secure flag goes: src/lib/server/cookieTransport.spec.ts.
//   - `Content-Disposition: attachment` (v5.0.0-3.2.1) is pinned in each export endpoint's own
//     spec: routes/transactions/export/server.spec.ts, routes/settings/export/server.spec.ts.
//
// handleSecurityHeaders captures `transport` in a module-level const, evaluated once
// at import time from cookieTransport() — so each case needs a fresh module
// instance (vi.resetModules) with the mock's return value set beforehand, same pattern as
// bootstrapToken.spec.ts's boot guard. The pre-imported `handle`/`handleAuth` above stay
// bound to the module instance captured before any of these resets, so they're unaffected.
describe('hooks handleSecurityHeaders', () => {
	afterEach(() => {
		transport.cookieTransport.mockReturnValue('lan');
	});

	/** Imports a fresh module instance bound to the current cookieTransport() value. */
	async function runHook(resolve = vi.fn(async () => new Response('ok'))) {
		vi.resetModules();
		const { handleSecurityHeaders } = await import('./hooks.server');
		return handleSecurityHeaders({ event: {} as never, resolve } as never);
	}

	it('sets X-Frame-Options, X-Content-Type-Options and Referrer-Policy regardless of secure-cookie state', async () => {
		expect.assertions(3);

		transport.cookieTransport.mockReturnValue('lan');
		const response = await runHook();

		// v5.0.0-3.4.6 (framing denied; the CSP frame-ancestors half is in the block below)
		expect(response.headers.get('X-Frame-Options')).toBe('DENY');
		// v5.0.0-3.4.4 (nosniff on every response) and part of v5.0.0-3.2.1
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		// v5.0.0-3.4.5 (referrer policy)
		expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
	});

	it('adds Strict-Transport-Security when secure cookies are enabled at boot (PUBLIC_INSTANCE fail-secure default)', async () => {
		expect.assertions(1);

		transport.cookieTransport.mockReturnValue('secure');
		const response = await runHook();

		expect(response.headers.get('Strict-Transport-Security')).toBe(
			'max-age=15552000; includeSubDomains'
		);
	});

	it.each(['lan', 'local'] as const)(
		'omits Strict-Transport-Security over plain http (%s)',
		async (mode) => {
			expect.assertions(1);

			transport.cookieTransport.mockReturnValue(mode);
			const response = await runHook();

			expect(response.headers.get('Strict-Transport-Security')).toBeNull();
		}
	);

	// EXCEPTION, pinned at its current wrong value on purpose (#247, v5.0.0-3.4.1). The
	// requirement asks for a max-age of at least one year; this application sends 180 days.
	// Asserting the string alone would let the fix land with the published assessment still
	// saying the row is an exception, so the deviation itself is what is asserted: this test
	// goes RED the day #247 is fixed, and the fix's own diff is then forced to update it and
	// the row it cites. That is the intent, not an obstacle.
	it('EXCEPTION #247 (v5.0.0-3.4.1): HSTS max-age is 180 days, still short of the required year', async () => {
		expect.assertions(3);

		const ONE_YEAR_SECONDS = 31_536_000;
		transport.cookieTransport.mockReturnValue('secure');
		const response = await runHook();

		const header = response.headers.get('Strict-Transport-Security') ?? '';
		const maxAge = Number(/max-age=(\d+)/.exec(header)?.[1]);

		expect(maxAge).toBe(15_552_000);
		expect(maxAge).toBeLessThan(ONE_YEAR_SECONDS);
		// The subdomain half of the requirement IS met, and stays asserted so that fixing the
		// number cannot quietly cost the directive.
		expect(header).toContain('includeSubDomains');
	});

	// v5.0.0-3.4.2. An absence assertion, so it gets the appear-then-disappear treatment: a
	// test that only asserts "no CORS header" passes identically in a world where the hook
	// never ran, where resolve() returned nothing, and where the assertion cannot read headers
	// at all. The first half proves this observation channel can SEE such a header before the
	// second half concludes anything from not seeing one.
	it('v5.0.0-3.4.2: adds no Access-Control-Allow-Origin, and would show one if it were there', async () => {
		expect.assertions(2);

		transport.cookieTransport.mockReturnValue('lan');

		const withHeader = await runHook(
			vi.fn(async () => new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*' } }))
		);
		expect(withHeader.headers.get('Access-Control-Allow-Origin')).toBe('*');

		const plain = await runHook();
		expect(plain.headers.get('Access-Control-Allow-Origin')).toBeNull();
	});

	// The second half keeps a stricter value a route or SvelteKit chose, `private, no-store` on
	// `__data.json` for one.
	it('v5.0.0-14.3.2: every answer is no-store, and one that says more keeps its own', async () => {
		expect.assertions(2);

		transport.cookieTransport.mockReturnValue('lan');

		const plain = await runHook();
		expect(plain.headers.get('Cache-Control')).toBe('no-store');

		const own = await runHook(
			vi.fn(async () => new Response('ok', { headers: { 'Cache-Control': 'private, no-store' } }))
		);
		expect(own.headers.get('Cache-Control')).toBe('private, no-store');
	});
});

// ASVS 5.0 response-header contract, part two: the CSP DIRECTIVES.
//
// The policy is declared in kit.config.js and emitted by SvelteKit's renderer, so it is
// reachable from neither handleSecurityHeaders nor any route. This block asserts the declared
// directives; e2e/security-headers.spec.ts asserts that a real response carries them.
//
// BOTH HALVES ARE NEEDED AND NEITHER SUBSTITUTES FOR THE OTHER, which is the whole reason this
// is not one test. A config assertion cannot see a policy that stops being emitted (a changed
// `mode`, a framework upgrade, a route that overwrites the header); a response assertion can
// only see the deployment mode the harness happens to run in. So: this block is the value, the
// e2e spec is the emission, and a failure names which of the two moved.
describe('CSP directives (kit.config.js)', () => {
	it('v5.0.0-3.4.3: is nonce-based, with object-src none and no unsafe-inline in script-src or style-src', async () => {
		expect.assertions(6);

		const { default: config } = await import('../kit.config.js');
		const csp = config.csp;

		// 'auto' is what makes it nonce-based on every dynamically rendered page, which is the
		// alternative the requirement offers to an allowlist. Losing it would leave the
		// directives below intact and the mechanism gone.
		expect(csp?.mode).toBe('auto');
		expect(csp?.directives?.['object-src']).toEqual(['none']);
		expect(csp?.directives?.['script-src']).toEqual(['self']);
		expect(csp?.directives?.['style-src']).toEqual(['self']);
		expect(csp?.directives?.['script-src']).not.toContain('unsafe-inline');
		expect(csp?.directives?.['style-src']).not.toContain('unsafe-inline');
	});

	// Asserted POSITIVELY, on purpose. `style-src-attr: 'unsafe-inline'` is a deliberate,
	// documented exception (SvelteKit's own announcer element and bits-ui's visually-hidden
	// helpers carry inline style attributes), and the reasoning sits next to it in
	// kit.config.js. Left unasserted, a future reader sweeping for `unsafe-inline` reads it
	// as the regression the test above forbids and removes it. Pinning it states that its
	// presence is a decision, and pins its SCOPE: an inline style attribute is permitted, a
	// <style> block and an inline <script> are not.
	it('v5.0.0-3.4.3: permits inline style ATTRIBUTES only, through style-src-attr, deliberately', async () => {
		expect.assertions(2);

		const { default: config } = await import('../kit.config.js');
		const directives = config.csp?.directives;

		expect(directives?.['style-src-attr']).toEqual(['unsafe-inline']);
		// The scope claim: nothing else in the policy carries the same escape hatch.
		const elsewhere = Object.entries(directives ?? {})
			.filter(([name]) => name !== 'style-src-attr')
			.filter(([, values]) => (values as string[]).includes('unsafe-inline'))
			.map(([name]) => name);
		expect(elsewhere).toEqual([]);
	});

	it('v5.0.0-3.4.6: denies framing by default through frame-ancestors none', async () => {
		expect.assertions(1);

		const { default: config } = await import('../kit.config.js');

		expect(config.csp?.directives?.['frame-ancestors']).toEqual(['none']);
	});

	// DEVIATION FROM THE REQUIREMENT TEXT, pinned rather than corrected here, because correcting
	// it is a change to the application and this is the phase that makes claims checkable.
	// v5.0.0-3.4.3 names `base-uri 'none'` in its minimum policy; this application sends
	// `base-uri 'self'`. Reported to the owner 2026-08-13 as a finding against the published
	// assessment, which marks the row met. `'self'` still blocks an injected <base> pointing at
	// another origin, which is the attack the directive exists for; the gap is that a <base>
	// pointing at a same-origin path is permitted. Asserted at its current value so the row and
	// the code cannot drift further apart while the decision is open.
	it('v5.0.0-3.4.3: sends base-uri self, which is NOT the none the requirement names', async () => {
		expect.assertions(1);

		const { default: config } = await import('../kit.config.js');

		expect(config.csp?.directives?.['base-uri']).toEqual(['self']);
	});
});

// v5.0.0-14.3.2, the application-wide half of the hook-level assertion above: the hook is the only
// place that writes a Cache-Control, so no route can hand a browser a page it may keep. A hook test
// cannot say that; only a scan can.
describe('anti-caching headers (v5.0.0-14.3.2)', () => {
	// Same `withFileTypes` reasoning as
	// src/lib/server/transactions/effective-category-single-source.spec.ts: a failed browser
	// test writes a DIRECTORY named `<spec>.ts`, and a scan matching on extension alone then
	// dies with EISDIR in a file that has nothing to do with the real failure.
	function sourceFilesUnder(root: string): string[] {
		return readdirSync(root, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => join(entry.parentPath, entry.name))
			.filter((path) => path.endsWith('.ts') || path.endsWith('.svelte'))
			.filter((path) => !path.includes(join('database', 'generated')))
			.filter((path) => !path.includes(join('lib', 'paraglide')));
	}

	// Specs are excluded because this very file writes `Cache-Control: no-store` into a fixture
	// two blocks up, and a scan that reads its own fixture reports the gap as closed while
	// nothing about the application changed.
	const APPLICATION_SOURCE = () =>
		sourceFilesUnder('src').filter(
			(path) => !path.endsWith('.spec.ts') && !path.endsWith('.db-smoke.ts')
		);

	it('are set by the hook and nowhere else, and the scan can see a header when there is one', () => {
		expect.assertions(3);

		const files = APPLICATION_SOURCE();

		// Calibration, before any conclusion is drawn from an absence. A scan pointed at the
		// wrong directory, or one whose walker silently returned nothing, reports exactly the
		// same list as a clean codebase. A header string that IS present proves the walker
		// reached the source and the matcher works.
		const control = files.filter((path) =>
			/X-Content-Type-Options/i.test(readFileSync(path, 'utf8'))
		);
		expect(control).not.toEqual([]);

		expect(files.filter((path) => /Cache-Control/i.test(readFileSync(path, 'utf8')))).toEqual([
			join('src', 'hooks.server.ts')
		]);
		// `setHeaders` is used in two places: the sign-in refusal header (#876), which the two sign-in
		// routes hand to `refuseSignIn`, and `clearSiteData` (#1191), which sets `Clear-Site-Data` when
		// a session ends. Neither is a caching header. Pinned as the COUNT of mentions per file, so any
		// new use fails here, a renamed or forwarded one included, and a second call inside these files
		// too. When it fails, read the new mention: if it only hands `setHeaders` to one of those two,
		// move the count; if it sets a caching header, v5.0.0-14.3.2 has to be read again.
		const mentions = Object.fromEntries(
			files
				.map((path) => [path, readFileSync(path, 'utf8').match(/setHeaders/g)?.length ?? 0])
				.filter(([, count]) => count !== 0)
		);
		expect(mentions).toEqual({
			[join('src', 'lib', 'server', 'auth.ts')]: 2,
			[join('src', 'lib', 'server', 'auth', 'signInRefusal.ts')]: 2,
			// The specs' stand-in event, whose `setHeaders` does nothing. No route imports it.
			[join('src', 'lib', 'testing', 'requestEvent.ts')]: 2,
			[join('src', 'routes', 'login', '+page.server.ts')]: 4,
			[join('src', 'routes', 'login', 'verify-totp', '+page.server.ts')]: 4,
			[join('src', 'routes', 'logout', '+server.ts')]: 2,
			[join('src', 'routes', 'settings', '+page.server.ts')]: 2
		});
	});

	// SCOPE, so this green is not read as a claim about the shipped server. It says the
	// APPLICATION sets no caching header. The artifact does send one: measured 2026-08-13,
	// `node build/index.js` serves `/_app/immutable/**` with
	// `cache-control: public,max-age=31536000,immutable`, from adapter-node's static middleware.
	// That is correct (content-hashed assets, no user data) and it is not ours, which is exactly
	// the distinction this scan draws and a response-level assertion could not.

	// v5.0.0-3.4.2, the application-wide half. The hook-level absence assertion above proves the
	// hook adds no CORS header; only a scan can say no route does either. It cannot be asserted
	// against the e2e server at all: vite's preview server adds `Access-Control-Allow-Origin: *`
	// itself, so the emitted header there is the harness talking, not the app. Measured
	// 2026-08-13: `vite preview` sends it, `node build/index.js` does not.
	it('v5.0.0-3.4.2: no CORS header is set anywhere in the application', () => {
		expect.assertions(2);

		const files = APPLICATION_SOURCE();

		const control = files.filter((path) => /Referrer-Policy/i.test(readFileSync(path, 'utf8')));
		expect(control).not.toEqual([]);

		expect(
			files.filter((path) => /Access-Control-Allow-/i.test(readFileSync(path, 'utf8')))
		).toEqual([]);
	});
});

// Que le header sorte bien sur une vraie réponse est vérifié contre un serveur qui tourne
// (`Vary: Accept-Language` + `Content-Language` sur /login et /register, mesurés) ; ce qu'un
// test unitaire apporte en plus, ce sont les règles de fusion, qui elles sont de la logique.
describe('hooks appendVary', () => {
	it('pose le champ quand aucun Vary n’existe', async () => {
		expect.assertions(1);
		const { appendVary } = await import('./hooks.server');

		const headers = new Headers();
		appendVary(headers, 'Accept-Language');

		expect(headers.get('Vary')).toBe('Accept-Language');
	});

	it('conserve un Vary déjà posé au lieu de l’écraser', async () => {
		expect.assertions(1);
		const { appendVary } = await import('./hooks.server');

		const headers = new Headers({ Vary: 'Cookie' });
		appendVary(headers, 'Accept-Language');

		expect(headers.get('Vary')).toBe('Cookie, Accept-Language');
	});

	it('ne duplique pas un champ déjà présent, quelle que soit la casse', async () => {
		expect.assertions(1);
		const { appendVary } = await import('./hooks.server');

		const headers = new Headers({ Vary: 'Cookie, accept-language' });
		appendVary(headers, 'Accept-Language');

		expect(headers.get('Vary')).toBe('Cookie, accept-language');
	});

	it('laisse « * » intact : il est déjà plus fort que n’importe quelle liste', async () => {
		expect.assertions(1);
		const { appendVary } = await import('./hooks.server');

		const headers = new Headers({ Vary: '*' });
		appendVary(headers, 'Accept-Language');

		expect(headers.get('Vary')).toBe('*');
	});
});

function buildEvent(pathname: string, token: string | undefined) {
	return {
		cookies: {
			get: vi.fn(() => token),
			delete: vi.fn()
		},
		locals: {},
		route: { id: pathname },
		url: new URL(`http://localhost${pathname}`),
		request: new Request(`http://localhost${pathname}`)
	};
}

describe('startupEvents', () => {
	function startup(over: {
		originSet: boolean;
		cookieTransport: 'secure' | 'lan' | 'local';
		trustedProxyRanges: number;
	}) {
		return {
			event: E.sysStartup,
			attributes: {
				[A.serviceVersion]: APP_VERSION,
				[A.configPublicInstance]: over.cookieTransport,
				[A.configCookiesSecure]: over.cookieTransport === 'secure',
				[A.configDatabaseProvider]: 'sqlite',
				[A.configTrustedProxyRanges]: over.trustedProxyRanges,
				[A.configOriginSet]: over.originSet,
				[A.configSecurityLog]: 'on',
				[A.configLogLevel]: 'info',
				[A.configLogSeal]: 'off'
			}
		};
	}

	it('reports a refused BP_LOG_LEVEL, BP_SECURITY_LOG or BP_LOG_SEAL as refused, not as the default it falls back to', async () => {
		// The boot collector refuses to start on either a moment later. Until then the writer runs
		// on the default, and a startup line saying `info` would describe a setting nobody chose
		// (contradiction pass on L2).
		const { startupEvents } = await import('./hooks.server');
		const [line] = startupEvents(
			{ BP_LOG_LEVEL: 'loud', BP_SECURITY_LOG: 'maybe', BP_LOG_SEAL: 'yes' },
			{ cookieTransport: 'secure', trustedProxyRanges: 1, exposedEnvFileMode: null }
		);
		expect(line).toEqual({
			...startup({ originSet: false, cookieTransport: 'secure', trustedProxyRanges: 1 }),
			attributes: {
				...startup({ originSet: false, cookieTransport: 'secure', trustedProxyRanges: 1 })
					.attributes,
				[A.configLogLevel]: 'refused',
				[A.configSecurityLog]: 'refused',
				[A.configLogSeal]: 'refused'
			}
		});
	});

	// #875: the only change BP_LOG_SEAL makes to a line written with sealing off is this attribute.
	it('reports BP_LOG_SEAL=on as on', async () => {
		const { startupEvents } = await import('./hooks.server');
		const [line] = startupEvents(
			{ BP_LOG_SEAL: 'on' },
			{ cookieTransport: 'secure', trustedProxyRanges: 1, exposedEnvFileMode: null }
		);
		expect(line.attributes).toEqual({
			...startup({ originSet: false, cookieTransport: 'secure', trustedProxyRanges: 1 }).attributes,
			[A.configLogSeal]: 'on'
		});
	});

	it('reports ORIGIN unset as its own event, whose sentence names the failure and the remedy', async () => {
		const { startupEvents } = await import('./hooks.server');
		// No proxy range and insecure cookies, so the order of all four events is asserted too.
		expect(
			startupEvents({}, { cookieTransport: 'lan', trustedProxyRanges: 0, exposedEnvFileMode: null })
		).toEqual([
			startup({ originSet: false, cookieTransport: 'lan', trustedProxyRanges: 0 }),
			{ event: E.configOriginUnset, attributes: {} },
			{ event: E.configTrustedProxiesUnset, attributes: {} },
			{ event: E.configInsecureCookies, attributes: {} }
		]);
		// The remedy belongs in the line, not only in the docs: this is the one variable whose
		// absence produced a user-visible failure with no boot signal at all.
		expect(REGISTRY[E.configOriginUnset].body).toMatch(/every form submission fails as cross-site/);
		expect(REGISTRY[E.configOriginUnset].body).toMatch(/Set ORIGIN to the exact URL you type/);
	});

	// #2020: the default install on http://localhost. Nothing to act on, so no warning: the cookie
	// stays on this machine. The state is still named, apart from a LAN that chose plain http.
	it('reports an app opened on this machine over http as local, without the LAN warning', async () => {
		const { startupEvents } = await import('./hooks.server');
		expect(
			startupEvents(
				{ ORIGIN: 'http://localhost:3000' },
				{ cookieTransport: 'local', trustedProxyRanges: 1, exposedEnvFileMode: null }
			)
		).toEqual([
			startup({ originSet: true, cookieTransport: 'local', trustedProxyRanges: 1 }),
			{ event: E.configOriginSet, attributes: { [A.configOrigin]: 'http://localhost:3000' } }
		]);
	});

	it('treats a blank ORIGIN as unset', async () => {
		const { startupEvents } = await import('./hooks.server');
		expect(
			startupEvents(
				{ ORIGIN: '   ' },
				{ cookieTransport: 'secure', trustedProxyRanges: 2, exposedEnvFileMode: null }
			)
		).toEqual([
			startup({ originSet: false, cookieTransport: 'secure', trustedProxyRanges: 2 }),
			{ event: E.configOriginUnset, attributes: {} }
		]);
	});

	it('reports the configured value, and still says what a wrong one costs', async () => {
		const { startupEvents } = await import('./hooks.server');
		expect(
			startupEvents(
				{ ORIGIN: 'http://localhost:3999' },
				{ cookieTransport: 'secure', trustedProxyRanges: 2, exposedEnvFileMode: null }
			)
		).toEqual([
			startup({ originSet: true, cookieTransport: 'secure', trustedProxyRanges: 2 }),
			{ event: E.configOriginSet, attributes: { [A.configOrigin]: 'http://localhost:3999' } }
		]);
		// Set-but-wrong is the likelier failure than unset: docker-compose.yml defaults ORIGIN to
		// http://localhost:3000, so moving APP_PORT alone produces exactly this state.
		expect(REGISTRY[E.configOriginSet].body).toMatch(/refused as cross-site/);
	});

	// Separates a startup that reports a .env other accounts can use from one that says nothing
	// about it (#826). The decision itself is envFileMode.spec.ts's; this is the line it produces.
	it('reports a .env other accounts can use, with its mode and the remedy', async () => {
		const { startupEvents } = await import('./hooks.server');
		expect(
			startupEvents(
				{ ORIGIN: 'http://localhost:3999' },
				{ cookieTransport: 'secure', trustedProxyRanges: 2, exposedEnvFileMode: '644' }
			)
		).toEqual([
			startup({ originSet: true, cookieTransport: 'secure', trustedProxyRanges: 2 }),
			{ event: E.configOriginSet, attributes: { [A.configOrigin]: 'http://localhost:3999' } },
			{ event: E.configEnvFileExposed, attributes: { [A.configFileMode]: '644' } }
		]);
		expect(REGISTRY[E.configEnvFileExposed].body).toMatch(/Run chmod 600 \.env\.$/);
	});

	// #967, ANSSI-PA-102 R34: with the model on another machine, whatever a feature sends it leaves
	// this one, and nothing said so. Separates a startup that names that host from one that is silent,
	// and the two silent cases that must stay silent: the AI overlay's own `ollama` service, which it
	// declares internal in LLM_HTTP_PERMITTED_HOSTS, and a connection that is switched off.
	describe('a model host that is not on this machine', () => {
		const facts = {
			cookieTransport: 'secure' as const,
			trustedProxyRanges: 2,
			exposedEnvFileMode: null
		};
		const base = { ORIGIN: 'http://localhost:3999' };
		const remote = {
			...base,
			LLM_ENABLED: 'true',
			LLM_BASE_URL: 'https://models.example.test',
			LLM_ALLOWED_HOSTS: 'models.example.test'
		};

		it('is named at startup when the connection is on', async () => {
			const { startupEvents } = await import('./hooks.server');
			expect(startupEvents(remote, facts)).toContainEqual({
				event: E.configModelHostRemote,
				attributes: { [A.configModelHost]: 'models.example.test' }
			});
			expect(REGISTRY[E.configModelHostRemote].severity).toBe('WARN');
			expect(REGISTRY[E.configModelHostRemote].body).toMatch(/leaves this machine/);
		});

		// The contradiction pass on the design note: a declaration in LLM_HTTP_PERMITTED_HOSTS is not
		// proof a host is on this machine. Separates a warning that judges where the host IS from one
		// that takes the declaration at its word.
		it.each([
			[
				'a network address declared for plain http',
				{
					...base,
					LLM_ENABLED: 'true',
					LLM_BASE_URL: 'http://192.168.1.20:11434',
					LLM_ALLOWED_HOSTS: '192.168.1.20',
					LLM_HTTP_PERMITTED_HOSTS: '192.168.1.20'
				},
				['192.168.1.20']
			],
			[
				'an IPv6 address declared for plain http',
				{
					...base,
					LLM_ENABLED: 'true',
					LLM_BASE_URL: 'http://[fd00::1]:11434',
					LLM_ALLOWED_HOSTS: '[fd00::1]',
					LLM_HTTP_PERMITTED_HOSTS: 'fd00::1'
				},
				['[fd00::1]']
			]
		])('is named for %s', async (_label, env, named) => {
			const { startupEvents } = await import('./hooks.server');
			expect(
				startupEvents(env, facts)
					.filter((line) => line.event === E.configModelHostRemote)
					.map((line) => (line.attributes as Record<string, unknown>)[A.configModelHost])
			).toEqual(named);
		});

		it.each([
			['the connection is off', { ...remote, LLM_ENABLED: 'false' }],
			[
				"the AI overlay's own service",
				{
					...base,
					LLM_ENABLED: 'true',
					LLM_BASE_URL: 'http://ollama:11434',
					LLM_ALLOWED_HOSTS: 'localhost,127.0.0.1,::1,ollama',
					LLM_HTTP_PERMITTED_HOSTS: ',ollama'
				}
			],
			['the default loopback address', { ...base, LLM_ENABLED: 'true' }],
			[
				'the host machine seen from a container',
				{
					...base,
					LLM_ENABLED: 'true',
					LLM_BASE_URL: 'http://host.docker.internal:11434',
					LLM_ALLOWED_HOSTS: 'host.docker.internal'
				}
			],
			// Refused by the allowlist, so nothing is ever sent there: the refusal is the report.
			['a base URL the allowlist refuses', { ...remote, LLM_ALLOWED_HOSTS: '' }],
			// The model host gets no redirect (#967), so an allowlisted host other than the base URL's
			// is sent nothing.
			[
				"an allowlisted host other than the base URL's",
				{
					...base,
					LLM_ENABLED: 'true',
					LLM_ALLOWED_HOSTS: 'localhost,127.0.0.1,[::1],models.example.test'
				}
			]
		])('is not named when %s', async (_label, env) => {
			const { startupEvents } = await import('./hooks.server');
			const events = startupEvents(env, facts);
			// The calibration that the list is the startup report and not an empty one.
			expect(events[0].event).toBe(E.sysStartup);
			expect(events.map((line) => line.event)).not.toContain(E.configModelHostRemote);
		});
	});
});

// The wiring: the module reads the mode of the .env in the working directory when it loads, which
// is once per server start. Separates a hooks module that performs the check from one that passes
// the fact as absent; a 600 file in the same run is the calibration that the 644 line is about the
// mode and not about the file's presence.
describe('the .env mode check when the server starts', () => {
	it.skipIf(process.platform === 'win32')(
		'logs the warning once for a 644 .env in the working directory and never for a 600 one',
		async () => {
			const directory = mkdtempSync(join(tmpdir(), 'hooks-env-'));
			const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
			try {
				const warningsAt = async (mode: number) => {
					writeFileSync(join(directory, '.env'), 'X=1\n');
					chmodSync(join(directory, '.env'), mode);
					logged.length = 0;
					vi.resetModules();
					await import('./hooks.server');
					return logged.filter(
						(line) => (line as { event: string }).event === E.configEnvFileExposed
					);
				};
				const loose = await warningsAt(0o644);
				const tight = await warningsAt(0o600);

				expect({ loose, tight }).toEqual({
					loose: [{ event: E.configEnvFileExposed, attributes: { [A.configFileMode]: '644' } }],
					tight: []
				});
			} finally {
				cwd.mockRestore();
				rmSync(directory, { recursive: true, force: true });
			}
		}
	);
});

describe('escapeHtmlAttribute', () => {
	it('leaves an ordinary origin readable', async () => {
		const { escapeHtmlAttribute } = await import('./hooks.server');
		expect(escapeHtmlAttribute('http://localhost:3999')).toBe('http://localhost:3999');
	});

	// With ORIGIN unset the origin is built from the Host header, so this value is whatever the
	// client sent. Raw, a crafted Host closes content="" and opens a tag.
	it('cannot break out of a double-quoted attribute', async () => {
		const { escapeHtmlAttribute } = await import('./hooks.server');
		const escaped = escapeHtmlAttribute('https://a"><script>alert(1)</script>');
		expect(escaped).not.toContain('"');
		expect(escaped).not.toContain('<');
	});

	// & first, or the entities the later replacements introduce get their own & re-encoded.
	it('does not double-encode', async () => {
		const { escapeHtmlAttribute } = await import('./hooks.server');
		expect(escapeHtmlAttribute('https://a&b')).toBe('https://a&amp;b');
		expect(escapeHtmlAttribute('https://a"b')).toBe('https://a&quot;b');
	});
});

/**
 * #816, the request path. Without this hook SvelteKit's default printer wrote `error.stack` for
 * every unexpected error, message first: measured on the built server against PostgreSQL, a
 * category name carrying a marker, refused by the database, reached the captured log through
 * Prisma's message. The page itself never showed it, so what the visitor receives is not what
 * this covers; what the operator's log receives is.
 */
describe('handleError', () => {
	const MARKER = 'L0MRK7c41q';
	const postEvent = () =>
		({
			...buildEvent('/categories', undefined),
			request: new Request('http://localhost/categories', { method: 'POST' })
		}) as never;

	it('logs status, an error id and the class and code, and returns the id', async () => {
		const { handleError } = await import('./hooks.server');
		const { PrismaClientKnownRequestError } = await import('@prisma/client/runtime/client');
		const caught = new PrismaClientKnownRequestError(`refused row Food ${MARKER}`, {
			code: 'P2003',
			clientVersion: '7'
		});

		// SvelteKit 3's input: `kind` and `error`, no `status` or `message` (#1336). The return is
		// merged over kit's own body, so it carries only what it adds: a `message` key, even
		// undefined, would replace kit's « Internal Error ».
		const returned = await handleError({ kind: 'unknown', error: caught, event: postEvent() });

		expect(returned).toEqual({ errorId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
		const errorId = (returned as { errorId: string }).errorId;
		// The whole event: a fragment assertion would pass over the message riding along after the
		// code, and over the path, which is no longer written.
		expect(logged).toEqual([
			{
				event: E.requestFailed,
				attributes: {
					[A.errorType]: 'PrismaClientKnownRequestError',
					[A.errorCode]: 'P2003',
					[A.httpStatus]: 500,
					[A.errorId]: errorId
				}
			}
		]);
	});

	// SvelteKit 2 called the hook for kit's own errors, a 404 among them, and wrote request.not_found
	// for it. SvelteKit 3 hands the status inside `error`, so a hook reading the old `status`
	// argument files every 404 as request.failed.
	it('writes request.not_found for kit 3 framework 404, with an id and nothing else', async () => {
		const { handleError } = await import('./hooks.server');

		const returned = await handleError({
			kind: 'framework',
			error: { status: 404, message: 'Not Found' },
			event: postEvent()
		});

		const errorId = (returned as { errorId: string }).errorId;
		expect(returned).toEqual({ errorId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
		expect(logged).toEqual([
			{ event: E.requestNotFound, attributes: { [A.httpStatus]: 404, [A.errorId]: errorId } }
		]);
	});

	// Any other framework error (405, 413...) keeps request.failed at its own status.
	it('writes request.failed at the framework status for a framework error that is not a 404', async () => {
		const { handleError } = await import('./hooks.server');

		const returned = await handleError({
			kind: 'framework',
			error: { status: 405, message: 'Method Not Allowed' },
			event: postEvent()
		});

		// `Error` is what SvelteKit 2's `SvelteKitError` logged as: a name it never set.
		expect(logged).toEqual([
			{
				event: E.requestFailed,
				attributes: {
					[A.errorType]: 'Error',
					[A.httpStatus]: 405,
					[A.errorId]: (returned as { errorId: string }).errorId
				}
			}
		]);
	});

	// SvelteKit 2 never called the hook for an `error(status, message)` the app threw, so it logged
	// nothing and the page showed the app's message. SvelteKit 3 calls it and merges the return over
	// the body: anything returned here would replace that message on the page.
	it('leaves an expected error alone: no line, nothing returned', async () => {
		const { handleError } = await import('./hooks.server');

		const returned = await handleError({
			kind: 'app',
			error: { status: 403, message: 'Not yours' },
			event: postEvent()
		});

		expect(returned).toBeUndefined();
		expect(logged).toEqual([]);
	});
});

/**
 * GHSA-pfhg-q3qv-9q6r (kit < 3, #1148): an enhanced form rendered on a path beginning with `//`
 * can navigate to another origin. The advisory's own workaround is to refuse such a pathname
 * before anything renders. The URL is built the way adapter-node builds it, origin plus the raw
 * request target, so the WHATWG parser's own rewriting (`/\x` becomes `//x`) is what is tested.
 */
describe('hooks handleDoubleSlash', () => {
	type LoggedEvent = { event: string; attributes: Record<string, unknown> };
	const notFoundEvents = () =>
		(logged as LoggedEvent[]).filter((line) => line.event === E.requestNotFound);

	async function request(target: string) {
		const { handleDoubleSlash } = await import('./hooks.server');
		const resolve = vi.fn(async () => new Response('rendered'));
		const response = await handleDoubleSlash({
			event: { url: new URL(`http://localhost:3000${target}`) } as never,
			resolve
		});
		return { response, resolve };
	}

	// The calibration of the filter: it names a real event, or « one line » below could be any line.
	it('names the request.not_found event', () => {
		expect(E.requestNotFound).toBe('budgetpilot.request.not_found');
	});

	it.each(['//evil.example/', '//evil.example', '///evil.example/', '/\\evil.example/'])(
		'refuses %s as a plain-text 404 without rendering anything',
		async (target) => {
			const { response, resolve } = await request(target);

			expect(resolve).not.toHaveBeenCalled();
			expect(response.status).toBe(404);
			expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
			expect(await response.text()).toBe('Not Found');
		}
	);

	// The event and attributes handleError writes for kit's own 404; whether the id is the request's
	// own needs the request store, which only a running server has.
	it('writes one request.not_found line with status 404 and an error id', async () => {
		await request('//evil.example/');

		expect(notFoundEvents()).toEqual([
			{
				event: E.requestNotFound,
				attributes: { [A.httpStatus]: 404, [A.errorId]: expect.any(String) }
			}
		]);
	});

	// The boundary: one slash is an ordinary path, and an encoded slash is not the workaround's
	// claim (its pathname keeps `%2F`, so no client builds a `//` action URL from it).
	it.each(['/login', '/', '/%2Fevil.example/'])('hands %s to the app', async (target) => {
		const { response, resolve } = await request(target);

		expect(resolve).toHaveBeenCalledOnce();
		expect(await response.text()).toBe('rendered');
	});
});

describe('hooks handleAuth: the API (#1523)', () => {
	it('goes on without reading the session cookie, for any path under /api', async () => {
		for (const path of ['/api/v1/accounts', '/api/v1/nothing', '/api']) {
			auth.readSessionUser.mockClear();
			const event = buildEvent(path, 'a-live-session');
			const answer = await handle({
				event: event as never,
				resolve: async () => new Response('ok')
			});
			expect(answer.status, path).toBe(200);
			expect(event.cookies.get, path).not.toHaveBeenCalled();
			expect(auth.readSessionUser, path).not.toHaveBeenCalled();
			expect(event.locals, path).toEqual({ user: null });
		}
	});
});

// #1434: BODY_SIZE_LIMIT is sized for a backup restore (21 MB) and applies to every route, so an
// anonymous POST /login had its whole body buffered and parsed before any check.
describe('hooks handleAuth: anonymous body cap', () => {
	async function send(
		headers: Record<string, string>,
		body: BodyInit | null,
		user: { id: string } | null = null,
		routeId = '/login'
	) {
		auth.readSessionUser.mockResolvedValue(user);
		const resolve = vi.fn(async () => new Response('resolved'));
		const init: RequestInit & { duplex?: 'half' } = { method: 'POST', headers, body };
		if (body instanceof ReadableStream) init.duplex = 'half';
		const response = await handle({
			event: {
				...buildEvent(routeId, undefined),
				request: new Request(`http://localhost${routeId}`, init)
			} as never,
			resolve
		});
		return { response, resolve };
	}

	it('caps an anonymous body at 16 KiB', async () => {
		const { ANONYMOUS_BODY_MAX_BYTES } = await import('./hooks.server');
		expect(ANONYMOUS_BODY_MAX_BYTES).toBe(16_384);
	});

	it('refuses an anonymous body declared above the cap with 413, before anything reads it', async () => {
		const { response, resolve } = await send({ 'content-length': '16385' }, 'a'.repeat(16_385));

		expect(resolve).not.toHaveBeenCalled();
		expect(response.status).toBe(413);
		expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
		// Node would otherwise drain the rest of the refused body off a kept-alive socket.
		expect(response.headers.get('connection')).toBe('close');
	});

	// The line adapter-node's own 413 wrote through handleError before this hook answered first.
	it('writes one request.failed line with the refused status', async () => {
		await send({ 'content-length': '16385' }, 'a'.repeat(16_385));

		expect(
			(logged as { event: string; attributes: Record<string, unknown> }[]).filter(
				(line) => line.event === E.requestFailed
			)
		).toEqual([
			{
				event: E.requestFailed,
				attributes: expect.objectContaining({
					[A.httpStatus]: 413,
					[A.errorId]: expect.any(String)
				})
			}
		]);
	});

	// A protected route redirects an anonymous request, and kit then drains its body off the socket
	// unbounded: the cap answers first, so that body is refused and the connection closed too.
	it('refuses an oversized anonymous body to a protected route instead of redirecting', async () => {
		const { response, resolve } = await send(
			{ 'content-length': '16385' },
			'a'.repeat(16_385),
			null,
			'/settings'
		);

		expect(resolve).not.toHaveBeenCalled();
		expect(response.status).toBe(413);
		expect(response.headers.get('connection')).toBe('close');
	});

	it('refuses an anonymous body sent with no length with 411', async () => {
		const stream = new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('a&a&a'));
				controller.close();
			}
		});
		const { response, resolve } = await send({}, stream);

		expect(resolve).not.toHaveBeenCalled();
		expect(response.status).toBe(411);
	});

	it('hands an anonymous body at exactly the cap to the app', async () => {
		const { response, resolve } = await send({ 'content-length': '16384' }, 'a'.repeat(16_384));

		expect(resolve).toHaveBeenCalledOnce();
		expect(await response.text()).toBe('resolved');
	});

	// #1802: a receipt sent to the API, whose token is only checked further on.
	describe('a file sent to the API', () => {
		const route = '/api/v1/transactions/[id]/receipts';
		const upload = async (size: number, answer = 201, method = 'POST', routeId = route) => {
			const resolve = vi.fn(async () => new Response('resolved', { status: answer }));
			const headers = { 'content-length': String(size) };
			const event = {
				...buildEvent(routeId, undefined),
				request: new Request('http://localhost/', { method, headers, body: 'a' })
			};
			return { response: await handle({ event: event as never, resolve }), resolve };
		};

		it('may be as large as a receipt can be, and no larger', async () => {
			expect((await upload(10_000_000)).response.status).toBe(201);
			const { response, resolve } = await upload(10_000_001);
			expect(resolve).not.toHaveBeenCalled();
			expect([response.status, response.headers.get('connection')]).toEqual([413, 'close']);
		});

		it('is the only body of the API past 16 KiB', async () => {
			for (const [method, routeId] of [
				['PATCH', route],
				['POST', '/api/v1/transactions'],
				['PATCH', '/api/v1/transactions/[id]/details'],
				['POST', '/api/v1/nothing']
			]) {
				const { response } = await upload(16_385, 201, method, routeId);
				expect(response.status, `${method} ${routeId}`).toBe(413);
			}
		});

		it('closes the connection when refused, so the rest of the file is not read', async () => {
			for (const status of [401, 403, 429]) {
				const { response } = await upload(10_000_000, status);
				expect([response.status, response.headers.get('connection')]).toEqual([status, 'close']);
			}
			expect((await upload(10_000_000)).response.headers.get('connection')).toBeNull();
		});
	});

	it('hands an anonymous request with no body to the app', async () => {
		const { resolve } = await send({}, null);

		expect(resolve).toHaveBeenCalledOnce();
	});

	// #1738: BODY_SIZE_LIMIT has room for the largest backup an operator may allow, so what this
	// instance allows is held here: the backup, and a megabyte for the rest of its form.
	it('holds a signed-in body to the backup this instance takes', async () => {
		const status = async (bytes: number) => {
			const { response, resolve } = await send({ 'content-length': String(bytes) }, 'a', {
				id: 'u1'
			});
			expect(resolve).toHaveBeenCalledTimes(response.status === 413 ? 0 : 1);
			return response.status;
		};
		expect([await status(21_000_000), await status(21_000_001)]).toEqual([200, 413]);
		vi.stubEnv('BP_BACKUP_MAX_MB', '40');
		vi.stubEnv('BODY_SIZE_LIMIT', '41000000');
		try {
			expect([await status(41_000_000), await status(41_000_001)]).toEqual([200, 413]);
			// A receipt still passes where only small backups do.
			vi.stubEnv('BP_BACKUP_MAX_MB', '1');
			expect([await status(21_000_000), await status(21_000_001)]).toEqual([200, 413]);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('refuses a signed-in body sent with no length, and takes a request with none', async () => {
		const { response, resolve } = await send({}, 'a', { id: 'u1' });
		expect([response.status, resolve.mock.calls.length]).toEqual([411, 0]);
		expect((await send({}, null, { id: 'u1' })).resolve).toHaveBeenCalledOnce();
	});
});

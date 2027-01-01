import { redirect } from '@sveltejs/kit';
import { building, dev } from '$app/env';
import {
	sequence,
	type Handle,
	type HandleServerError,
	type ServerInit
} from '@sveltejs/kit/hooks';
import { paraglideMiddleware } from '$lib/paraglide/server';
import { colorName, customColors, themeColorMedia } from '$lib/domain/appearance';
import {
	readExpenseColor,
	readGainColor,
	readPrimaryLook,
	readTheme
} from '$lib/server/appearance';
import { readSessionUser, deadSessionReason, SESSION_COOKIE, signInUrl } from '$lib/server/auth';
import { cookieTransport, type CookieTransport } from '$lib/server/cookieTransport';
import { backupMaxBytes } from '$lib/server/backup/parseBounds';
import { FORM_ROOM_BYTES } from '$lib/server/env/bodySizeLimit';
import { requiredStep } from '$lib/server/auth/requiredStep';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { warnIfDatabaseRoleIsOverprivileged } from '$lib/server/database/privileges';
import { assertEnvironmentConfigured } from '$lib/server/env/assertConfigured';
import { exposedEnvFileMode, readEnvFileMode } from '$lib/server/env/envFileMode';
import { ensureNameKeysBackfilled } from '$lib/server/naming/boot';
import {
	ensureDedupeKeyHashesBackfilled,
	ensureDedupeKeysAtCurrentVersion
} from '$lib/server/import/dedupeBoot';
import { ensureSearchTextsBackfilled } from '$lib/server/transactions/searchTextBoot';
import { ensureStatementAccountsBackfilled } from '$lib/server/import/accountBoot';
import { ensureNoContestedNetWorthLinks } from '$lib/server/net-worth/contestedBoot';
import { startPlannerStats } from '$lib/server/database/plannerStats';
import { startUpdateCopyRetention } from '$lib/server/database/updateCopyRetention';
import { reportDatesOutsideStorableRange } from '$lib/server/database/storableDatesBoot';
import { applySessionSettingsAtStart } from '$lib/server/auth/sessionBoot';
import { startServerResetLog } from '$lib/server/auth/serverResets';
import { loadStoredSettingsAtStart } from '$lib/server/instance/settings';
import { parseTrustedProxies } from '$lib/server/net/clientAddress';
import { installLastResortErrorHandlers } from '$lib/server/lastResortErrors';
import { APP_VERSION } from '$lib/server/appVersion';
import {
	errorFields,
	handleLogContext,
	installConsoleBridge,
	log,
	requestErrorId,
	type LogEvent
} from '$lib/server/logging';
import { handleAccess } from '$lib/server/access/gate';
import { isOpenRoute } from '$lib/server/access/table';
import { handleApi, isApiRequest, isApiUpload } from '$lib/server/api/gate';
import { logDeadSession } from '$lib/server/logging/authn';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { describeLogSettings } from '$lib/server/logging/settings';
import { remoteModelHost } from '$lib/server/insights/modelHostConfig';
import { startApiDeletions } from '$lib/server/api/deletions';
import { startAlertPush } from '$lib/server/alerts/push';
import { startReferenceRefresh } from '$lib/server/money/referenceRates';
import { startPriceReading } from '$lib/server/prices/refresh';
import { MAX_RECEIPT_BYTES } from '$lib/domain/receipts/limits';
import { receiptMaxBytes } from '$lib/server/receipts/quota';
import { startReceiptRemovals } from '$lib/server/receipts/removals';

// Before `init` can fail, which is the boot half of #816: Node's own printer would otherwise write a
// failing backfill's nested database message, which can quote a user's transaction. Not in dev, whose
// Vite process owns its handlers and its console, and not during the build's analysis pass, which is
// not a server. The console bridge turns what a dependency prints (adapter-node's « Listening on »)
// into a JSON line like every other, so stdout stays one object per line.
if (!dev && !building) {
	installConsoleBridge();
	installLastResortErrorHandlers();
}

// One gate, one throw, every problem — see server/env/assertConfigured.ts for why this replaced
// nine fail-fast checks and two module-load throws. It has to live in `init` rather than at module
// level for two reasons: BOOTSTRAP_TOKEN's check needs the database, and module code also runs
// during SvelteKit's postbuild analysis where no database exists. `init` runs once per server
// start and adapter-node awaits it before listening, so throwing here is still a
// crash-at-startup rather than a failure on some later request.
export const init: ServerInit = async () => {
	await assertEnvironmentConfigured();
	// Right after the gate: the passes below and every request read the settings in force (#1737).
	await loadStoredSettingsAtStart();
	// Reports, never gates: see the module for why an over-privileged role is a loud warning
	// rather than a refusal to start.
	await warnIfDatabaseRoleIsOverprivileged();
	await ensureNameKeysBackfilled();
	await ensureDedupeKeyHashesBackfilled();
	// After the hash backfill, never before: a row with no hash is invisible to every duplicate
	// check, and the recompute must not walk rows that one has not reached.
	await ensureDedupeKeysAtCurrentVersion();
	// After the recompute, and the reason is one-directional: the recompute READS `accountId` as a
	// key field, while this backfill writes account metadata and never touches one. Keys first so
	// the pass that can rewrite them finishes before the pass that must not.
	await ensureStatementAccountsBackfilled();
	// Writes only `Transaction.labelFolded`, which no other step reads. Before `startPlannerStats`, which
	// counts what the indexes then hold.
	await ensureSearchTextsBackfilled();
	// Last, and the order is not load bearing in either direction: this reads and writes only
	// `Account.netWorthAccountId`, which no backfill above reads or writes. Placed after them so a
	// pass that CAN move rows between buckets finishes before the pass that counts buckets per line.
	await ensureNoContestedNetWorthLinks();
	// Reports, never gates and never writes: counts rows dated before the storable range, written
	// before #758 made every writer refuse them. Last because it reads what the passes above settle.
	await reportDatesOutsideStorableRange();
	// Writes only `Session.expiresAt`, which no step above reads, so its place among them is not load
	// bearing. Before the server listens, so no request is served under a setting not yet applied.
	await applySessionSettingsAtStart();
	// Before the server listens, so a reset made while it was stopped is logged ahead of the sign-in it
	// allows (#1792).
	await startServerResetLog();
	// After the passes above, which write, and before the server listens: a long history takes
	// seconds to count, the first time and after it grew tenfold (#1900).
	await startPlannerStats();
	// Not awaited: finishes what a stop left half done, now and every hour. It reads and deletes only
	// what a deletion or an unfinished upload queued (#1459, #1854).
	startReceiptRemovals();
	// Deletes the copy made before the last update once its days are over (#1752).
	startUpdateCopyRetention();
	// Not awaited: the ECB fetch must never hold the start or fail it (#1452). Last, so it reads the
	// currencies the passes above settled.
	startReferenceRefresh();
	// Not awaited either: off unless an administrator picked a source, then once a day (#1955).
	startPriceReading();
	// Not awaited either, for the same reason: it calls push services (#1458).
	startAlertPush();
	// Not awaited: what access tokens asked to delete, once its day has come (#1804).
	startApiDeletions();
};

// Defense in depth: the real mechanism is cookieTransport() (ORIGIN and PUBLIC_INSTANCE), but the
// startup line makes the security state visible on every start instead of relying on an operator
// happening to re-read the configuration.
const transport = cookieTransport();
// Rate limiting keys on the client IP, so whether X-Forwarded-For is trusted is a security state
// worth reporting on every start (#219).
const trustedProxyRanges = parseTrustedProxies(process.env.TRUSTED_PROXIES);
// A .env other local accounts can read or write is a secret disclosed to them, or a configuration
// they can rewrite (#826). Read here, once per start; reported, never refused.
// Under Docker the file is on the host, read by Compose, so this check cannot see it: creation
// (scripts/env-file.mjs, the docs' .env block) and the upgrade step in docs/operations.md cover it.
const envFileExposure = exposedEnvFileMode(readEnvFileMode(process.cwd()), process.platform);

/**
 * What the server says about itself when it starts, as events: `sys_startup` with the
 * security-relevant configuration as closed values, then one line per state an operator should act
 * on. A pure function of the environment and three facts read above, for its spec.
 *
 * Never DATABASE_URL, which carries the database password: only the provider. Never the raw
 * PUBLIC_INSTANCE value: the mode it selects. The configured ORIGIN is printed because it is the
 * operator's own URL and the one variable whose wrong value fails silently: adapter-node consumes it
 * with no warning, and with it unset the request URL defaults to https, so on a plain-http
 * deployment SvelteKit's CSRF check refuses every form while every page and the healthcheck work.
 */
export function startupEvents(
	env: Record<string, string | undefined>,
	facts: {
		cookieTransport: CookieTransport;
		trustedProxyRanges: number;
		exposedEnvFileMode: string | null;
	}
): LogEvent[] {
	const settings = describeLogSettings(env);
	const origin = env.ORIGIN?.trim();
	const events: LogEvent[] = [
		{
			event: E.sysStartup,
			attributes: {
				[A.serviceVersion]: APP_VERSION,
				[A.configPublicInstance]: facts.cookieTransport,
				[A.configCookiesSecure]: facts.cookieTransport === 'secure',
				[A.configDatabaseProvider]: resolveDatabaseProvider(env),
				[A.configTrustedProxyRanges]: facts.trustedProxyRanges,
				[A.configOriginSet]: Boolean(origin),
				[A.configSecurityLog]: settings.securityLog,
				[A.configLogLevel]: settings.level,
				[A.configLogSeal]: settings.logSeal
			}
		},
		origin
			? { event: E.configOriginSet, attributes: { [A.configOrigin]: origin } }
			: { event: E.configOriginUnset, attributes: {} }
	];
	if (facts.trustedProxyRanges === 0) {
		events.push({ event: E.configTrustedProxiesUnset, attributes: {} });
	}
	// Not for `local`: the browser sends the cookie to its own machine only, so nothing to act on (#2020).
	if (facts.cookieTransport === 'lan')
		events.push({ event: E.configInsecureCookies, attributes: {} });
	if (facts.exposedEnvFileMode !== null) {
		events.push({
			event: E.configEnvFileExposed,
			attributes: { [A.configFileMode]: facts.exposedEnvFileMode }
		});
	}
	const modelHost = remoteModelHost(env);
	if (modelHost !== null) {
		events.push({ event: E.configModelHostRemote, attributes: { [A.configModelHost]: modelHost } });
	}
	return events;
}

for (const event of startupEvents(process.env, {
	cookieTransport: transport,
	trustedProxyRanges: trustedProxyRanges.length,
	exposedEnvFileMode: envFileExposure
})) {
	log(event);
}

// The value this escapes is NOT trusted. With ORIGIN unset, adapter-node builds the request URL
// from the Host header, so `url.origin` carries a request header, and a request header is whatever
// the client sent. Interpolated raw into `content=""` a crafted Host would close the attribute and
// open a tag. `encodeURIComponent` is the wrong tool here — it leaves `&` alone in some positions
// and mangles the `//` and `:` that make the value readable — so the three characters that matter
// inside a double-quoted attribute are replaced explicitly, `&` first so it cannot double-encode
// the entities the later replacements introduce.
// Exported for hooks.server.spec.ts.
export function escapeHtmlAttribute(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

// Per-request locale via AsyncLocalStorage: essential so that server-side
// getLocale() never leaks from one concurrent request to another.
const handleParaglide: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, async ({ request, locale }) => {
		// SvelteKit 3 types `request` readonly; at run time it is a plain property, so this keeps 2.x
		// behaviour (#1336). With this app's strategies Paraglide hands back a clone at the same URL.
		(event as { request: Request }).request = request;
		const theme = readTheme(event.cookies);
		const gain = readGainColor(event.cookies);
		const expense = readExpenseColor(event.cookies);
		const barMedia = themeColorMedia(theme);
		const response = await resolve(event, {
			// Fonts too, not only SvelteKit's default js and css: the first paint already has both faces.
			preload: ({ type }) => type === 'js' || type === 'css' || type === 'font',
			transformPageChunk: ({ html }) =>
				html
					.replaceAll('%paraglide.lang%', locale)
					// See app.html: the origin SvelteKit's CSRF check will compare the browser's Origin
					// header against, transported for the client probe.
					.replace('%budgetpilot.serverOrigin%', escapeHtmlAttribute(event.url.origin))
					// #1237: the look of the primary action, from the closed list only, so the first paint
					// already has it and no inline style is needed (the CSP refuses one).
					.replace('%budgetpilot.primary%', readPrimaryLook(event.cookies))
					// #2052: the colours of money, a name of a closed list or a checked `#rrggbb`.
					.replace('%budgetpilot.gain%', colorName(gain))
					.replace('%budgetpilot.expense%', colorName(expense))
					.replace('%budgetpilot.customColors%', customColors(gain, expense))
					// #1462: the theme, same closed-list rule, so the first paint is already dark.
					.replace('%budgetpilot.theme%', theme)
					// #1191: the installed app's status bar follows the same theme.
					.replace('%budgetpilot.lightMedia%', barMedia.light)
					.replace('%budgetpilot.darkMedia%', barMedia.dark)
		});

		// The rendered body genuinely depends on Accept-Language: with no PARAGLIDE_LOCALE
		// cookie, Paraglide's 'preferredLanguage' strategy negotiates the locale from that
		// header, so the same URL returns French or English to two different visitors.
		// Nothing was telling caches so — Paraglide's own middleware only emits Vary on its
		// redirect branch, which requires the 'url' strategy this app does not use. Inert in
		// the documented Caddy deployment (it does not cache), but this is self-hosted
		// software: an operator putting a CDN or a shared proxy in front of it would otherwise
		// serve the first visitor's language to everyone behind that cache.
		//
		// Measured limit, so nobody reads the absence as a bug: the 303s handleAuth throws for
		// an unauthenticated request never reach here. SvelteKit converts a thrown redirect into
		// a Response above every `handle`, so no hook can decorate it. That is harmless — those
		// responses carry no body and their Location does not depend on the language — but it
		// does mean "every response has Vary" is false, and a check written on that premise
		// would fail for a reason that is not this one.
		appendVary(response.headers, 'Accept-Language');
		// Content-Language describes the language of a document, so it goes on documents only.
		// The negotiated locale is exactly what `<html lang>` was just set to above.
		if (response.headers.get('Content-Type')?.startsWith('text/html')) {
			response.headers.set('Content-Language', locale);
			// The document also depends on the appearance cookies (#1237, #1462, #2052): `<html
			// data-primary data-theme data-gain data-expense>`.
			appendVary(response.headers, 'Cookie');
		}
		return response;
	});

// `set` would drop a Vary SvelteKit itself added; a duplicate entry is legal but noisy and
// invites a future reader to "fix" the wrong half. Case-insensitive because the field values
// are tokens, not text. `*` means "unpredictable, never reuse this response" and already
// subsumes any field, so adding to it would only weaken it into a list.
// Exported for hooks.server.spec.ts — the header it writes is verified against a running
// server, but the merge rules are logic and deserve their own cases.
export function appendVary(headers: Headers, field: string) {
	const existing = headers.get('Vary');
	if (!existing) {
		headers.set('Vary', field);
		return;
	}
	if (existing === '*') return;
	const already = existing.split(',').some((f) => f.trim().toLowerCase() === field.toLowerCase());
	if (!already) headers.set('Vary', `${existing}, ${field}`);
}

// Exported for tests (hooks.server.spec.ts): the auth logic is tested outside
// the sequence() pipeline, which requires SvelteKit's internal request store.
export const handleAuth: Handle = async ({ event, resolve }) => {
	// #1523: the API never reads the session cookie, so a page elsewhere cannot make a browser call
	// it. `handleApi` authenticates it by token, inside the headers every other answer gets.
	if (isApiRequest(event)) {
		event.locals.user = null;
		if (!isApiUpload(event)) return anonymousBodyRefusal(event.request) ?? resolve(event);
		const refusal = anonymousBodyRefusal(event.request, receiptMaxBytes());
		if (refusal) return refusal;
		const response = await resolve(event);
		// Refused, its file may not have been read, and Node would drain it off the socket.
		if (!response.ok) response.headers.set('connection', 'close');
		return response;
	}

	const token = event.cookies.get(SESSION_COOKIE);
	const user = await readSessionUser(token);
	event.locals.user = user;
	// A cookie that no longer works is written with why (L3), by one more read on this path only.
	if (token && !user) {
		const dead = await deadSessionReason(token);
		if (dead) logDeadSession(dead.reason, dead.userId);
	}

	// Before the redirect below: kit drains a redirected request's body off the socket unbounded.
	const refusal = user ? memberBodyRefusal(event.request) : anonymousBodyRefusal(event.request);
	if (refusal) return refusal;

	// A cookie that resolves to no session is LEFT in place, never deleted here. It grants nothing,
	// and the next sign-in overwrites it. Deleting it is what turned a harmless race into a sign-out:
	// a request another tab sent with the token a re-authenticated change had just replaced (#249)
	// would answer with a deletion, and the browser applying that after the change's own response
	// lost the new cookie. `/logout` and account deletion still clear the cookie they end.

	const routeId = event.route.id;
	if (routeId && !isOpenRoute(routeId) && !user) {
		throw redirect(303, signInUrl(event.url));
	}

	// A held user must always be able to log out (never trap them with no way out): /logout stays
	// always accessible.
	const step = user && requiredStep(user);
	if (step && routeId !== step && routeId !== '/logout') throw redirect(303, step);

	return resolve(event);
};

/**
 * #1434: BODY_SIZE_LIMIT is sized for a backup restore (41 MB in the Compose files) and adapter-node
 * applies it to every route, so an anonymous POST /login had its whole body buffered and parsed
 * before any check. The largest anonymous form, /register (email, a password of 72 bytes
 * at most, the bootstrap token), is well under 1 KB; 16 KiB keeps room. A signed-in body is held
 * to the backup it may bring (`memberBodyRefusal`), since an account reaches the restore anyway. adapter-node's docs name this
 * place: « implement a custom check in handle if you need something more advanced ».
 *
 * The declared length is enough: adapter-node errors the body once it passes its Content-Length.
 * A body sent without one (chunked) has no length to check, so it is refused (411); browsers and
 * `use:enhance` send one for every form, over HTTP/2 too (measured with Chromium). The refusal
 * closes the connection, or Node would drain the rest of the body, and writes the `request.failed`
 * line adapter-node's own 413 wrote through handleError. Called by handleAuth once it knows there
 * is no session, before its redirect: a redirected request's body is drained, unbounded, after the
 * answer.
 */
export const ANONYMOUS_BODY_MAX_BYTES = 16_384;

function anonymousBodyRefusal(
	request: Request,
	maxBytes = ANONYMOUS_BODY_MAX_BYTES
): Response | null {
	if (request.body === null) return null;
	const declared = request.headers.get('content-length');
	if (declared === null) return plainRefusal(411, 'Length Required');
	if (!(Number(declared) <= maxBytes)) return plainRefusal(413, 'Content Too Large');
	return null;
}

/**
 * #1738: the adapter reads its limit once, at the start, so it has room for the largest backup an
 * administrator may allow. What this instance allows today is held here, for a backup or a receipt,
 * whichever is larger: a receipt comes back at the size it was kept, whatever the limit is now.
 */
function memberBodyRefusal(request: Request): Response | null {
	if (request.body === null) return null;
	const declared = request.headers.get('content-length');
	if (declared === null) return plainRefusal(411, 'Length Required');
	return Number(declared) <= Math.max(backupMaxBytes(), MAX_RECEIPT_BYTES) + FORM_ROOM_BYTES
		? null
		: plainRefusal(413, 'Content Too Large');
}

function plainRefusal(status: 411 | 413, text: string): Response {
	log({
		event: E.requestFailed,
		attributes: {
			...errorFields(new Error()),
			[A.httpStatus]: status,
			[A.errorId]: requestErrorId() ?? crypto.randomUUID()
		}
	});
	return new Response(text, {
		status, // authz-exempt: a body size refused before any reference is read
		headers: { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }
	});
}

// Headers not covered by `csp` (kit.config.js): frame-ancestors there already blocks
// framing per CSP, X-Frame-Options is a defense-in-depth duplicate for older browsers.
// HSTS is conditioned on cookieTransport() (same fail-safe signal as the Secure
// cookie flag): sending it over a plain-HTTP local/LAN deployment would be actively harmful
// (browsers would refuse to connect over http:// afterwards).
export const handleSecurityHeaders: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'same-origin');
	// Every page and download can carry a member's figures, so no browser or proxy keeps one (#1191,
	// ASVS v5.0.0-14.3.2). It is what stops Back from showing the last page after a sign-out. SvelteKit
	// sets its own stricter value on `__data.json`. Fonts, scripts and icons never pass here.
	if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
	if (transport === 'secure') {
		response.headers.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
	}
	return response;
};

/**
 * GHSA-pfhg-q3qv-9q6r (kit < 3, held by #1148): an enhanced form on a page served at a path
 * beginning with `//` can navigate to another origin. The advisory's own workaround: refuse such a
 * pathname before anything renders. No route here matches one, so the answer was already a 404, but
 * a RENDERED one, with the layout and whatever form it carries. Plain text renders nothing. The
 * parsed pathname is read, so `/\x` and `///x` are refused too; `/%2Fx` keeps its encoding and
 * produces no `//` action URL. After them in `handle`, so the refusal still gets the log context and the
 * security headers, and writes the same line kit's own 404 writes in `handleError`.
 */
export const handleDoubleSlash: Handle = ({ event, resolve }) => {
	if (!event.url.pathname.startsWith('//')) return resolve(event);
	log({
		event: E.requestNotFound,
		attributes: { [A.httpStatus]: 404, [A.errorId]: requestErrorId() ?? crypto.randomUUID() }
	});
	return new Response('Not Found', {
		status: 404, // authz-exempt: a path no route matches, not a refused object reference
		headers: { 'content-type': 'text/plain; charset=utf-8' }
	});
};

/**
 * The request half of #816: SvelteKit's default printed `error.stack`, message first, and a database
 * message can quote the row it refused. The error is reduced to its class and code by the one rule
 * in server/errors.ts (`errorFields` calls `loggableError` and nothing else reads the error).
 *
 * The error id is the request's own id, generated by `handleLogContext`, so the reference a visitor
 * reports from the error page is the `budgetpilot.error.id` of the line, and the same request's
 * `trace_id` without its dashes. The method and the route template come from that context too; the
 * path is never written, because it is the one part of a request a visitor types freely. The message
 * returned is SvelteKit's own generic one, never the error's (`v5.0.0-16.5.1`).
 */
export const handleError: HandleServerError = ({ kind, error }) => {
	// SvelteKit 3 also calls this for an `error()` the app threw (`app`), and merges what it returns
	// over that body. SvelteKit 2 never called it there, so those keep their message and write no
	// line; remote-function validation (`validation`) is not used here (#1336).
	if (kind === 'app' || kind === 'validation') return;
	const status = kind === 'framework' ? error.status : 500;
	const errorId = requestErrorId() ?? crypto.randomUUID();
	if (status === 404) {
		log({
			event: E.requestNotFound,
			attributes: { [A.httpStatus]: status, [A.errorId]: errorId }
		});
	} else {
		log({
			event: E.requestFailed,
			attributes: {
				// SvelteKit 2 passed its own errors as a `SvelteKitError`, an `Error` under that name;
				// SvelteKit 3 passes a plain `{ status, message }`, which would log as `object`.
				...errorFields(kind === 'framework' ? new Error() : error),
				[A.httpStatus]: status,
				[A.errorId]: errorId
			}
		});
	}
	// Only what this adds: kit keeps its own status and generic message, never the error's.
	return { errorId };
};

// The log context first, before `handleAuth`, so every line a request writes carries its id
// (#250). Kit's own origin check answers before any of these runs, so its cross-site 403 writes no
// authz_fail: no hook sees it, and it refuses an origin rather than a reference or a role (L4b's).
export const handle: Handle = sequence(
	handleLogContext,
	handleParaglide,
	handleAuth,
	handleSecurityHeaders,
	handleDoubleSlash,
	handleAccess,
	handleApi
);

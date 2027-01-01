import { isHttpError } from '@sveltejs/kit';
import { MAX_CRASH_SITE_LENGTH } from './logging/serialize.ts';
import { OperatorFacingError } from './operatorFacingError.ts';

export { OperatorFacingError };

/**
 * The one rule for what a caught error is allowed to say to a user: **only errors the application
 * AUTHORED are user-facing** (#277).
 *
 * `isHttpError` identifies exactly those. `error(400, m.dashboard_error_invalid_amount())` is a
 * sentence somebody chose for a reader, in their language, naming something they can act on.
 * Everything else — a Prisma message, a Zod internal, a null dereference, a `RangeError` — is an
 * implementation detail that happens to have a `.message`, and rendering it puts an English string
 * a user cannot act on into a French form.
 *
 * The branch this replaces was `caught instanceof Error ? caught.message : fallback`, which reads
 * as a graceful degradation and is the opposite: `instanceof Error` is true for every internal
 * failure in the runtime, so the fallback was reached only by a thrown non-Error, which is the
 * rarest case.
 *
 * It lives here and takes `fallback` as an argument because each screen owns its own sentence, and
 * because a private copy per route is what produced the divergence in the first place: three of the
 * four copies leaked, one did not, and nothing could see that they disagreed.
 *
 * NOT a place to log the detail. This module has no logger and the repository has none — adding
 * one is a decision with retention and content questions attached (see CLAUDE.md on sensitive
 * logs), not a side effect of a copy fix. The detail is currently dropped.
 */
export function userFacingErrorMessage(caught: unknown, fallback: string): string {
	return isHttpError(caught) ? caught.body.message : fallback;
}

/**
 * THE THIRD CATEGORY, and the reason it had to exist.
 *
 * The rule above is a BINARY classifier: authored, or one fallback sentence. That is correct about
 * what an error may SAY and silent about what the application already KNOWS, and the second half is
 * where four generic messages came from (#524). A caught error at the edge of a subsystem has
 * usually been classified twice already — `EnableBankingApiError` carries a status and a provider
 * code, `jwt.ts` throws naming the paths it tried, `BankSyncError('disabled')` separates "off" from
 * "broken" — and then a bare `catch` one frame from the interface discards all of it, because the
 * binary rule has no branch to put it in. The screen then tells a user to wait for something that
 * will never change on its own.
 *
 * So: authored (show it) / RECOGNISED (a code this subsystem owns) / unknown (the fallback).
 *
 * A recogniser returns a CODE and never a sentence, and that is a constraint rather than a style
 * choice. This module runs on the server, where `$lib/paraglide/messages` has no negotiated locale
 * outside a request (CLAUDE.md records what that cost in `domain/money.ts`), so a sentence built
 * here would be built in the wrong language. A code crosses the boundary; the interface owns the
 * sentence, in the reader's locale, and a `Record<Code, ...>` map there is what makes adding a code
 * without adding its sentence a compile error rather than a blank card.
 */
export type FailureRecogniser<Code extends string> = (caught: unknown) => Code | null;

/**
 * Runs a recogniser, falling back to the code meaning "this subsystem does not know what this is".
 *
 * `fallbackCode` is required rather than defaulted: the unknown case is a state the interface has
 * to have a sentence for, and defaulting it here is how it ends up with none.
 */
export function failureCode<Code extends string>(
	caught: unknown,
	recognise: FailureRecogniser<Code>,
	fallbackCode: Code
): Code {
	return recognise(caught) ?? fallbackCode;
}

/**
 * True for the abort an `AbortSignal.timeout` produces, which is how a budget that expired is told
 * apart from a connection that failed.
 *
 * Checked by NAME rather than by `instanceof DOMException`: undici, Node's own `AbortSignal` and a
 * test double do not agree on the constructor, and the name is the part the spec pins. Both spellings
 * are accepted because `AbortSignal.timeout` produces `TimeoutError` while an explicit
 * `controller.abort()` produces `AbortError`, and a caller that swaps one for the other should not
 * silently change which branch a user lands on.
 */
export function isTimeoutError(caught: unknown): boolean {
	if (typeof caught !== 'object' || caught === null || !('name' in caught)) return false;
	const { name } = caught as { name?: unknown };
	return name === 'TimeoutError' || name === 'AbortError';
}

/**
 * The other face of the rule at the top of this file: what a caught error may say to the
 * OPERATOR's log rather than to a user (#816).
 *
 * **A class name and a short code, never a message and never a stack** (`crashSite` reads the places
 * out of one, and nothing else). A database message can
 * quote the row it refused, and the row is a user's transaction: measured on the built server, a
 * label planted in a failing write reached the log through SvelteKit's default printer (the
 * message) and through Node's (the nested `meta` it walks). The name and the code are what an
 * operator looks up, `PrismaClientKnownRequestError(P2003)` or a SQLSTATE, and neither can carry a
 * label once both are checked against a pattern, because both are assignable properties.
 *
 * **The one message that passes is one the application wrote for the operator**, marked by
 * throwing `OperatorFacingError`. A closed allow list rather than a scrub: personal data has no
 * pattern to redact (#755), so the only message known to carry none is one somebody authored.
 *
 * Structured rather than a string so that the logger planned for #250 maps the fields instead of
 * parsing them back out; `describeErrorForLog` is the one-line form for the `console` sites that
 * exist until then.
 */
export interface LoggableError {
	name: string;
	code?: string;
	message?: string;
}

const LOGGABLE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
// Long enough for Node's own `ERR_*` codes; the characters, not the length, are what keep a
// label out.
const LOGGABLE_CODE = /^[A-Z0-9_]{1,40}$/;

/** What `pg-pool` says when no connection came in time, word for word: it gives no code (#2023). */
const PG_CONNECTION_TIMEOUTS = new Set([
	'timeout exceeded when trying to connect',
	'Connection terminated due to connection timeout'
]);

export function loggableError(caught: unknown): LoggableError {
	if (!(caught instanceof Error)) return { name: typeof caught };

	const name = LOGGABLE_NAME.test(caught.name) ? caught.name : 'Error';
	if (caught instanceof OperatorFacingError) return { name, message: caught.message };

	if (PG_CONNECTION_TIMEOUTS.has(caught.message)) return { name, code: 'ETIMEDOUT' };
	const code = (caught as { code?: unknown }).code;
	return typeof code === 'string' && LOGGABLE_CODE.test(code) ? { name, code } : { name };
}

/** The part of a path that is the application's own, or Node's: what comes before names the machine. */
const OWN_PATH =
	/(?:^| )(node:[\w/.-]+)$|.*\/(node_modules\/.+)$|.*\/((?:build|\.svelte-kit\/output)\/server\/.+)$/;
const LOGGABLE_PATH = /^[\w/.:@+-]{1,200}$/;
const FRAME = /^ {4}at (?:.* \()?(.+):(\d{1,7}):(\d{1,7})\)?$/;

/**
 * Where a crash came from (#1833): the file, line and column of each stack frame, innermost first.
 * It is the one thing read from a stack, for the one line written as the server stops, where no
 * request says what was being done.
 *
 * Only the frames, so nothing private gets in: the message at the head of the stack is cut off
 * first, since it can hold line breaks and a text written like a frame. If it is not found there,
 * nothing is said. One case cannot be told apart, a message cut to its first line after the throw:
 * then a word written like a path, on a line written like a frame, would pass. Function names
 * are left out, because a name can be assigned anything, and so is the directory the application
 * sits in, which can name a person.
 */
export function crashSite(caught: unknown): string | undefined {
	try {
		return placesOf(caught);
	} catch {
		// A property that throws when read must not cost the crash its line.
		return undefined;
	}
}

function placesOf(caught: unknown): string | undefined {
	if (!(caught instanceof Error) || caught instanceof OperatorFacingError) return undefined;
	const { stack, message } = caught;
	if (typeof stack !== 'string' || typeof message !== 'string') return undefined;
	// No frame at all, as for a file left open and garbage collected, which Node reports on its own.
	if (message && stack.endsWith(`: ${message}`)) return 'none';
	const head = message ? `: ${message}\n` : '\n';
	const start = stack.indexOf(head);
	// Before the message, a class name and its code, on one line: found further down, it is a piece
	// of a longer message that was changed since.
	if (start === -1 || /[:\n]/.test(stack.slice(0, start))) return undefined;

	let site = '';
	for (const line of stack.slice(start + head.length).split('\n')) {
		if (line.length > MAX_CRASH_SITE_LENGTH) continue;
		const [, file, row, column] = FRAME.exec(line) ?? [];
		if (file === undefined) continue;
		const path = file.replaceAll('\\', '/');
		const own = OWN_PATH.exec(path);
		const shown = own?.[1] ?? own?.[2] ?? own?.[3] ?? path.slice(path.lastIndexOf('/') + 1);
		if (!LOGGABLE_PATH.test(shown)) continue;
		const longer = `${site}${site && ' < '}${shown}:${row}:${column}`;
		if (longer.length > MAX_CRASH_SITE_LENGTH) break;
		site = longer;
	}
	return site || undefined;
}

export function describeErrorForLog(caught: unknown): string {
	const { name, code, message } = loggableError(caught);
	if (message !== undefined) return `${name}: ${message}`;
	return code === undefined ? name : `${name}(${code})`;
}

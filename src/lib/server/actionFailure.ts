import { isHttpError } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { logRequestFailure } from '$lib/server/logging/requestFailure';

/**
 * What a form action answers to an error it caught. **Only a sentence the application wrote reaches
 * a member** (#277): `error(400, m.dashboard_error_invalid_amount())` is one, and `isHttpError`
 * recognises it. `instanceof Error` would not do: a Prisma message or a `RangeError` has a message
 * too, in English and about the code.
 *
 * Anything else is the application's fault, and is never blamed on what the member typed: a full
 * disk once read « Invalid input », with nothing in the log (#2022). One helper, because a copy per
 * page is how three of four came to differ.
 */
export function actionFailure(caught: unknown): { status: number; message: string } {
	if (isHttpError(caught)) return { status: caught.status, message: caught.body.message };
	logRequestFailure(caught);
	return { status: 500, message: m.error_generic_description() };
}

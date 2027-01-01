import type { ZodSafeParseResult, ZodType } from 'zod';

/**
 * `safeParse`, but it REFUSES where Zod raises. Zod 4's length checks (`.min`, `.max`, `.length`) run
 * even after the type check failed when the value has a `length`, so
 * `{"length":{"toString":1,"valueOf":1}}`, which `JSON.parse` builds, raises `Cannot convert object to
 * primitive value` out of `safeParse` (#1608). Whoever sent it, it is a value that was not accepted.
 *
 * The catch is whole on purpose: a raise from a schema's own refinement is a refusal too. Nothing is
 * logged, so the value never reaches a log from here.
 */
export function refusingParse<T>(
	schema: ZodType<T>,
	value: unknown
): ZodSafeParseResult<T> | { success: false; error?: undefined } {
	try {
		return schema.safeParse(value);
	} catch {
		return { success: false };
	}
}

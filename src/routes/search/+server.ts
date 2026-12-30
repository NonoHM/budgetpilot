import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { isApiOn } from '$lib/server/auth/accessTokenPolicy';
import { searchableNames } from '$lib/server/search/search';
import type { RequestHandler } from './$types';

/** The member's own names, read once as the search window opens: the browser then filters them.
 * `api`: whether this instance serves the API, whose settings page answers 404 otherwise. */
export const GET: RequestHandler = async ({ locals }) =>
	json({ ...(await searchableNames(requireUser(locals.user).id)), api: isApiOn() });

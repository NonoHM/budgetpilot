import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { searchableNames } from '$lib/server/search/search';
import type { RequestHandler } from './$types';

/** The member's own names, read once as the search window opens: the browser then filters them. */
export const GET: RequestHandler = async ({ locals }) =>
	json(await searchableNames(requireUser(locals.user).id));

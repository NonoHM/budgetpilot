import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { searchTransactions } from '$lib/server/search/search';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url, request }) => {
	const user = requireUser(locals.user);
	return json(await searchTransactions(user.id, url.searchParams.get('q') ?? '', request.signal));
};

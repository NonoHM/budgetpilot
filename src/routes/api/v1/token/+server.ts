import { apiTakesChanges } from '$lib/server/auth/accessTokenPolicy';
import { apiRoute } from '$lib/server/api/route';

export const GET = apiRoute('/api/v1/token', async ({ scopes }) => ({
	data: { scopes, changes: apiTakesChanges() }
}));

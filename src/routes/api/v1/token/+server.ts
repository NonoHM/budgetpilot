import { apiTakesChanges } from '$lib/server/auth/accessTokenPolicy';
import { isAssistant } from '$lib/server/api/gate';
import { apiRoute } from '$lib/server/api/route';

export const GET = apiRoute('/api/v1/token', async ({ scopes }, _, request) => ({
	data: { scopes, changes: apiTakesChanges({ assistant: isAssistant(request) }) }
}));

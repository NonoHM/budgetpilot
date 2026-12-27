import { apiRoute } from '$lib/server/api/route';
import { readAccounts } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/accounts', readAccounts);

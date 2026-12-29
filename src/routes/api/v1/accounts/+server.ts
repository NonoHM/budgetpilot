import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readAccounts } from '$lib/server/api/readers';
import { addAccount } from '$lib/server/api/writers';

export const GET = apiRoute('/api/v1/accounts', readAccounts);
export const POST = apiWrite('/api/v1/accounts', 'POST', addAccount);

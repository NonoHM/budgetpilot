import { apiWrite } from '$lib/server/api/route';
import { addNetWorthAccount } from '$lib/server/api/writers';

export const POST = apiWrite('/api/v1/net-worth/accounts', 'POST', addNetWorthAccount);

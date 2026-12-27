import { apiWrite } from '$lib/server/api/route';
import { changeNetWorthAccount } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/net-worth/accounts/[id]', 'PATCH', changeNetWorthAccount);

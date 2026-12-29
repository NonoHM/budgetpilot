import { apiWrite } from '$lib/server/api/route';
import { changeAccount } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/accounts/[id]', 'PATCH', changeAccount);

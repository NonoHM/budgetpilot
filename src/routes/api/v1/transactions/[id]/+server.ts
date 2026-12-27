import { apiWrite } from '$lib/server/api/route';
import { changeTransaction } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/transactions/[id]', 'PATCH', changeTransaction);

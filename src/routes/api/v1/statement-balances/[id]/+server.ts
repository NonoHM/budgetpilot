import { recordStatement } from '$lib/server/api/detailWriters';
import { apiWrite } from '$lib/server/api/route';

export const PATCH = apiWrite('/api/v1/statement-balances/[id]', 'PATCH', recordStatement);

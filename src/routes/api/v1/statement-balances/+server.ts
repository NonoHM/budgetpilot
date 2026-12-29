import { apiRoute } from '$lib/server/api/route';
import { readStatementBalances } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/statement-balances', readStatementBalances);

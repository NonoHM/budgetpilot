import { apiRoute } from '$lib/server/api/route';
import { readNetWorthHistory } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/net-worth/history', readNetWorthHistory);

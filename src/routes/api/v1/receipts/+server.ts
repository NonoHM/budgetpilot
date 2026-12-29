import { apiRoute } from '$lib/server/api/route';
import { readReceipts } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/receipts', readReceipts);

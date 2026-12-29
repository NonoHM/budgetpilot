import { apiFile } from '$lib/server/api/route';
import { readReceiptDownload } from '$lib/server/api/readers';

export const GET = apiFile('/api/v1/receipts/[id]/file', readReceiptDownload);

import { addReceipt } from '$lib/server/api/detailWriters';
import { apiUpload } from '$lib/server/api/route';

export const POST = apiUpload('/api/v1/transactions/[id]/receipts', addReceipt);

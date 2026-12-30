import { deleteRoute } from '$lib/server/api/deletions';

export const DELETE = deleteRoute('/api/v1/receipts/[id]', 'receipts');

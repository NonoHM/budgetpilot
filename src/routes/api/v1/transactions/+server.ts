import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readTransactions } from '$lib/server/api/readers';
import { addTransaction } from '$lib/server/api/writers';

export const GET = apiRoute('/api/v1/transactions', readTransactions);
export const POST = apiWrite('/api/v1/transactions', 'POST', addTransaction);

import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readBudgets } from '$lib/server/api/readers';
import { addBudget } from '$lib/server/api/writers';

export const GET = apiRoute('/api/v1/budgets', readBudgets);
export const POST = apiWrite('/api/v1/budgets', 'POST', addBudget);

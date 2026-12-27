import { apiWrite } from '$lib/server/api/route';
import { changeBudget } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/budgets/[id]', 'PATCH', changeBudget);

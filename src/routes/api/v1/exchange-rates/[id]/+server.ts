import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeRate } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/exchange-rates/[id]', 'PATCH', changeRate);
export const DELETE = deleteRoute('/api/v1/exchange-rates/[id]', 'exchange-rates');

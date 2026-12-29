import { apiWrite } from '$lib/server/api/route';
import { changeRate } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/exchange-rates/[id]', 'PATCH', changeRate);

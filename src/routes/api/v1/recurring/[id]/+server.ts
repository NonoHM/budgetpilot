import { apiWrite } from '$lib/server/api/route';
import { decidePayment } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/recurring/[id]', 'PATCH', decidePayment);

import { changeDetails } from '$lib/server/api/detailWriters';
import { apiWrite } from '$lib/server/api/route';

export const PATCH = apiWrite('/api/v1/transactions/[id]/details', 'PATCH', changeDetails);

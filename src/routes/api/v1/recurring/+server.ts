import { apiRoute } from '$lib/server/api/route';
import { readRecurring } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/recurring', readRecurring);

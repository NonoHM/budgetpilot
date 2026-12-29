import { apiRoute } from '$lib/server/api/route';
import { readReport } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/reports', readReport);

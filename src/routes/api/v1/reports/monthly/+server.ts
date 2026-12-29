import { apiRoute } from '$lib/server/api/route';
import { readMonthlyReport } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/reports/monthly', readMonthlyReport);

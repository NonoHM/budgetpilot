import { apiRoute } from '$lib/server/api/route';
import { readSchedules } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/recurring/schedules', readSchedules);

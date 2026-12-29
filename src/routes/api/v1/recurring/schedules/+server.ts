import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readSchedules } from '$lib/server/api/readers';
import { addSchedule } from '$lib/server/api/planWriters';

export const GET = apiRoute('/api/v1/recurring/schedules', readSchedules);
export const POST = apiWrite('/api/v1/recurring/schedules', 'POST', addSchedule);

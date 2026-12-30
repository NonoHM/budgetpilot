import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeSchedule } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/recurring/schedules/[id]', 'PATCH', changeSchedule);
export const DELETE = deleteRoute('/api/v1/recurring/schedules/[id]', 'recurring');

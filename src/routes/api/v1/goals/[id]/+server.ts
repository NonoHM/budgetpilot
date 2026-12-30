import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeGoal } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/goals/[id]', 'PATCH', changeGoal);
export const DELETE = deleteRoute('/api/v1/goals/[id]', 'goals');

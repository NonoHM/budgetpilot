import { apiWrite } from '$lib/server/api/route';
import { changeGoal } from '$lib/server/api/planWriters';

export const PATCH = apiWrite('/api/v1/goals/[id]', 'PATCH', changeGoal);

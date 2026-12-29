import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readGoals } from '$lib/server/api/readers';
import { addGoal } from '$lib/server/api/planWriters';

export const GET = apiRoute('/api/v1/goals', readGoals);
export const POST = apiWrite('/api/v1/goals', 'POST', addGoal);

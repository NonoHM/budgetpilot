import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeRule } from '$lib/server/api/ruleWriters';

export const PATCH = apiWrite('/api/v1/rules/[id]', 'PATCH', changeRule);
export const DELETE = deleteRoute('/api/v1/rules/[id]', 'rules');

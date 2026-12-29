import { apiWrite } from '$lib/server/api/route';
import { applyRules } from '$lib/server/api/ruleWriters';

export const POST = apiWrite('/api/v1/rules/apply', 'POST', applyRules);

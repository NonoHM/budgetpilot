import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readRules } from '$lib/server/api/readers';
import { addRule } from '$lib/server/api/ruleWriters';

export const GET = apiRoute('/api/v1/rules', readRules);
export const POST = apiWrite('/api/v1/rules', 'POST', addRule);

import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readAlertChoices } from '$lib/server/api/readers';
import { changeAlertChoices } from '$lib/server/api/planWriters';

export const GET = apiRoute('/api/v1/alerts/settings', readAlertChoices);
export const PATCH = apiWrite('/api/v1/alerts/settings', 'PATCH', changeAlertChoices);

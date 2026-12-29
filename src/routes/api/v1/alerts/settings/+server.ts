import { apiRoute } from '$lib/server/api/route';
import { readAlertChoices } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/alerts/settings', readAlertChoices);

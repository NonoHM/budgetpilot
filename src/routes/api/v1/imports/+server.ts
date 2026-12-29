import { apiRoute } from '$lib/server/api/route';
import { readImports } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/imports', readImports);

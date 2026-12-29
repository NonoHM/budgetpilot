import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readTags } from '$lib/server/api/readers';
import { addTag } from '$lib/server/api/writers';

export const GET = apiRoute('/api/v1/tags', readTags);
export const POST = apiWrite('/api/v1/tags', 'POST', addTag);

import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeTag } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/tags/[id]', 'PATCH', changeTag);
export const DELETE = deleteRoute('/api/v1/tags/[id]', 'tags');

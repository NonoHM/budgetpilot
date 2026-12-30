import { deleteRoute } from '$lib/server/api/deletions';
import { apiWrite } from '$lib/server/api/route';
import { changeCategory } from '$lib/server/api/writers';

export const PATCH = apiWrite('/api/v1/categories/[id]', 'PATCH', changeCategory);
export const DELETE = deleteRoute('/api/v1/categories/[id]', 'categories');

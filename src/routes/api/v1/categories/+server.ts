import { apiRoute, apiWrite } from '$lib/server/api/route';
import { readCategories } from '$lib/server/api/readers';
import { addCategory } from '$lib/server/api/writers';

export const GET = apiRoute('/api/v1/categories', readCategories);
export const POST = apiWrite('/api/v1/categories', 'POST', addCategory);

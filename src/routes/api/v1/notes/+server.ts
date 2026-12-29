import { apiRoute } from '$lib/server/api/route';
import { readNotes } from '$lib/server/api/readers';

export const GET = apiRoute('/api/v1/notes', readNotes);

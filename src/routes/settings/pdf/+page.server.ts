import { requireUser } from '$lib/server/auth';
import { loadPdfStyle, pdfStyleActions } from '$lib/server/pdf/settingsPage';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) =>
	loadPdfStyle({ userId: requireUser(locals.user).id });

export const actions = pdfStyleActions((locals) => ({ userId: requireUser(locals.user).id }));

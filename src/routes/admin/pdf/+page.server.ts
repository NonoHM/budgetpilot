import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireAdmin } from '$lib/server/auth';
import { asAdministrator } from '$lib/server/auth/administrators';
import { panelIsOff } from '$lib/server/env/instanceSettings';
import { logAdminAction } from '$lib/server/logging/authz';
import { loadPdfStyle, pdfStyleActions } from '$lib/server/pdf/settingsPage';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	requireAdmin(locals.user);
	return { ...(await loadPdfStyle('instance')), panelOff: panelIsOff() };
};

export const actions = pdfStyleActions(
	(locals) => {
		requireAdmin(locals.user);
		if (panelIsOff()) error(403, m.admin_settings_panel_off());
		return 'instance';
	},
	{
		judge: (locals) => asAdministrator(requireAdmin(locals.user), async () => {}),
		done: (locals) => logAdminAction(requireAdmin(locals.user).id, 'change_pdf_style')
	}
);

import type { IconName } from '$lib/components/ui/Icon.svelte';
import type { AdminSettingsCategory } from '$lib/domain/adminSettings';
import * as m from '$lib/paraglide/messages';

/** How each page of Admin > Settings is named and drawn in their list. */
export const ADMIN_SETTINGS_LABELS: Record<
	AdminSettingsCategory,
	{ label: () => string; icon: IconName }
> = {
	'sign-up': { label: m.admin_settings_group_signup, icon: 'sign-up' },
	'sign-in': { label: m.admin_settings_group_signin, icon: 'lock' },
	alerts: { label: m.admin_settings_group_alerts, icon: 'alerts' },
	api: { label: m.api_title, icon: 'key' },
	imports: { label: m.admin_settings_group_imports, icon: 'imports' },
	receipts: { label: m.admin_settings_group_receipts, icon: 'paperclip' },
	'exchange-rates': { label: m.admin_settings_group_rates, icon: 'sync' },
	ai: { label: m.admin_ai_heading, icon: 'suggestion' }
};

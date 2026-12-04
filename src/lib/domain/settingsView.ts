/** The /settings tabs, a closed list: anything else in `?view=` reads as the first one (#1295). */
export const SETTINGS_VIEWS = ['preferences', 'account', 'data'] as const;
export type SettingsView = (typeof SETTINGS_VIEWS)[number];

export function parseSettingsView(raw: string | null): SettingsView {
	return SETTINGS_VIEWS.find((view) => view === raw) ?? 'preferences';
}

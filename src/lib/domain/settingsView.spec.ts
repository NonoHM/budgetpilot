import { describe, expect, it } from 'vitest';
import { parseSettingsView, SETTINGS_VIEWS } from './settingsView';

describe('parseSettingsView (#1295)', () => {
	it('reads each view it lists', () => {
		for (const view of SETTINGS_VIEWS) expect(parseSettingsView(view)).toBe(view);
	});

	it('reads anything else, absent included, as the preferences view', () => {
		expect(SETTINGS_VIEWS).toEqual(['preferences', 'account', 'data']);
		expect(parseSettingsView(null)).toBe('preferences');
		expect(parseSettingsView('Data')).toBe('preferences');
		expect(parseSettingsView('admin')).toBe('preferences');
	});
});

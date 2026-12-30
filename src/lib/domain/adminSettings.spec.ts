import { describe, expect, it } from 'vitest';
import { ADMIN_SETTINGS, FOLDED_SETTINGS, isAdminSettingsCategory } from './adminSettings';
import { INSTANCE_SETTING_NAMES } from './instanceSettings';

describe('the pages of Admin > Settings (#1878)', () => {
	// A setting left out would exist in the database and in `.env`, and on no screen.
	it('draw every setting, each on one page only', () => {
		const drawn = Object.values(ADMIN_SETTINGS).flat() as string[];
		expect(drawn.toSorted()).toEqual(INSTANCE_SETTING_NAMES.toSorted());
	});

	it('never fold the first setting of a page, nor a whole page', () => {
		for (const names of Object.values(ADMIN_SETTINGS)) {
			if (names.length > 0) expect(FOLDED_SETTINGS).not.toContain(names[0]);
		}
	});

	it.each(['', 'constructor', 'Sign-up', 'members'])('« %s » is none of them', (value) => {
		expect(isAdminSettingsCategory(value)).toBe(false);
	});
});

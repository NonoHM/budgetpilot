import { defineParams } from '@sveltejs/kit/params';
import { isAdminSettingsCategory } from '$lib/domain/adminSettings';

export const params = defineParams({
	adminSettings: (value) => (isAdminSettingsCategory(value) ? value : undefined)
});

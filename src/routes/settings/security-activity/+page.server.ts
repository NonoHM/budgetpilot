import { activityFilter } from '$lib/domain/securityActivity';
import { COUNTED_ROWS, pageOf } from '$lib/domain/paging';
import { requireUser } from '$lib/server/auth';
import {
	countSecurityActivity,
	readSecurityActivity,
	securityActivityRetentionDays
} from '$lib/server/auth/securityEvents';
import type { PageServerLoad } from './$types';

/** The member's own security events, as far back as they are kept (#1911). */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const kind = activityFilter(url.searchParams.get('kind'));
	const counted = await countSecurityActivity(user.id, COUNTED_ROWS + 1, kind);
	const { skip, take, ...paging } = pageOf(counted, url.searchParams.get('page'));
	return {
		events: await readSecurityActivity(user.id, { skip, take }, kind),
		kind,
		paging,
		retentionDays: securityActivityRetentionDays()
	};
};

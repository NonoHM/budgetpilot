/** What the security activity can be narrowed to (#1911), as its address says it. */
export const ACTIVITY_FILTERS = ['sign_in', 'failed', 'other'] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export const activityFilter = (asked: string | null): ActivityFilter | null =>
	ACTIVITY_FILTERS.find((filter) => filter === asked) ?? null;

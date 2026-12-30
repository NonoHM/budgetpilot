import { isDefaultLayout } from '$lib/domain/blockLayout';
import { dashboardBlocks, type DashboardLayout } from '$lib/domain/dashboardLayout';
import { prisma } from '$lib/server/db';

export async function readMemberDashboardLayout(userId: string): Promise<DashboardLayout> {
	const user = await prisma.user.findUnique({
		where: { id: userId },
		select: { dashboardLayout: true }
	});
	return dashboardBlocks.stored(user?.dashboardLayout ?? null);
}

/** What the column holds for a layout: nothing for the default one, so it follows a later default. */
export function dashboardLayoutColumn(layout: DashboardLayout): string | null {
	return isDefaultLayout(layout) ? null : JSON.stringify(layout);
}

/** The whole layout in one value: sent twice it changes nothing, and it is never half written. */
export async function saveMemberDashboardLayout(
	userId: string,
	layout: DashboardLayout
): Promise<void> {
	await prisma.user.update({
		where: { id: userId },
		data: { dashboardLayout: dashboardLayoutColumn(layout) }
	});
}

import { assignCategoryColors } from '$lib/domain/colors';
import { prisma } from '$lib/server/db';

/** The member's category colours, for every page that draws one: the one place their order is set. */
export async function readCategoryColors(userId: string): Promise<Record<string, string>> {
	const categories = await prisma.category.findMany({
		where: { userId },
		// Oldest first, so adding a category never recolours the others (`assignCategoryColors`).
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
		select: { name: true }
	});
	return assignCategoryColors(categories.map(({ name }) => name));
}

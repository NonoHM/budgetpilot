import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/db', () => ({ prisma: { category: { findMany } } }));

import { categoryColor } from '$lib/domain/colors';
import { readCategoryColors } from './colors';

describe('readCategoryColors', () => {
	beforeEach(() => {
		findMany.mockReset().mockResolvedValue([{ name: 'Transport' }, { name: 'Shopping' }]);
	});

	// Oldest first is what keeps a colour in place when a category is added: by name, a new
	// « Animaux » would take a slot ahead of the ones already on screen.
	it('reads the member’s own categories, oldest first', async () => {
		await readCategoryColors('user-a');
		expect(findMany).toHaveBeenCalledWith({
			where: { userId: 'user-a' },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: { name: true }
		});
	});

	// The measured case: both were the same blue.
	it('gives Transport and Shopping two colours', async () => {
		const colors = await readCategoryColors('user-a');
		expect(categoryColor(colors, 'Transport')).not.toBe(categoryColor(colors, 'Shopping'));
	});
});

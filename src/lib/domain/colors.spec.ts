import { describe, expect, it } from 'vitest';
import {
	CATEGORY_PALETTE,
	CATEGORY_PALETTE_OTHERS,
	NATURE_COLORS,
	NET_WORTH_TYPE_COLORS,
	hexToBgClass,
	assignCategoryColors,
	categoryColor
} from './colors';
import { DEFAULT_CATEGORY_KEYS, UNCLASSIFIED_CATEGORY } from './categories';

describe('hexToBgClass', () => {
	it('mappe chaque couleur de CATEGORY_PALETTE vers une classe bg-[hex] cohérente', () => {
		for (const hex of CATEGORY_PALETTE) {
			expect(hexToBgClass(hex)).toBe(`bg-[${hex}]`);
		}
	});

	it('mappe CATEGORY_PALETTE_OTHERS vers sa classe bg-[hex]', () => {
		expect(hexToBgClass(CATEGORY_PALETTE_OTHERS)).toBe(`bg-[${CATEGORY_PALETTE_OTHERS}]`);
	});

	it('mappe chaque couleur de NATURE_COLORS vers une classe bg-[hex] cohérente', () => {
		for (const hex of Object.values(NATURE_COLORS)) {
			const role = hex.match(/^var\(--role-(.+)\)$/)?.[1];
			expect(hexToBgClass(hex)).toBe(role ? `bg-${role}` : `bg-[${hex}]`);
		}
	});

	it('mappe chaque couleur de NET_WORTH_TYPE_COLORS vers une classe bg-[hex] cohérente', () => {
		for (const hex of Object.values(NET_WORTH_TYPE_COLORS)) {
			expect(hexToBgClass(hex)).toBe(`bg-[${hex}]`);
		}
	});

	it('ne renvoie jamais undefined pour une couleur connue', () => {
		const allKnownColors = [
			...CATEGORY_PALETTE,
			CATEGORY_PALETTE_OTHERS,
			...Object.values(NATURE_COLORS),
			...Object.values(NET_WORTH_TYPE_COLORS)
		];
		for (const hex of allKnownColors) {
			expect(hexToBgClass(hex)).toBeDefined();
			expect(hexToBgClass(hex)).not.toBe('');
		}
	});

	it('replie sur la classe neutre CATEGORY_PALETTE_OTHERS pour une couleur hex inconnue', () => {
		expect(hexToBgClass('#123456')).toBe(hexToBgClass(CATEGORY_PALETTE_OTHERS));
	});

	it('replie sur la classe neutre pour une chaîne vide', () => {
		expect(hexToBgClass('')).toBe(hexToBgClass(CATEGORY_PALETTE_OTHERS));
	});
});

describe('assignCategoryColors', () => {
	const names = (count: number) => Array.from({ length: count }, (_, i) => `Catégorie ${i}`);

	// Critique before 1.6: Transport and Shopping shared one blue. Separates « no repeat until the
	// palette runs out » from « two names can land on one colour ».
	it('gives each category its own colour until the palette runs out', () => {
		const colors = assignCategoryColors(names(CATEGORY_PALETTE.length));
		expect(new Set(Object.values(colors)).size).toBe(CATEGORY_PALETTE.length);
		expect(new Set(Object.values(colors))).toEqual(new Set(CATEGORY_PALETTE));
	});

	it('covers the fourteen seeded categories without a repeat', () => {
		expect(CATEGORY_PALETTE.length).toBeGreaterThanOrEqual(DEFAULT_CATEGORY_KEYS.length);
	});

	it('uses every colour twice before any colour three times', () => {
		const counts = new Map<string, number>();
		for (const hex of Object.values(assignCategoryColors(names(CATEGORY_PALETTE.length * 2)))) {
			counts.set(hex, (counts.get(hex) ?? 0) + 1);
		}
		expect([...new Set(counts.values())]).toEqual([2]);
	});

	// Given oldest first, a new category never recolours the ones before it.
	it('keeps every colour when a category is added', () => {
		const before = assignCategoryColors(names(8));
		expect(assignCategoryColors(names(9))).toMatchObject(before);
	});

	it('leaves the uncategorized bucket and a blank name neutral', () => {
		const colors = assignCategoryColors([UNCLASSIFIED_CATEGORY, '', 'Transport']);
		expect(Object.keys(colors)).toHaveLength(1);
		expect(categoryColor(colors, 'Transport')).toBe(Object.values(colors)[0]);
	});

	it('survives a category named like an object member', () => {
		expect(categoryColor(assignCategoryColors(['Transport']), 'constructor')).toMatch(/^#/);
	});
});

describe('categoryColor', () => {
	const colors = { transport: '#123456' };

	it('reads the member’s own map first', () => {
		expect(categoryColor(colors, 'Transport')).toBe('#123456');
		// The app folds a typed « TRANSPORT » onto the same category (`computeNameKey`).
		expect(categoryColor(colors, 'TRANSPORT')).toBe('#123456');
	});

	it('is neutral for the uncategorized bucket and a blank name', () => {
		expect(categoryColor(colors, UNCLASSIFIED_CATEGORY)).toBe(CATEGORY_PALETTE_OTHERS);
		expect(categoryColor(colors, '')).toBe(CATEGORY_PALETTE_OTHERS);
	});

	// A name typed on a transaction can have no category row.
	it('gives a name outside the map a stable palette colour', () => {
		expect(CATEGORY_PALETTE).toContain(categoryColor(colors, 'Loisirs'));
		expect(categoryColor(colors, 'Loisirs')).toBe(categoryColor({}, 'Loisirs'));
	});
});

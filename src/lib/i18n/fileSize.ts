const UNITS = [
	{ unit: 'gigabyte', bytes: 1_000_000_000, decimals: 1 },
	{ unit: 'megabyte', bytes: 1_000_000, decimals: 1 },
	{ unit: 'kilobyte', bytes: 1000, decimals: 0 }
] as const;

/**
 * A file's size in the largest unit it reaches, never under 1 kB: « 1,2 Mo ». `rough` is for a size
 * said to be about right, which has no use for a tenth of a megabyte.
 */
export function fileSizeText(bytes: number, locale: string, rough = false): string {
	const { unit, bytes: one, decimals } = UNITS.find((u) => bytes >= u.bytes) ?? UNITS[2];
	return new Intl.NumberFormat(locale, {
		style: 'unit',
		unit,
		maximumFractionDigits: rough && unit === 'megabyte' ? 0 : decimals
	}).format(Math.max(1, bytes / one));
}

import dark from '../../../../static/brand/logo-dark.svg?raw';

/**
 * The logo's own file, as paths for a PDF. It is generated (`npm run brand:build`), so its shape is
 * known: a box, groups moved and scaled, filled paths.
 */
interface BrandLogo {
	width: number;
	height: number;
	paths: { d: string; fill: string; x: number; y: number; scale: number }[];
}

function read(svg: string): BrandLogo {
	const [left, top, width, height] = svg
		.match(/viewBox="([^"]+)"/)![1]
		.split(' ')
		.map(Number);
	let group = { x: 0, y: 0, scale: 1 };
	const paths: BrandLogo['paths'] = [];
	for (const [tag] of svg.matchAll(/<\/?(?:g|path)\b[^>]*>/g)) {
		const [x = 0, y = 0] = (tag.match(/translate\(([^)]+)\)/)?.[1].split(' ') ?? []).map(Number);
		if (tag.startsWith('</g')) group = { x: 0, y: 0, scale: 1 };
		else if (tag.startsWith('<g'))
			group = { x, y, scale: Number(tag.match(/scale\(([^)]+)\)/)?.[1] ?? 1) };
		else
			paths.push({
				d: tag.match(/ d="([^"]+)"/)![1],
				fill: tag.match(/fill="([^"]+)"/)![1],
				x: group.x + x - left,
				y: group.y + y - top,
				scale: group.scale
			});
	}
	return { width, height, paths };
}

export const BRAND_LOGO = read(dark);

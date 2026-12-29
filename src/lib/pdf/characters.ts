import { charactersOfDrawn } from './drawnFont';
import characters from './fonts/characters.json';
import type { PdfFace, PdfLook } from './style';

export const USES = ['text', 'strong', 'title'] as const;
export type Use = (typeof USES)[number];
export type Faces = Pick<PdfLook, 'face' | 'titleFace' | 'font'>;

export const faceOf = ({ face, titleFace }: Faces, use: Use): PdfFace =>
	use === 'title' ? titleFace : face;

/** Written with the fonts by `npm run fonts:build`. */
const covered = Object.fromEntries(
	Object.entries(characters).map(([face, ranges]) => [
		face,
		new Set(
			ranges.flatMap(([first, last]) =>
				Array.from({ length: last - first + 1 }, (_, index) => first + index)
			)
		)
	])
) as Record<Exclude<PdfFace, 'own'>, Set<number>>;

/** The characters the font of a use can draw. */
export function charactersOf(look: Faces, use: Use): ReadonlySet<number> {
	const face = faceOf(look, use);
	if (face !== 'own') return covered[face];
	return look.font ? charactersOfDrawn(look.font) : covered.budgetpilot;
}

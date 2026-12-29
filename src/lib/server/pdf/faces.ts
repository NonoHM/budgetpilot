import { charactersOfDrawn, writeTrueType } from '$lib/pdf/drawnFont';
import type { PdfFace, PdfLook } from '$lib/pdf/style';
import characters from '$lib/pdf/fonts/characters.json';

/** One file per face and use, read only when a PDF is set in it: together they are 1.3 MB. */
const files = import.meta.glob<string>('/src/lib/pdf/fonts/*.ttf', {
	query: '?inline',
	import: 'default'
});

export const USES = ['text', 'strong', 'title'] as const;
export type Use = (typeof USES)[number];
type Faces = Pick<PdfLook, 'face' | 'titleFace' | 'font'>;

const faceOf = ({ face, titleFace }: Faces, use: Use): PdfFace =>
	use === 'title' ? titleFace : face;

export async function readFaces(look: Faces): Promise<Record<Use, Uint8Array>> {
	const [text, strong, title] = await Promise.all(
		USES.map(async (use) => {
			const face = faceOf(look, use);
			if (face === 'own' && look.font)
				return writeTrueType(look.font, use === 'text' ? 'regular' : 'bold');
			const file = await files[`/src/lib/pdf/fonts/${face}-${use}.ttf`]();
			return Buffer.from(file.slice(file.indexOf(',') + 1), 'base64');
		})
	);
	return { text, strong, title };
}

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

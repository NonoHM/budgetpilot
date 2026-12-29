import { faceOf, USES, type Faces, type Use } from '$lib/pdf/characters';
import { writeTrueType } from '$lib/pdf/drawnFont';

/** One file per face and use, read only when a PDF is set in it: together they are 1.3 MB. */
const files = import.meta.glob<string>('/src/lib/pdf/fonts/*.ttf', {
	query: '?inline',
	import: 'default'
});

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

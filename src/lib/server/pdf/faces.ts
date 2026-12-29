import type { PdfFace } from '$lib/pdf/style';

/** One file per face and use, read only when a PDF is set in it: together they are 900 KB. */
const files = import.meta.glob<string>('/src/lib/pdf/fonts/*.ttf', {
	query: '?inline',
	import: 'default'
});

export const USES = ['text', 'strong', 'title'] as const;
export type Use = (typeof USES)[number];

export async function readFace(face: PdfFace): Promise<Record<Use, Buffer>> {
	const [text, strong, title] = await Promise.all(
		USES.map(async (use) => {
			const file = await files[`/src/lib/pdf/fonts/${face}-${use}.ttf`]();
			return Buffer.from(file.slice(file.indexOf(',') + 1), 'base64');
		})
	);
	return { text, strong, title };
}

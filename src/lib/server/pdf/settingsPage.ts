import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { readPdfStyle, type PdfLook, type PdfStyle } from '$lib/pdf/style';
import { readPdfStyles, resetPdfStyle, savePdfStyle, type PdfStyleOwner } from './style';

/** What the editor shows, the same for a member and for the administrator. */
export async function loadPdfStyle(owner: PdfStyleOwner) {
	const { look, start, own, instance } = await readPdfStyles(owner);
	const { font: _, ...options } = start;
	return {
		start: { ...options, logo: 'default' } satisfies PdfStyle as PdfStyle,
		startLogo: address(start.logo),
		startFont: base64(instance?.font),
		// In the faces the file is set in: the font a member relied on may be gone.
		chosen: own && { ...own.style, face: look.face, titleFace: look.titleFace },
		ownLogo: address(own?.logoPng ?? null),
		ownFont: base64(own?.font)
	};
}

const base64 = (file: Uint8Array | null | undefined) =>
	file ? Buffer.from(file).toString('base64') : null;

/** Its files travel in the page: a megabyte at most, and no address of their own to guard. */
const address = (logo: PdfLook['logo']) =>
	logo instanceof Uint8Array ? `data:image/png;base64,${base64(logo)}` : logo;

/** The whole look in one field, so an option added later is not another field to read. */
function parsed(field: FormDataEntryValue | null): unknown {
	try {
		return typeof field === 'string' ? JSON.parse(field) : null;
	} catch {
		return null;
	}
}

/**
 * `ownerOf` refuses whoever may not write it, `judge` asks again once the files are here, which can be
 * minutes later, and `done` runs after each change.
 */
export function pdfStyleActions(
	ownerOf: (locals: App.Locals) => PdfStyleOwner,
	{
		judge,
		done
	}: {
		judge?: (locals: App.Locals) => Promise<void>;
		done?: (locals: App.Locals) => void;
	} = {}
) {
	return {
		save: async ({ locals, request }) => {
			const owner = ownerOf(locals);
			const form = await request.formData();
			const style = readPdfStyle(parsed(form.get('style')));
			if (!style) return fail(400, { pdfStyleError: m.pdf_style_error() });
			const files: Parameters<typeof savePdfStyle>[2] = {};
			for (const [name, field] of [
				['logoPng', form.get('logo')],
				['font', form.get('font')]
			] as const)
				if (field instanceof File) files[name] = new Uint8Array(await field.arrayBuffer());
			await judge?.(locals);
			if (!(await savePdfStyle(owner, style, files)))
				return fail(400, {
					pdfStyleError: files.font ? m.pdf_style_font_error() : m.pdf_style_logo_error()
				});
			done?.(locals);
		},
		reset: async ({ locals }) => {
			await resetPdfStyle(ownerOf(locals));
			done?.(locals);
		}
	} satisfies Actions;
}

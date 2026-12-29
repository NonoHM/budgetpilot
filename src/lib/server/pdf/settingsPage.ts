import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { readPdfStyle, type PdfStyle } from '$lib/pdf/style';
import {
	readPdfStyles,
	resetPdfStyle,
	savePdfLogo,
	savePdfStyle,
	type PdfLook,
	type PdfStyleOwner
} from './style';

/** What the editor shows, the same for a member and for the administrator. */
export async function loadPdfStyle(owner: PdfStyleOwner) {
	const { start, own } = await readPdfStyles(owner);
	const { logo, ...base } = start;
	const chosen: PdfStyle | null = own && {
		face: own.face,
		ground: own.ground,
		motif: own.motif,
		accent: own.accent,
		logo: own.logo,
		totals: own.totals,
		categories: own.categories
	};
	return {
		start: { ...base, logo: 'default' } satisfies PdfStyle as PdfStyle,
		startLogo: address(logo),
		chosen,
		ownLogo: own?.logoPng ? address(own.logoPng) : null
	};
}

/** Its pictures travel in the page: half a megabyte at most, and no address of their own to guard. */
const address = (logo: PdfLook['logo']) =>
	logo instanceof Uint8Array
		? `data:image/png;base64,${Buffer.from(logo).toString('base64')}`
		: logo;

/** `ownerOf` refuses whoever may not write it, and `done` runs after each change. */
export function pdfStyleActions(
	ownerOf: (locals: App.Locals) => PdfStyleOwner,
	done: (locals: App.Locals) => void = () => {}
) {
	return {
		save: async ({ locals, request }) => {
			const owner = ownerOf(locals);
			const form = await request.formData();
			const style = readPdfStyle({
				face: form.get('face'),
				ground: form.get('ground'),
				motif: form.get('motif'),
				accent: form.get('accent'),
				logo: form.get('logo'),
				totals: form.has('totals'),
				categories: form.has('categories')
			});
			if (!style) return fail(400, { pdfStyleError: m.pdf_style_error() });
			await savePdfStyle(owner, style);
			done(locals);
		},
		logo: async ({ locals, request }) => {
			const owner = ownerOf(locals);
			const file = (await request.formData()).get('logo');
			const saved =
				file instanceof File &&
				(await savePdfLogo(owner, new Uint8Array(await file.arrayBuffer())));
			if (!saved) return fail(400, { pdfStyleError: m.pdf_style_logo_error() });
			done(locals);
		},
		reset: async ({ locals }) => {
			await resetPdfStyle(ownerOf(locals));
			done(locals);
		}
	} satisfies Actions;
}

import { MAX_LOGO_BYTES, MAX_LOGO_PIXELS } from './style';

/** A phone's photo fits; nothing larger is worth decoding for a logo. */
const MAX_PICKED_BYTES = 20 * 1024 * 1024;

/**
 * Any picture the browser can show, as the plain PNG the server takes: small enough, its
 * metadata gone. Null when the browser cannot read it. An SVG becomes pixels here, so none is ever
 * stored or served.
 */
export async function logoFromFile(file: File): Promise<Blob | null> {
	if (file.size > MAX_PICKED_BYTES) return null;
	try {
		const image = new Image();
		// The content policy refuses `blob:` pictures.
		image.src = await dataUrl(file);
		await image.decode();
		return await redraw(image);
	} catch {
		return null;
	}
}

export const dataUrl = (file: Blob) =>
	new Promise<string>((done, failed) => {
		const reader = new FileReader();
		reader.onload = () => done(String(reader.result));
		reader.onerror = () => failed(reader.error);
		reader.readAsDataURL(file);
	});

async function redraw(image: HTMLImageElement): Promise<Blob | null> {
	// An SVG with no size of its own reads 0 in some browsers.
	const given = { width: image.naturalWidth || 512, height: image.naturalHeight || 512 };
	let fit = Math.min(1, MAX_LOGO_PIXELS.width / given.width, MAX_LOGO_PIXELS.height / given.height);
	// A photo weighs more than a drawing: smaller until it fits, five times at most.
	for (let turn = 0; turn < 5; turn++, fit *= 0.7) {
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(given.width * fit));
		canvas.height = Math.max(1, Math.round(given.height * fit));
		const context = canvas.getContext('2d');
		if (!context) return null;
		context.imageSmoothingQuality = 'high';
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
		if (!png) return null;
		if (png.size <= MAX_LOGO_BYTES) return png;
	}
	return null;
}

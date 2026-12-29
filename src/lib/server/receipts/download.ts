import { RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import type { readReceipt } from './service';

type Receipt = NonNullable<Awaited<ReturnType<typeof readReceipt>>>;

/**
 * A receipt, as a download and never as a page (#1459): the type is the one its bytes were
 * recognised as, the browser is told not to guess another, and a file opened anyway runs nothing.
 * An `<img>` still draws it: a picture inside a page ignores `Content-Disposition`.
 */
export function receiptDownload(
	{ fileName, format }: Pick<Receipt, 'fileName' | 'format'>,
	file: NonNullable<Receipt['file']>
): Response {
	return new Response(file.stream, {
		headers: {
			'Content-Type': RECEIPT_FORMATS[format].mediaType,
			'Content-Length': String(file.size),
			'Content-Disposition': attachmentNamed(fileName),
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "default-src 'none'; sandbox",
			'Cross-Origin-Resource-Policy': 'same-origin'
		}
	});
}

/** RFC 6266: the plain form for old clients, the encoded one for a name with accents. */
function attachmentNamed(name: string): string {
	const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
	const encoded = encodeURIComponent(name).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

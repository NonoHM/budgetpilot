import { error } from '@sveltejs/kit';
import { RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { readReceipt } from '$lib/server/receipts/service';
import { normalizeId } from '$lib/server/transactions/where';
import type { RequestHandler } from './$types';

/**
 * A receipt, as a download and never as a page (#1459): the type is the one its bytes were
 * recognised as, the browser is told not to guess another, and a file opened anyway runs nothing.
 * An `<img>` still draws it: a picture inside a page ignores `Content-Disposition`.
 */
export const GET: RequestHandler = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	const id = normalizeId(params.id);
	const receipt = id ? await readReceipt(user.id, id) : null;
	if (!receipt) {
		logReferenceRefused(user.id, 'receipt');
		error(404);
	}
	// authz-exempt: the member's own receipt, whose file a restore has not brought back yet
	if (!receipt.file) error(404);

	return new Response(receipt.file.stream, {
		headers: {
			'Content-Type': RECEIPT_FORMATS[receipt.format].mediaType,
			'Content-Length': String(receipt.file.size),
			'Content-Disposition': attachmentNamed(receipt.fileName),
			'X-Content-Type-Options': 'nosniff',
			'Content-Security-Policy': "default-src 'none'; sandbox",
			'Cross-Origin-Resource-Policy': 'same-origin'
		}
	});
};

/** RFC 6266: the plain form for old clients, the encoded one for a name with accents. */
function attachmentNamed(name: string): string {
	const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
	const encoded = encodeURIComponent(name).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

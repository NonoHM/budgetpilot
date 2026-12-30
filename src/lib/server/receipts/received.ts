import { isUploadedFile } from '$lib/server/uploadedFile';
import { receiptMaxBytes } from './quota';

/** The file of a receipt form, or why there is none to take. */
export async function readReceiptFile(
	form: FormData
): Promise<{ name: string; bytes: Uint8Array } | { reason: 'damaged' | 'too-large' }> {
	const file = form.get('receipt');
	if (!isUploadedFile(file)) return { reason: 'damaged' };
	// Before the file is copied in memory a second time.
	if (file.size > receiptMaxBytes()) return { reason: 'too-large' };
	return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

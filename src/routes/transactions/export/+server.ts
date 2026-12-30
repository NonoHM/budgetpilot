import { requireUser } from '$lib/server/auth';
import { parseExportFormat } from '$lib/domain/exportFormats';
import { parsePhotoTarget, PHOTOS_PARAM } from '$lib/domain/receipts/photoFormats';
import { RECEIPTS_PARAM } from '$lib/export/address';
import { countExport } from '$lib/server/export/limit';
import { EXPORT_WRITERS } from '$lib/server/export/formats';
import { receiptsInScope, refuseTooManyReceipts, withReceipts } from '$lib/server/export/receipts';
import { exportScope } from '$lib/server/export/scope';
import { logSensitiveRead } from '$lib/server/logging/data';
import { zipStream } from '$lib/zip/stream';
import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const { locals, url } = event;
	const user = requireUser(locals.user);
	const format = parseExportFormat(url.searchParams.get('format'));
	if (!format) error(400, m.export_error_format());
	const scope = await exportScope(user.id, url);

	await countExport(user.id, event);

	const photos = parsePhotoTarget(url.searchParams.get(PHOTOS_PARAM));
	const asked = url.searchParams.get(RECEIPTS_PARAM) === '1';
	const found = asked ? await receiptsInScope(user.id, scope) : null;
	if (found) refuseTooManyReceipts(found);

	const { logged, write, contentType, extension } = EXPORT_WRITERS[format];
	const written = await write(user.id, scope);
	const name = `budgetpilot-transactions-${new Date().toISOString().slice(0, 10)}`;
	logSensitiveRead(user.id, logged, written.transactions, found?.count);

	const answer = (body: BodyInit, type: string, end: string) =>
		new Response(body, {
			headers: {
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="${name}.${end}"`
			}
		});
	if (written.body !== undefined && !found?.count)
		return answer(written.body, contentType, extension);
	const own =
		written.files !== undefined
			? written.files
			: [
					{
						name: `${name}.${extension}`,
						bytes: new Response(written.body).body!,
						compress: true
					}
				];
	const files = found?.count ? withReceipts(user.id, own, found, photos) : own;
	return answer(zipStream(files), 'application/zip', 'zip');
};

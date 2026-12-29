import { requireUser } from '$lib/server/auth';
import { parseExportFormat } from '$lib/domain/exportFormats';
import { countExport } from '$lib/server/export/limit';
import { EXPORT_WRITERS } from '$lib/server/export/formats';
import { exportScope } from '$lib/server/export/scope';
import { logSensitiveRead } from '$lib/server/logging/data';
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

	const { logged, write, ...single } = EXPORT_WRITERS[format];
	const { body, transactions, archive } = await write(user.id, scope);
	const { contentType, extension } = archive
		? { contentType: 'application/zip', extension: 'zip' }
		: single;
	const dateStamp = new Date().toISOString().slice(0, 10);
	logSensitiveRead(user.id, logged, transactions);

	return new Response(body, {
		headers: {
			'Content-Type': contentType,
			'Content-Disposition': `attachment; filename="budgetpilot-transactions-${dateStamp}.${extension}"`
		}
	});
};

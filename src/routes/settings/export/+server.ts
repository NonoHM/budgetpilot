import { requireUser } from '$lib/server/auth';
import { backupArchive } from '$lib/server/backup/archive';
import { buildBackupExport } from '$lib/server/backup/export';
import { countExport } from '$lib/server/export/limit';
import type { RequestHandler } from './$types';
import { logSensitiveRead } from '$lib/server/logging/data';
import { archivedReceiptFiles } from '$lib/server/receipts/backup';

export const GET: RequestHandler = async (event) => {
	const user = requireUser(event.locals.user);
	await countExport(user.id, event);

	const backup = await buildBackupExport(user.id);
	const dateStamp = new Date().toISOString().slice(0, 10);
	logSensitiveRead(user.id, 'backup', backup.transactions.length);

	const json = JSON.stringify(backup, null, 2);
	const answer = (body: BodyInit, type: string, extension: string) =>
		new Response(body, {
			headers: {
				'Content-Type': type,
				'Content-Disposition': `attachment; filename="budgetpilot-backup-${dateStamp}.${extension}"`
			}
		});
	// The plain file for a member without receipts, so a script that reads it keeps working.
	if (backup.receipts.length === 0) return answer(json, 'application/json', 'json');
	return answer(
		backupArchive(json, archivedReceiptFiles(user.id, backup.receipts)),
		'application/zip',
		'zip'
	);
};

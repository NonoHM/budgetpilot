/**
 * A backup with receipts is a zip: the usual JSON file, and each receipt beside it (#1459). It is
 * opened in the member's BROWSER, which sends the JSON and then the receipts one by one, so no
 * upload is larger than one receipt and the server never unpacks an archive.
 */

import { readZipEntry, zipEntries } from '../../zip/read';

export const BACKUP_JSON_NAME = 'budgetpilot-backup.json';
export const RECEIPTS_FOLDER = 'receipts';

export type ArchivedReceipt = { size: number; read: () => Promise<Blob> };
export type BackupArchive = { json: Blob; receipts: ArchivedReceipt[] };

/** Null when the file is not a backup archive. */
export async function readBackupArchive(file: Blob): Promise<BackupArchive | null> {
	const entries = await zipEntries(file);
	if (!entries) return null;
	// A folder of its own around the files is what unpacking and zipping again adds; `__MACOSX` and
	// dotfiles are what a Mac adds beside them.
	const ours = entries
		.map((entry) => ({ entry, path: entry.name.split('/') }))
		.filter(({ path }) => path[0] !== '__MACOSX' && !path[path.length - 1].startsWith('.'));
	const json = ours.find(({ path }) => path[path.length - 1] === BACKUP_JSON_NAME);
	if (!json) return null;
	try {
		return {
			json: await readZipEntry(file, json.entry),
			receipts: ours
				.filter(({ entry, path }) => path[path.length - 2] === RECEIPTS_FOLDER && entry.size > 0)
				.map(({ entry }) => ({ size: entry.size, read: () => readZipEntry(file, entry) }))
		};
	} catch {
		return null;
	}
}

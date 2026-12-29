import { BACKUP_JSON_NAME } from '$lib/domain/receipts/archive';
import { zipStream, type ArchiveFile } from '$lib/server/zip/stream';

/** The export as a zip, for a member who has receipts (#1459): the usual JSON, then each receipt. */
export function backupArchive(
	json: string,
	files: AsyncIterable<ArchiveFile>
): ReadableStream<Uint8Array> {
	return zipStream(
		(async function* () {
			yield { name: BACKUP_JSON_NAME, bytes: new TextEncoder().encode(json) };
			yield* files;
		})()
	);
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { detectReceiptFormat } from '$lib/domain/receipts/file';
import { convertPhotos } from './exportPhotos';

/** The photos of an export turned into one format, in the browser (#1848). */

async function picture(type: string) {
	const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 });
	const ink = canvas.getContext('2d')!;
	ink.fillStyle = '#e8c070';
	ink.fillRect(0, 0, 300, 200);
	const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), type));
	return new Uint8Array(await blob.arrayBuffer());
}
const pdf = strToU8('%PDF-1.7');
const heic = strToU8('....ftypheic');
async function archive(over: Record<string, Uint8Array> = {}) {
	const files = {
		'budgetpilot-transactions.csv': [strToU8('date;'.repeat(200)), { level: 6 }],
		'Justificatifs/2026-07-01 Été.webp': await picture('image/webp'),
		'Justificatifs/2026-07-02 Shop.png': await picture('image/png'),
		'Justificatifs/2026-07-03 v1.2.jpg': await picture('image/jpeg'),
		'Justificatifs/2026-07-04 Bill.pdf': pdf,
		'Justificatifs/2026-07-05 Mac.heic': heic,
		...over,
		'Justificatifs.xlsx': strToU8('list')
	} as Parameters<typeof zipSync>[0];
	return { files, zip: new Blob([zipSync(files, { level: 0 })]) };
}
const opened = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()));
const never = new AbortController().signal;
const run = (zip: Blob, target: 'jpeg' | 'webp', signal = never, onProgress = vi.fn()) =>
	convertPhotos(zip, target, signal, onProgress);

afterEach(() => vi.restoreAllMocks());

describe('convertPhotos', () => {
	it('turns every photo into the format, renames it, and leaves the rest byte for byte', async () => {
		const { files, zip } = await archive();
		const seen = vi.fn();
		const after = await opened((await run(zip, 'jpeg', never, seen))!);
		expect(Object.keys(after)).toEqual([
			'budgetpilot-transactions.csv',
			'Justificatifs/2026-07-01 Été.jpg',
			'Justificatifs/2026-07-02 Shop.jpg',
			'Justificatifs/2026-07-03 v1.2.jpg',
			'Justificatifs/2026-07-04 Bill.pdf',
			'Justificatifs/2026-07-05 Mac.heic',
			'Justificatifs.xlsx'
		]);
		expect(strFromU8(after['budgetpilot-transactions.csv'])).toBe('date;'.repeat(200));
		for (const name of Object.keys(after).filter((one) => one.endsWith('.jpg')))
			expect(detectReceiptFormat(after[name])).toBe('jpeg');
		// Already in that format: not encoded a second time.
		for (const kept of ['03 v1.2.jpg', '04 Bill.pdf', '05 Mac.heic'])
			expect(after[`Justificatifs/2026-07-${kept}`]).toEqual(
				files[`Justificatifs/2026-07-${kept}`]
			);
		expect(seen.mock.calls).toEqual([
			[0, 2],
			[1, 2],
			[2, 2]
		]);
	});

	it('encodes a JPEG as WebP when that is the format', async () => {
		const after = await opened((await run((await archive()).zip, 'webp'))!);
		expect(detectReceiptFormat(after['Justificatifs/2026-07-03 v1.2.webp'])).toBe('webp');
	});

	it('hands back the very file when it holds no photo to turn', async () => {
		const plain = new Blob(['date;libelle']);
		expect(await run(plain, 'jpeg')).toBe(plain);
		const workbook = new Blob([zipSync({ 'xl/sheet.xml': strToU8('<a/>') })]);
		expect(await run(workbook, 'jpeg')).toBe(workbook);
	});

	it('gives nothing when one photo cannot be read, since the list names it converted', async () => {
		const { zip } = await archive({ 'Justificatifs/broken.webp': strToU8('RIFF') });
		expect(await run(zip, 'jpeg')).toBeNull();
	});

	it('stops at the next photo once nobody waits for it', async () => {
		const stop = new AbortController();
		const seen = vi.fn((done: number) => {
			if (done === 1) stop.abort();
		});
		await expect(run((await archive()).zip, 'jpeg', stop.signal, seen)).rejects.toThrow();
		expect(seen).toHaveBeenCalledTimes(2);
	});
});

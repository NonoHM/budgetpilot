import {
	DEFAULT_PDF_STYLE,
	storedPdfStyle,
	type PdfFace,
	type PdfLook,
	type PdfStyle
} from '$lib/pdf/style';
import { readDrawnFont } from '$lib/pdf/drawnFont';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { cleanLogo } from './logo';

/**
 * Whose look: a member's own, or the one everyone starts from. The caller has checked that the
 * instance's is written by an administrator.
 */
export type PdfStyleOwner = { userId: string } | 'instance';

const INSTANCE = 'instance';
const whereOf = (owner: PdfStyleOwner) =>
	owner === 'instance' ? { id: INSTANCE } : { userId: owner.userId };

/** The files a member brought, in the only form they are kept in. */
export interface PdfFiles {
	logoPng: Uint8Array<ArrayBuffer> | null;
	/** `drawnFont.ts`. */
	font: Uint8Array<ArrayBuffer> | null;
}
export interface StoredPdfStyle extends PdfFiles {
	style: PdfStyle;
}

/** Null when nothing was chosen. */
async function readRow(owner: PdfStyleOwner): Promise<StoredPdfStyle | null> {
	const row = await prisma.pdfStyle.findUnique({
		where: whereOf(owner),
		select: { style: true, logoPng: true, font: true }
	});
	return (
		row && {
			style: storedPdfStyle(row.style),
			logoPng: row.logoPng && new Uint8Array(row.logoPng),
			font: row.font && new Uint8Array(row.font)
		}
	);
}

/** `under`: what a « default » logo and a face with no font of one's own are taken from. */
function lookOf({ style, logoPng, font }: StoredPdfStyle, under: Pick<PdfLook, 'logo' | 'font'>) {
	const drawn = (font && readDrawnFont(font)) ?? under.font;
	const faceOf = (face: PdfFace) => (face === 'own' && !drawn ? DEFAULT_PDF_STYLE.face : face);
	return {
		...style,
		face: faceOf(style.face),
		titleFace: faceOf(style.titleFace),
		font: drawn,
		logo: style.logo === 'none' ? null : (style.logo === 'own' && logoPng) || under.logo
	} satisfies PdfLook as PdfLook;
}

const NOTHING = { logoPng: null, font: null };

/** The look in force, the one that is under it, and what this owner chose. */
export async function readPdfStyles(owner: PdfStyleOwner) {
	const [own, instance] = await Promise.all([
		readRow(owner),
		owner === 'instance' ? null : readRow('instance')
	]);
	const start = lookOf(instance ?? { style: DEFAULT_PDF_STYLE, ...NOTHING }, {
		logo: 'budgetpilot',
		font: null
	});
	return { look: own ? lookOf(own, start) : start, start, own, instance };
}

/**
 * The whole look, and the files that came with it: one that is left out stays as it was. False, with
 * nothing written, when this app cannot draw one of them.
 */
export async function savePdfStyle(
	owner: PdfStyleOwner,
	style: PdfStyle,
	given: Partial<Record<keyof PdfFiles, Uint8Array>> = {}
): Promise<boolean> {
	const files = cleanPdfFiles(given);
	if (Object.values(files).includes(null)) return false;
	const data = { style: JSON.stringify(style), ...files };
	const create =
		owner === 'instance'
			? { ...data, id: INSTANCE }
			: { ...data, id: crypto.randomUUID(), userId: owner.userId };
	await withConcurrentWriteRetry(() =>
		prisma.pdfStyle.upsert({ where: whereOf(owner), create, update: data })
	);
	return true;
}

/** The one door of a file, uploaded or restored: null for one this app cannot draw. */
export function cleanPdfFiles(
	given: Partial<Record<keyof PdfFiles, Uint8Array | null>>
): Partial<PdfFiles> {
	const files: Partial<PdfFiles> = {};
	if (given.logoPng) files.logoPng = cleanLogo(given.logoPng);
	if (given.font) files.font = readDrawnFont(given.font) && new Uint8Array(given.font);
	return files;
}

/** Back to the look everyone starts from. The files go with it. */
export async function resetPdfStyle(owner: PdfStyleOwner): Promise<void> {
	await prisma.pdfStyle.deleteMany({ where: whereOf(owner) });
}

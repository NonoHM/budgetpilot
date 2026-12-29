import { DEFAULT_PDF_STYLE, readPdfStyle, type PdfStyle as Style } from '$lib/pdf/style';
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

const SELECT = {
	face: true,
	ground: true,
	motif: true,
	accent: true,
	logo: true,
	totals: true,
	categories: true,
	logoPng: true
} as const;

export interface StoredPdfStyle extends Style {
	logoPng: Uint8Array<ArrayBuffer> | null;
}

/** Null when nothing was chosen, or when an older version chose what this one no longer offers. */
async function readRow(owner: PdfStyleOwner): Promise<StoredPdfStyle | null> {
	const row = await prisma.pdfStyle.findUnique({ where: whereOf(owner), select: SELECT });
	const style = row && readPdfStyle(row);
	return style && { ...style, logoPng: row.logoPng && new Uint8Array(row.logoPng) };
}

/** What a PDF of this member is drawn with. `logo` is null for none, a PNG, or BudgetPilot's own. */
export interface PdfLook extends Omit<Style, 'logo'> {
	logo: Uint8Array<ArrayBuffer> | 'budgetpilot' | null;
}

const logoOf = (style: StoredPdfStyle | null, fallback: PdfLook['logo']): PdfLook['logo'] => {
	if (style?.logo === 'none') return null;
	return style?.logo === 'own' && style.logoPng ? style.logoPng : fallback;
};

/** The look in force, the one that is under it, and what this owner chose. */
export async function readPdfStyles(owner: PdfStyleOwner) {
	const [own, instance] = await Promise.all([
		readRow(owner),
		owner === 'instance' ? null : readRow('instance')
	]);
	const {
		logo: _own,
		logoPng: _png,
		...base
	} = instance ?? { ...DEFAULT_PDF_STYLE, logoPng: null };
	const start: PdfLook = { ...base, logo: logoOf(instance, 'budgetpilot') };
	const look: PdfLook = own
		? {
				face: own.face,
				ground: own.ground,
				motif: own.motif,
				accent: own.accent,
				totals: own.totals,
				categories: own.categories,
				logo: logoOf(own, start.logo)
			}
		: start;
	return { look, start, own };
}

export async function savePdfStyle(owner: PdfStyleOwner, style: Style): Promise<void> {
	await write(owner, style, {});
}

/** Stores the logo and turns it on. False when the file is not one this app can draw. */
export async function savePdfLogo(owner: PdfStyleOwner, given: Uint8Array): Promise<boolean> {
	const logoPng = cleanLogo(given);
	if (!logoPng) return false;
	const { look } = await readPdfStyles(owner);
	await write(owner, { ...look, logo: 'own' }, { logoPng });
	return true;
}

/** Back to the look everyone starts from. The logo goes with it. */
export async function resetPdfStyle(owner: PdfStyleOwner): Promise<void> {
	await prisma.pdfStyle.deleteMany({ where: whereOf(owner) });
}

async function write(
	owner: PdfStyleOwner,
	{ face, ground, motif, accent, logo, totals, categories }: Style,
	png: { logoPng?: Uint8Array<ArrayBuffer> }
): Promise<void> {
	const data = { face, ground, motif, accent, logo, totals, categories, ...png };
	const create =
		owner === 'instance'
			? { ...data, id: INSTANCE }
			: { ...data, id: crypto.randomUUID(), userId: owner.userId };
	await withConcurrentWriteRetry(() =>
		prisma.pdfStyle.upsert({ where: whereOf(owner), create, update: data })
	);
}

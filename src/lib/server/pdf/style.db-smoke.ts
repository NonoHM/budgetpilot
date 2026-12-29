import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PDF_STYLE, type PdfStyle } from '$lib/pdf/style';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions } from '../../../routes/settings/pdf/+page.server';
import { png } from '$lib/testing/png';
import { readPdfStyles, resetPdfStyle, savePdfLogo, savePdfStyle } from './style';

/**
 * #1722, against a real engine: whose look a PDF is drawn with, that no member reads or changes
 * another's, and that the logo comes back byte for byte from each engine and from a backup.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database, never dev.db.'
	);
}

const MINE: PdfStyle = {
	face: 'serif',
	ground: 'paper',
	motif: 'weave',
	accent: '#8b5cf6',
	logo: 'none',
	totals: false,
	categories: true
};
const LOGO = png({ width: 7, height: 3 });
const OTHER_LOGO = png({ width: 5, height: 5 });
const { logo: _, ...PLAIN } = DEFAULT_PDF_STYLE;

const created: string[] = [];
async function member() {
	const { id } = await prisma.user.create({
		data: { email: `pdf-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'not-a-hash' }
	});
	created.push(id);
	return { userId: id };
}
const lookOf = async (owner: { userId: string } | 'instance') => (await readPdfStyles(owner)).look;

beforeEach(() => resetPdfStyle('instance'));
afterAll(async () => {
	await resetPdfStyle('instance');
	await prisma.user.deleteMany({ where: { id: { in: created } } });
	await prisma.$disconnect();
});

describe('the look of a PDF', () => {
	it('is BudgetPilot’s, then the administrator’s, then the member’s own, and goes back', async () => {
		const a = await member();
		expect(await lookOf(a)).toEqual({ ...PLAIN, logo: 'budgetpilot' });

		await savePdfStyle('instance', { ...DEFAULT_PDF_STYLE, face: 'mono' });
		expect(await savePdfLogo('instance', LOGO)).toBe(true);
		expect(await lookOf(a)).toEqual({ ...PLAIN, face: 'mono', logo: LOGO });

		await savePdfStyle(a, MINE);
		expect(await lookOf(a)).toEqual({ ...MINE, logo: null });

		await resetPdfStyle(a);
		expect(await lookOf(a)).toEqual({ ...PLAIN, face: 'mono', logo: LOGO });
	});

	it('keeps each member’s own, and the instance’s, out of the others', async () => {
		const [a, b] = [await member(), await member()];
		await savePdfStyle(b, MINE);
		await savePdfLogo(b, OTHER_LOGO);
		await savePdfStyle(a, DEFAULT_PDF_STYLE);
		await savePdfLogo(a, LOGO);
		await resetPdfStyle(a);
		expect(await lookOf(b)).toEqual({ ...MINE, logo: OTHER_LOGO });
		expect(await lookOf(a)).toEqual({ ...PLAIN, logo: 'budgetpilot' });
		expect(await lookOf('instance')).toEqual({ ...PLAIN, logo: 'budgetpilot' });
	});

	it('writes the signed-in member’s own through the page, whoever the form names', async () => {
		const [a, b] = [await member(), await member()];
		const body = new FormData();
		for (const [name, value] of Object.entries({ ...MINE, totals: 'on', categories: 'on' }))
			body.set(name, value);
		body.set('userId', b.userId);
		body.set('id', 'instance');
		const request = new Request('http://localhost/settings/pdf', { method: 'POST', body });
		await actions.save(requestEvent({ locals: { user: { id: a.userId } }, request }) as never);
		expect((await lookOf(a)).face).toBe('serif');
		expect((await lookOf(b)).face).toBe('budgetpilot');
		expect((await lookOf('instance')).face).toBe('budgetpilot');
	});

	it('keeps a logo put aside, ready to be chosen again', async () => {
		const a = await member();
		await savePdfLogo(a, LOGO);
		await savePdfStyle(a, { ...DEFAULT_PDF_STYLE, logo: 'none' });
		expect((await lookOf(a)).logo).toBeNull();
		await savePdfStyle(a, { ...DEFAULT_PDF_STYLE, logo: 'own' });
		expect((await lookOf(a)).logo).toEqual(LOGO);
	});

	it('changes nothing for a file that is not a picture it can draw', async () => {
		const a = await member();
		await savePdfLogo(a, LOGO);
		expect(await savePdfLogo(a, new TextEncoder().encode('<svg/>'))).toBe(false);
		expect((await lookOf(a)).logo).toEqual(LOGO);
	});

	it('gives the start when another version stored a look this one does not offer', async () => {
		const a = await member();
		await savePdfStyle(a, MINE);
		await prisma.pdfStyle.update({ where: a, data: { face: 'handwritten' } });
		expect(await lookOf(a)).toEqual({ ...PLAIN, logo: 'budgetpilot' });
		expect((await buildBackupExport(a.userId)).pdfStyles).toEqual([]);
	});

	it('is saved once when it is sent twice at the same time', async () => {
		const a = await member();
		await Promise.all([1, 2, 3, 4].map(() => savePdfStyle(a, MINE)));
		expect(await prisma.pdfStyle.count({ where: a })).toBe(1);
	});

	it('comes back from a backup, for the member who restores it only', async () => {
		const [a, b] = [await member(), await member()];
		await savePdfStyle(a, MINE);
		await savePdfLogo(a, LOGO);
		await savePdfStyle(b, { ...MINE, face: 'geist' });
		const file = backupExportSchema.parse(
			JSON.parse(JSON.stringify(await buildBackupExport(a.userId)))
		);
		await resetPdfStyle(a);
		await restoreBackup(a.userId, file);
		await restoreBackup(a.userId, file);
		expect(await lookOf(a)).toEqual({ ...MINE, logo: LOGO });
		expect((await lookOf(b)).face).toBe('geist');

		// A file made by hand: the picture goes through the same check as an upload.
		file.pdfStyles[0].logoPng = Buffer.from('<svg/>').toString('base64');
		await restoreBackup(a.userId, file);
		expect(await lookOf(a)).toEqual({ ...MINE, logo: 'budgetpilot' });
	});

	it('goes with the account', async () => {
		const a = await member();
		await savePdfStyle(a, MINE);
		await prisma.user.delete({ where: { id: a.userId } });
		expect(await prisma.pdfStyle.count({ where: a })).toBe(0);
	});
});

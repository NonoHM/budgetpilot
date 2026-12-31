import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { createManualTransaction } from '$lib/server/budget/dashboard';
import { saveNote } from '$lib/server/transactions/note';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET } from '../transactions/export/+server';
import { actions } from './+page.server';

/**
 * #1723: « Import a bank file, export it as OFX, import that: does it double? » Driven through the
 * real routes, since one writes the label and the other joins it back.
 */

const transaction = (day: string, amount: string, id: string, name: string, memo = '') =>
	`<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${day}<TRNAMT>${amount}<FITID>${id}<NAME>${name}` +
	`${memo && `<MEMO>${memo}`}</STMTTRN>`;

/** What a bank serves: a name cut at 32 characters and continued in the memo, and two like lines. */
const BANK_OFX =
	'OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:UTF-8\nCHARSET:NONE\n' +
	'COMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>' +
	'<CURDEF>EUR<BANKACCTFROM><BANKID>30004<ACCTID>00012345678<ACCTTYPE>CHECKING</BANKACCTFROM>' +
	'<BANKTRANLIST><DTSTART>20260601<DTEND>20260630' +
	transaction('20260602', '-4.20', 'A1', 'BOULANGERIE CAFE &amp; CO') +
	transaction('20260603', '-12.50', 'A2', 'CARTE 02/06 MARCHE DES PRODUCTEU', 'RS LYON 3EME') +
	transaction('20260603', '-2.15', 'A3', 'METRO') +
	transaction('20260603', '-2.15', 'A4', 'METRO') +
	// No space where a name has to end, and two halves alike.
	transaction('20260604', '-31.00', 'B1', 'PRLV-SEPA-ASSURANCE-HABITATION-CONTRAT-ANNUEL') +
	transaction('20260604', '-9.00', 'B2', 'VIREMENT DE PAUL MERCIER VIREMENT DE PAUL MERCIER') +
	transaction('20260615', '1850.00', 'A5', 'VIREMENT SALAIRE', 'JUIN') +
	'</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';

const BANK_CSV = [
	'date,label,amount',
	'2026-06-02,Metro,-2.15',
	'2026-06-02,Metro,-2.15',
	'2026-06-14,Prélèvement assurance habitation contrat annuel échéance de juin,-31.00'
].join('\n');

const BANK_QIF = '!Type:Bank\nD13/06/2026\nT-12.50\nPMARCHE\nMpaiement carte\n^\n';

async function freshUser(): Promise<string> {
	const { id } = await prisma.user.create({
		data: { email: `statement-reimport-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	return id;
}

async function importFile(userId: string, content: string, name: string) {
	const body = new FormData();
	body.set('csvFile', new File([content], name));
	return (await actions.default!(
		requestEvent({
			locals: { user: { id: userId } },
			request: new Request('http://localhost/import', { method: 'POST', body }),
			getClientAddress: () => `client-${userId}`
		})
	)) as {
		status?: number;
		data?: object;
		importResult?: { importedRows: number; duplicateRows: number };
	};
}

async function exportText(userId: string, format: 'ofx' | 'qif'): Promise<string> {
	const url = new URL(`http://localhost/transactions/export?format=${format}`);
	const event = requestEvent({ locals: { user: { id: userId } }, url });
	return ((await GET(event as never)) as Response).text();
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'b2'.repeat(32);
});

// #1939. Not the QIF, which carries the note: see « asks before adding one » below.
it.each([
	['releve.ofx', BANK_OFX],
	['releve.csv', BANK_CSV],
	['releve.qif', BANK_QIF]
])('keeps the note of the member, and adds nothing: %s', async (name, bankFile) => {
	const userId = await freshUser();
	await importFile(userId, bankFile, name);
	const rows = await prisma.transaction.findMany({ where: { userId }, select: { id: true } });
	for (const { id } of rows) await saveNote(userId, id, 'Pour Marie,\nà rembourser');

	const files = [
		[bankFile, name],
		[await exportText(userId, 'ofx'), 'export.ofx']
	];
	for (const [content, fileName] of files) {
		const { importResult } = await importFile(userId, content, fileName);
		expect(importResult).toMatchObject({ importedRows: 0, duplicateRows: rows.length });
	}
	expect(
		await prisma.transaction.count({ where: { userId, memberNote: 'Pour Marie,\nà rembourser' } })
	).toBe(rows.length);
});

describe('importing again what was exported', () => {
	it.each([
		['releve.ofx', BANK_OFX, 7],
		['releve.csv', BANK_CSV, 3],
		['releve.qif', BANK_QIF, 1]
	])('adds nothing when the transactions came from %s', async (name, bankFile, rows) => {
		expect.assertions(4);
		const userId = await freshUser();
		await importFile(userId, bankFile, name);
		expect(await prisma.transaction.count({ where: { userId } })).toBe(rows);

		for (const format of ['ofx', 'qif'] as const) {
			const again = await importFile(userId, await exportText(userId, format), `export.${format}`);
			expect(again.importResult).toMatchObject({ importedRows: 0, duplicateRows: rows });
		}
		expect(await prisma.transaction.count({ where: { userId } })).toBe(rows);
	});

	/**
	 * Neither format can say that a transaction was added by hand, as the CSV one does (#1183). The
	 * documentation names the CSV for coming back.
	 */
	it('adds one that was entered by hand', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, {
			date: '2026-06-14',
			label: 'Marche',
			amount: '-12.50',
			category: 'Alimentation'
		});
		const again = await importFile(userId, await exportText(userId, 'ofx'), 'export.ofx');
		expect(again.importResult).toMatchObject({ importedRows: 1, duplicateRows: 0 });
	});

	/**
	 * The import joins a QIF's payee and memo into the label, so it no longer knows the transaction. It
	 * sees a file of the same days and totals, and asks before it adds anything.
	 */
	it('asks before adding one whose note is in the QIF', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await importFile(userId, BANK_QIF, 'releve.qif');
		await prisma.transaction.updateMany({ where: { userId }, data: { notes: 'for the party' } });
		const again = await importFile(userId, await exportText(userId, 'qif'), 'export.qif');
		expect(again).toMatchObject({ status: 409, data: { collision: {} } });
	});
});

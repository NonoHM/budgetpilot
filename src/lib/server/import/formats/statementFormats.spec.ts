import { describe, expect, it } from 'vitest';
import { ImportFileError, readImportFile } from '../file';
import { parseImportRows } from '../csv';

/**
 * #300: OFX/QFX, QIF and CAMT.053 reach the SAME pipeline as a CSV. Each test goes through
 * `readImportFile` (the single door every import route uses) and then `parseImportRows` (the profile
 * the routes run), so a parser that builds the right table but a header the pipeline cannot resolve
 * fails here rather than in the browser.
 *
 * Every fixture is synthetic: holder Paul Mercier does not exist, the IBAN is the ISO 13616 example
 * shape with a valid checksum, and no value comes from a real statement (AGENTS.md).
 */

const IBAN = 'FR7630006000011234567890189';

const file = (body: string | Uint8Array, name: string) =>
	new File([body as BlobPart], name, { type: 'application/octet-stream' });

async function importOf(body: string | Uint8Array, name: string) {
	const read = await readImportFile(file(body, name));
	// As `/import` passes it: the format, not the member, says what a positive amount means.
	return { read, result: parseImportRows(read.rows, { signedByFormat: read.signedByFormat }) };
}

async function refusalOf(body: string | Uint8Array, name: string): Promise<string> {
	try {
		await readImportFile(file(body, name));
	} catch (caught) {
		if (caught instanceof ImportFileError) return caught.code;
		throw caught;
	}
	return 'accepted';
}

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261130<LANGUAGE>FRA</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<STMTRS><CURDEF>EUR
<BANKACCTFROM><BANKID>30006<BRANCHID>00001<ACCTID>12345678901<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261130
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261103<TRNAMT>-42.50<FITID>A1<NAME>BOULANGERIE DU PORT<MEMO>CB 0211</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261105120000.000[+1:CET]<TRNAMT>1500.00<FITID>A2<NAME>VIREMENT SALAIRE</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>1457.50<DTASOF>20261130</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`;

const OFX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF>
<BANKACCTFROM><BANKID>30006</BANKID><ACCTID>12345678901</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261103</DTPOSTED><TRNAMT>-42.50</TRNAMT><FITID>A1</FITID><NAME>Caf&#233; &amp; Th&#xE9;</NAME></STMTTRN></BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const QIF = `!Type:Bank
D03/11/2026
T-42.50
PBOULANGERIE DU PORT
MCB 0211
^
D25/11/2026
T1,500.00
PVIREMENT SALAIRE
^
`;

const camt = (entries: string, account = `<IBAN>${IBAN}</IBAN>`) =>
	`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
<BkToCstmrStmt><GrpHdr><MsgId>M1</MsgId><CreDtTm>2026-11-30T20:00:00</CreDtTm></GrpHdr>
<Stmt><Id>S1</Id><Acct><Id>${account}</Id><Ccy>EUR</Ccy></Acct>
${entries}
</Stmt></BkToCstmrStmt></Document>`;

const ENTRY_DEBIT = `<Ntry><Amt Ccy="EUR">42.50</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>2026-11-03</Dt></BookgDt><ValDt><Dt>2026-11-04</Dt></ValDt><AcctSvcrRef>R1</AcctSvcrRef>
<NtryDtls><TxDtls><RltdPties><Cdtr><Nm>BOULANGERIE DU PORT</Nm></Cdtr></RltdPties><RmtInf><Ustrd>CB 0211</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
const ENTRY_CREDIT = `<Ntry><Amt Ccy="EUR">1500.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><DtTm>2026-11-05T09:00:00</DtTm></BookgDt><AcctSvcrRef>R2</AcctSvcrRef>
<AddtlNtryInf>VIREMENT SALAIRE</AddtlNtryInf></Ntry>`;

const summary = (transactions: { date: string; label: string; amountCents: number }[]) =>
	transactions.map(({ date, label, amountCents }) => ({ date, label, amountCents }));

describe('#300 statement formats reach the CSV pipeline', () => {
	it('reads OFX 1.x SGML: date from DTPOSTED, signed amount, NAME and MEMO as the label', async () => {
		const { result } = await importOf(OFX_SGML, 'releve.ofx');
		expect(result.invalidRows).toEqual([]);
		expect(summary(result.transactions)).toEqual([
			{ date: '2026-11-03', label: 'BOULANGERIE DU PORT CB 0211', amountCents: -4250 },
			{ date: '2026-11-05', label: 'VIREMENT SALAIRE', amountCents: 150000 }
		]);
	});

	it('reads OFX 2.x XML and decodes character references in values', async () => {
		const { result } = await importOf(OFX_XML, 'releve.qfx');
		expect(summary(result.transactions)).toEqual([
			{ date: '2026-11-03', label: 'Café & Thé', amountCents: -4250 }
		]);
	});

	it('reads QIF, leaving the date order to the pipeline, which resolves it from day 25', async () => {
		const { result } = await importOf(QIF, 'releve.qif');
		expect(result.invalidRows).toEqual([]);
		expect(summary(result.transactions)).toEqual([
			{ date: '2026-11-03', label: 'BOULANGERIE DU PORT CB 0211', amountCents: -4250 },
			{ date: '2026-11-25', label: 'VIREMENT SALAIRE', amountCents: 150000 }
		]);
	});

	it('reads QIF apostrophe years as 20yy (the Quicken convention)', async () => {
		const { result } = await importOf("!Type:CCard\nD11/25'26\nT-9.99\nPABONNEMENT\n^\n", 'c.qif');
		expect(summary(result.transactions)).toEqual([
			{ date: '2026-11-25', label: 'ABONNEMENT', amountCents: -999 }
		]);
	});

	it('reads CAMT.053: DBIT is negative, booking date, AddtlNtryInf or counterparty plus remittance', async () => {
		const { result } = await importOf(camt(ENTRY_DEBIT + ENTRY_CREDIT), 'camt053.xml');
		expect(result.invalidRows).toEqual([]);
		expect(summary(result.transactions)).toEqual([
			{ date: '2026-11-03', label: 'BOULANGERIE DU PORT CB 0211', amountCents: -4250 },
			{ date: '2026-11-05', label: 'VIREMENT SALAIRE', amountCents: 150000 }
		]);
	});

	it('imports only BOOKED CAMT entries: a pending one would be imported again once booked', async () => {
		const pending = ENTRY_CREDIT.replace('<Sts>BOOK</Sts>', '<Sts><Cd>PDNG</Cd></Sts>');
		const { result } = await importOf(camt(ENTRY_DEBIT + pending), 'camt053.xml');
		expect(result.transactions.map((t) => t.amountCents)).toEqual([-4250]);
	});

	it('carries the account identifier, so the existing discriminant can recognise the account', async () => {
		const { read } = await importOf(camt(ENTRY_DEBIT), 'camt053.xml');
		expect(read.rows[0].cells).toContain('account');
		expect(read.rows[1].cells).toContain(IBAN);
	});

	it('refuses a non-EUR entry on its row through the existing currency rule, and counts it', async () => {
		const usd = ENTRY_CREDIT.replace('Ccy="EUR"', 'Ccy="USD"');
		const { result } = await importOf(camt(ENTRY_DEBIT + usd), 'camt053.xml');
		expect(result.transactions).toHaveLength(1);
		expect(result.invalidRows.map((r) => r.fact)).toEqual([
			{ code: 'unsupported-currency', currency: 'USD' }
		]);
	});

	it('imports a statement of credits only without asking what a positive amount means', async () => {
		const { result } = await importOf(camt(ENTRY_CREDIT), 'camt053.xml');
		expect(result.invalidRows).toEqual([]);
		expect(result.transactions.map((t) => t.amountCents)).toEqual([150000]);
	});

	it('refuses a row whose date it cannot read instead of dropping it', async () => {
		const broken = OFX_SGML.replace('<DTPOSTED>20261103', '<DTPOSTED>2026-13-45');
		const { result } = await importOf(broken, 'releve.ofx');
		expect(result.transactions).toHaveLength(1);
		expect(result.invalidRows).toHaveLength(1);
		expect(result.invalidRows[0].fact.code).toBe('invalid-date');
	});

	it('decodes a Windows-1252 file (not valid UTF-8) without replacement characters', async () => {
		const latin1 = Uint8Array.from(
			[...'!Type:Bank\nD25/11/2026\nT-1.00\nPCAF\xc9 R\xc9GION\n^\n'].map((c) => c.charCodeAt(0))
		);
		const { result } = await importOf(latin1, 'releve.qif');
		expect(result.transactions.map((t) => t.label)).toEqual(['CAFÉ RÉGION']);
	});

	it('keeps a UTF-8 file as UTF-8', async () => {
		const { result } = await importOf('!Type:Bank\nD25/11/2026\nT-1.00\nPCAFÉ\n^\n', 'r.qif');
		expect(result.transactions.map((t) => t.label)).toEqual(['CAFÉ']);
	});
});

describe('#300 statement formats: refusals', () => {
	it('CALIBRATION: the benign CAMT fixture is accepted, so every refusal below is about its payload', async () => {
		expect(await refusalOf(camt(ENTRY_DEBIT), 'camt053.xml')).toBe('accepted');
		expect(await refusalOf(OFX_XML, 'r.ofx')).toBe('accepted');
	});

	it('refuses a DOCTYPE (XXE) before any parser sees it, in CAMT and in OFX 2', async () => {
		const xxe = camt(ENTRY_DEBIT).replace(
			'<Document',
			'<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><Document'
		);
		expect(await refusalOf(xxe, 'camt053.xml')).toBe('unreadable_statement');
		const ofx = OFX_XML.replace('<OFX>', '<!DOCTYPE o [<!ENTITY x SYSTEM "file:///etc/passwd">]><OFX>');
		expect(await refusalOf(ofx, 'r.ofx')).toBe('unreadable_statement');
	});

	it('refuses billion laughs', async () => {
		const laughs = camt(ENTRY_DEBIT).replace(
			'<Document',
			'<!DOCTYPE d [<!ENTITY a "lol"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><Document'
		);
		expect(await refusalOf(laughs, 'camt053.xml')).toBe('unreadable_statement');
	});

	it('refuses a truncated CAMT file', async () => {
		const full = camt(ENTRY_DEBIT);
		expect(await refusalOf(full.slice(0, full.length - 40), 'camt053.xml')).toBe(
			'unreadable_statement'
		);
	});

	it('refuses a truncated OFX file whose transaction never closes', async () => {
		const cut = OFX_SGML.slice(0, OFX_SGML.indexOf('</STMTTRN>'));
		expect(await refusalOf(cut, 'r.ofx')).toBe('unreadable_statement');
	});

	it('refuses an extension whose content is another format (ASVS 5.2.2)', async () => {
		expect(await refusalOf(QIF, 'r.ofx')).toBe('unreadable_statement');
		expect(await refusalOf(OFX_SGML, 'r.qif')).toBe('unreadable_statement');
		expect(await refusalOf('date;label;amount\n2026-11-03;x;1', 'r.xml')).toBe(
			'unreadable_statement'
		);
	});

	it('refuses a CAMT message that is not a statement (camt.052, intraday)', async () => {
		const c052 = camt(ENTRY_DEBIT).replace('camt.053.001.02', 'camt.052.001.02');
		expect(await refusalOf(c052, 'camt052.xml')).toBe('unreadable_statement');
	});

	it('refuses a QIF investment account rather than reading its amounts as cash', async () => {
		expect(await refusalOf('!Type:Invst\nD03/11/2026\nT-1.00\n^\n', 'r.qif')).toBe(
			'unreadable_statement'
		);
	});

	it('refuses a file holding several accounts, in each format', async () => {
		const twoOfx = OFX_SGML.replace(
			'</STMTTRNRS>',
			'</STMTTRNRS><STMTTRNRS><STMTRS><CURDEF>EUR<BANKACCTFROM><ACCTID>999<ACCTTYPE>SAVINGS</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261103<TRNAMT>-1.00<NAME>X</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS>'
		);
		expect(await refusalOf(twoOfx, 'r.ofx')).toBe('several_accounts');

		const twoQif = `!Account\nNCourant\nTBank\n^\n${QIF}!Account\nNLivret\nTBank\n^\n${QIF}`;
		expect(await refusalOf(twoQif, 'r.qif')).toBe('several_accounts');

		const twoCamt = camt(ENTRY_DEBIT).replace(
			'</Stmt>',
			`</Stmt><Stmt><Id>S2</Id><Acct><Id><Othr><Id>777</Id></Othr></Id></Acct>${ENTRY_DEBIT}</Stmt>`
		);
		expect(await refusalOf(twoCamt, 'camt053.xml')).toBe('several_accounts');
	});

	it('never echoes file content in the refusal message', async () => {
		const marker = 'ZZ_CANARY_ZZ';
		try {
			await readImportFile(file(`<Document>${marker}`, 'camt053.xml'));
			expect.unreachable();
		} catch (caught) {
			expect(caught).toBeInstanceOf(ImportFileError);
			expect(String((caught as Error).message)).not.toContain(marker);
			expect((caught as ImportFileError).code).toBe('unreadable_statement');
		}
	});

	it('an empty statement (no transaction) is refused as empty', async () => {
		expect(await refusalOf(camt(''), 'camt053.xml')).toBe('empty');
	});
});

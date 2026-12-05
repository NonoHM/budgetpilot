import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { decideAutoAccount } from './autoAccount';
import { accountMemoryKeyOf, rememberAnsweredAccount } from './accountMemory';
import { N26_LEGACY_HEADERS, REAL_HEADERS } from './profiles/realHeaders.fixture';
import type { ParsedCsvRow } from './types';
import { parseRows } from './utils/csv';
import { readStatement } from './formats/statement';

/**
 * WHICH ACCOUNT AN AUTO-DETECTED STATEMENT LANDS IN, against a real engine.
 *
 * `/import` imports a recognised file without ever opening the designation screen, so this decision
 * is made with nothing on screen. Until #476 it was made from the account's `source` alone: two
 * accounts of one source refused, and the refusal named a screen that path cannot reach.
 *
 * Against a real engine rather than the route's fake, for the reason `resolveBySource.db-smoke.ts`
 * gives: a hand-written mock decides what `findMany` returns, so « the file's own account column
 * chose the right row » and « the fake had one row to return » are the same green.
 */

let mine = '';
let other = '';

// The memory key's secret, as an explicit fixture (`vitest.db.env-stub.ts` is empty on purpose).
beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'a7'.repeat(32);
});

beforeEach(async () => {
	const stamp = `${Date.now()}-${Math.round(performance.now() * 1000)}`;
	const a = await prisma.user.create({
		data: { email: `auto-mine-${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const b = await prisma.user.create({
		data: { email: `auto-other-${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	mine = a.id;
	other = b.id;
});

function makeAccount(
	userId: string,
	name: string,
	source: string,
	discriminant: string | null = null,
	archived = false
) {
	return prisma.account.create({
		data: {
			userId,
			name,
			source,
			currency: 'EUR',
			exponent: 2,
			discriminant,
			archivedAt: archived ? new Date('2026-01-01T00:00:00.000Z') : null
		},
		select: { id: true }
	});
}

/**
 * A statement whose account column is CONSTANT and well formed, which is the shape
 * `findDiscriminantColumn` calls rank 1 certain. `identifier` is the whole column value; the
 * fragment is its last four characters.
 */
function statement(identifier: string): ParsedCsvRow[] {
	return [
		{ cells: ['Date', 'Libelle', 'Montant', 'Compte'], line: 1 },
		{ cells: ['01/08/2026', 'CARREFOUR', '-12,00', identifier], line: 2 },
		{ cells: ['02/08/2026', 'SNCF', '-40,00', identifier], line: 3 }
	];
}

/** The blind test's savings OFX (#1578): one account, named by `ACCTID`, in EUR. */
const OFX_SAVINGS = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR
<BANKACCTFROM><BANKID>30004<ACCTID>00011122233<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260601<TRNAMT>150.00<FITID>1<NAME>VIREMENT</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260602<TRNAMT>-20.00<FITID>2<NAME>FRAIS</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
`;

/** The same statement with no account column at all: the file offers no evidence either way. */
const SILENT: ParsedCsvRow[] = [
	{ cells: ['Date', 'Libelle', 'Montant'], line: 1 },
	{ cells: ['01/08/2026', 'CARREFOUR', '-12,00'], line: 2 }
];

describe('the auto path’s destination, now that the file is read too', () => {
	it('leaves one account of that source exactly as it was', async () => {
		// SEPARATES: « the ambiguity work changed only the ambiguous case » FROM « it now asks, or
		// resolves differently, on the path every install today takes ». This is the loss direction:
		// the change makes the app refuse less, so what can break is a file that imports today.
		// A file naming no account: one naming its own is asked about since #1578 (below).
		expect.assertions(3);
		const only = await makeAccount(mine, 'Banque Populaire', 'banque_populaire');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: SILENT
		});
		expect(decision.kind).toBe('by-source');
		// Positively: `by-source` means the caller runs the untouched resolve-or-create path, so
		// nothing here may have decided an account behind it. `existing` is not that decision, and
		// asserting it is the one account of the source is what separates « carried for the
		// collision fingerprints » from « quietly chosen ».
		expect('bucket' in decision).toBe(false);
		expect(decision.kind === 'by-source' && decision.existing?.accountId).toBe(only.id);
	});

	it('lets the file name the account when two share the source', async () => {
		// SEPARATES: « the file's own account column decides » FROM « two accounts of one source is
		// a dead end whatever the file says ». This is #476's reframing: rank 1 certainty was
		// available and unasked, on the exact configuration #480 shipped `discriminant` to resolve.
		expect.assertions(2);
		// The named account is created SECOND, and that is the fixture doing work rather than
		// reading well. `findImportBucketAccountBySource` orders by `createdAt` then `id`, so with
		// the named account first this test would pass identically against « take the first
		// candidate », which is the exact failure the rank is supposed to prevent.
		await makeAccount(mine, 'BP Livret A', 'banque_populaire', '9032');
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire', '4417');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12344417')
		});
		expect(decision.kind).toBe('account');
		expect(decision.kind === 'account' && decision.bucket.accountId).toBe(courant.id);
	});

	it('asks when two share the source and the file says nothing', async () => {
		// SEPARATES: « the question is handed back WITH the accounts to answer it » FROM « the first
		// row wins » and from « the refusal carries nothing and the path dead-ends ». The options
		// are asserted, not merely the kind: an `ask` with an empty list is the dead end again.
		expect.assertions(3);
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		const livret = await makeAccount(mine, 'BP Livret A', 'banque_populaire');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: SILENT
		});
		expect(decision.kind).toBe('ask');
		const ids = decision.kind === 'ask' ? decision.offer.options.map((o) => o.id) : [];
		expect(ids).toContain(courant.id);
		expect(ids).toContain(livret.id);
	});

	it('lets a memory PRE-FILL the question, never decide it', async () => {
		// SEPARATES: « the memory is read only once the path has decided to ask, and pre-fills that
		// question » FROM « a memory decides on a path that shows the user nothing » and from « the
		// memory is never read at all » (#696's dead reader). The decision stays `ask`: the user sees
		// the remembered account on the row and still presses « Importer ».
		expect.assertions(3);
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		await makeAccount(mine, 'BP Livret A', 'banque_populaire');
		await rememberAnsweredAccount({
			userId: mine,
			rows: statement('12340185'),
			accountId: courant.id,
			hasHeaderRow: true
		});
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12340185')
		});
		expect(decision.kind).toBe('ask');
		expect(decision.kind === 'ask' && decision.offer.resolution).toStrictEqual({
			rank: 3,
			kind: 'remembered',
			accountId: courant.id
		});
		expect(decision.kind === 'ask' && decision.offer.memory?.useCount).toBe(1);
	});

	it('lets the file outrank a memory that names another account', async () => {
		// EVIDENCE OUTRANKS MEMORY. A memory for this very identifier names the savings account (a
		// row written directly, as a restore or an older answer could leave it); the file's own
		// fragment is held by the current account, which decides. SEPARATES « rank 1 short-circuits
		// ahead of the memory » FROM « the memory's answer wins ».
		expect.assertions(2);
		const livret = await makeAccount(mine, 'BP Livret A', 'banque_populaire', '9032');
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire', '0185');
		const key = accountMemoryKeyOf(mine, statement('12340185'), [], true)!;
		await prisma.rememberedAccount.create({
			data: { userId: mine, ...key, accountId: livret.id, useCount: 5 }
		});
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12340185')
		});
		expect(decision.kind).toBe('account');
		expect(decision.kind === 'account' && decision.bucket.accountId).toBe(courant.id);
	});

	it('asks when the one account of the source holds another identifier (#599)', async () => {
		// SEPARATES: « a file naming ···0185 is asked about when the only account of its bank holds
		// ···4417 » FROM « filed into ···4417 silently », which is what #599 measured through the
		// route (status 200, 2 rows in the held account). The cause travels with the question so
		// the banner does not tell this user they hold several accounts.
		expect.assertions(3);
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire', '4417');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12340185')
		});
		expect(decision.kind).toBe('ask');
		expect(decision.kind === 'ask' && decision.cause).toBe('names-another-account');
		expect(
			decision.kind === 'ask' && decision.offer.options.map((option) => option.id)
		).toStrictEqual([courant.id]);
	});

	it('files by source when the one account holds the identifier the file names', async () => {
		// The calibration of the case above, in the same file: the SAME configuration with the file
		// naming ···4417. SEPARATES « the rule compares the fragments » FROM « any file with an
		// account column is asked about ».
		expect.assertions(2);
		const courant = await makeAccount(mine, 'BP Compte courant', 'banque_populaire', '4417');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12344417')
		});
		expect(decision.kind).toBe('by-source');
		expect(decision.kind === 'by-source' && decision.existing?.accountId).toBe(courant.id);
	});

	it('asks, and lets no memory decide, when the one account holds no identifier (#1578)', async () => {
		// THE MEMORY DECIDES NOTHING HERE. The one account of the source carries no fragment and the
		// file names one: that is a question now (#1578), and a memory for this identifier naming
		// another account must not turn it into a silent redirect. SEPARATES « the memory waits for
		// a question the member sees » FROM « a memory redirects an import nobody asked about ».
		expect.assertions(2);
		await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		const revolut = await makeAccount(mine, 'Revolut', 'revolut');
		const key = accountMemoryKeyOf(mine, statement('12340185'), [], true)!;
		await prisma.rememberedAccount.create({
			data: { userId: mine, ...key, accountId: revolut.id }
		});
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12340185')
		});
		// The memory names Revolut, yet nothing is decided: the question is the one #599 asks.
		expect(decision.kind).toBe('ask');
		expect(decision.kind === 'ask' && decision.cause).toBe('names-another-account');
	});

	it('asks before filing a statement that names its account into the only, unnamed one (#1578)', async () => {
		// The blind test's shape: a first CSV with no account number made the one `csv` account,
		// which holds no identifier; an OFX of ANOTHER account (`ACCTID` 00011122233) went into it
		// silently. Read through the real statement reader, so the account column is the one an OFX
		// builds. SEPARATES « a file naming its account is asked about, « New account » offered and
		// nothing preselected (#1370: the account column is not one the app names) » FROM « filed by
		// source into an account nothing ties to it ».
		expect.assertions(1);
		const only = await makeAccount(mine, 'CSV import', 'csv');
		const rows = readStatement(new TextEncoder().encode(OFX_SAVINGS), 'ofx');
		const decision = await decideAutoAccount({ userId: mine, source: 'csv', rows });
		expect({
			kind: decision.kind,
			cause: decision.kind === 'ask' ? decision.cause : null,
			prefill:
				decision.kind === 'ask' && 'kind' in decision.offer.resolution
					? decision.offer.resolution.kind
					: null,
			options: decision.kind === 'ask' ? decision.offer.options.map((o) => o.id) : null,
			offersNewAccount: decision.kind === 'ask' ? decision.offer.offersNewAccount : null
		}).toStrictEqual({
			kind: 'ask',
			cause: 'names-another-account',
			prefill: 'unknown',
			options: [only.id],
			offersNewAccount: true
		});
	});

	it('asks once: an answer naming the only, unnamed account files the next statement (#1578)', async () => {
		// SEPARATES « one question per identifier » FROM « the same question on every statement »:
		// the member answered this identifier with this account, so the memory AGREES with the
		// by-source destination and nothing is asked. It never names another destination here.
		expect.assertions(2);
		const only = await makeAccount(mine, 'Banque Populaire', 'banque_populaire');
		await rememberAnsweredAccount({
			userId: mine,
			rows: statement('12344417'),
			accountId: only.id,
			hasHeaderRow: true
		});
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12344417')
		});
		expect(decision.kind).toBe('by-source');
		expect(decision.kind === 'by-source' && decision.existing?.accountId).toBe(only.id);
	});

	it('refuses a fragment held by an account of a DIFFERENT source', async () => {
		// SEPARATES: « rank 1 is checked against the accounts of THIS file's source » FROM « any
		// account holding those four characters wins ». `assertDiscriminantFree` makes a fragment
		// unique across the user's accounts and says nothing about their source, so without the
		// check a Banque Populaire statement lands in a Revolut account on a coincidence, silently
		// and with full confidence. That is worse than the dead end this change removes.
		expect.assertions(2);
		await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		await makeAccount(mine, 'BP Livret A', 'banque_populaire');
		const revolut = await makeAccount(mine, 'Revolut', 'revolut', '4417');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: statement('12344417')
		});
		expect(decision.kind).toBe('ask');
		expect(decision.kind === 'account' && decision.bucket.accountId).not.toBe(revolut.id);
	});

	it('honours the account the user answered with', async () => {
		// SEPARATES: « the posted answer decides the destination » FROM « the answer is read and the
		// source lookup still refuses ». Without this the control renders, the user chooses, and the
		// same refusal comes back: a dead end with a button on it.
		expect.assertions(2);
		await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		const livret = await makeAccount(mine, 'BP Livret A', 'banque_populaire');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: SILENT,
			chosenId: livret.id
		});
		expect(decision.kind).toBe('account');
		expect(decision.kind === 'account' && decision.bucket.accountId).toBe(livret.id);
	});

	it('treats an account reference as a claim, not a fact', async () => {
		// SEPARATES: « the posted id is resolved against THIS user's accounts » FROM « it is trusted
		// because it arrived in a form ». ASVS 5.0 V8.2.2. Only a real engine holds the other user's
		// row, which is why this assertion cannot be written against the route's fake.
		expect.assertions(2);
		await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		await makeAccount(mine, 'BP Livret A', 'banque_populaire');
		const theirs = await makeAccount(other, 'Leur BP', 'banque_populaire');
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: SILENT,
			chosenId: theirs.id
		});
		expect(decision.kind).toBe('refused');
		expect(decision.kind === 'refused' && decision.reason).toBe('not-found');
	});

	it('does not file a statement into the account its counterparty column names (#702)', async () => {
		// SEPARATES: « a counterparty IBAN is not evidence about which of the holder's accounts the
		// statement belongs to » FROM « a constant counterparty IBAN is rank 1 certainty ». The
		// realistic shape: an N26 statement of the main account whose rows all pay the holder's own
		// savings account, so `Partner Iban` is constant and names an account the user HOLDS. Before
		// #702 the main account's rows were filed into the savings account, silently and with rank 1
		// confidence. Header is N26's recorded one (`realHeaders.fixture.ts`), parsed by the real
		// `parseRows`; the savings account is created SECOND so « first candidate » cannot pass.
		expect.assertions(2);
		const [, n26Header, n26Row] = REAL_HEADERS.find(([name]) => name === 'N26')!;
		const header = parseRows(n26Header)[0].cells;
		const recorded = parseRows(n26Row)[0].cells;
		const partner = header.indexOf('Partner Iban');
		const savingsIban = 'FR7630001007941234567890185';
		const main = await makeAccount(mine, 'N26 principal', 'csv');
		const savings = await makeAccount(mine, 'N26 épargne', 'csv', '0185');
		const rows: ParsedCsvRow[] = [header, recorded, recorded].map((cells, index) => ({
			cells: index === 0 ? cells : cells.map((cell, i) => (i === partner ? savingsIban : cell)),
			line: index + 1
		}));
		const decision = await decideAutoAccount({ userId: mine, source: 'csv', rows });
		// The premise: without it nothing is replaced and the case measures the recorded row's IBAN.
		expect(partner).toBe(3);
		// ONE comparison carrying every figure, so a red prints the account it filed into rather than
		// hiding the second figure behind the first. Two accounts of the source and a file that names
		// none of them: the question, with both.
		const nameOf = (id: string) => ({ [main.id]: 'main', [savings.id]: 'savings' })[id] ?? id;
		expect({
			kind: decision.kind,
			filedInto: decision.kind === 'account' ? nameOf(decision.bucket.accountId) : null,
			options:
				decision.kind === 'ask' ? decision.offer.options.map((o) => nameOf(o.id)).sort() : null
		}).toEqual({ kind: 'ask', filedInto: null, options: ['main', 'savings'] });
	});

	// The same shape for N26's LEGACY layouts (`N26_LEGACY_HEADERS`), whose counterparty column is
	// spelled like an ordinary account number and is told apart only by the payee column beside it.
	it.each(N26_LEGACY_HEADERS)(
		'does not file a %s statement into the account its counterparty column names (#702)',
		async (_name, headerRow) => {
			expect.assertions(1);
			const line =
				'"2026-08-01","Paul Mercier","FR7630001007941234567890185","Outgoing Transfer","","","-10.00","","",""';
			const rows = parseRows([headerRow, line, line].join('\n'));
			const main = await makeAccount(mine, 'N26 principal', 'csv');
			const savings = await makeAccount(mine, 'N26 épargne', 'csv', '0185');
			const decision = await decideAutoAccount({ userId: mine, source: 'csv', rows });
			const nameOf = (id: string) => ({ [main.id]: 'main', [savings.id]: 'savings' })[id] ?? id;
			expect({
				kind: decision.kind,
				filedInto: decision.kind === 'account' ? nameOf(decision.bucket.accountId) : null,
				options:
					decision.kind === 'ask' ? decision.offer.options.map((o) => nameOf(o.id)).sort() : null
			}).toEqual({ kind: 'ask', filedInto: null, options: ['main', 'savings'] });
		}
	);

	it('refuses an archived account differently, so the user knows what to do', async () => {
		// SEPARATES: « archived is answered as archived » FROM « archived is answered as not-found ».
		// Not-yours and not-found are one answer because the asker may not be the owner; this one
		// they own, and only the archived sentence tells them what to do next.
		expect.assertions(2);
		await makeAccount(mine, 'BP Compte courant', 'banque_populaire');
		const old = await makeAccount(mine, 'Vieux BP', 'banque_populaire', null, true);
		const decision = await decideAutoAccount({
			userId: mine,
			source: 'banque_populaire',
			rows: SILENT,
			chosenId: old.id
		});
		expect(decision.kind).toBe('refused');
		expect(decision.kind === 'refused' && decision.reason).toBe('archived');
	});
});

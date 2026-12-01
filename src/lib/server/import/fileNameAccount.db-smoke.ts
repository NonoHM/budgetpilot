import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { resolveStatementAccount } from './sourceSignature';
import { rememberAnsweredAccount } from './accountMemory';
import { buildAccountOffer } from './accountOffer';
import { decideAutoAccount } from './autoAccount';
import type { ParsedCsvRow } from './types';

/**
 * #1208: the file NAME proposes an account, after everything the file's content and the member's
 * memory say, and never decides. Against a real engine: the resolver reads accounts and memory
 * scoped by `userId`, which a fake would decide for it.
 */

const createdUserIds: string[] = [];

async function freshUser(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `file-name-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

function account(userId: string, name: string, discriminant: string | null = null) {
	return prisma.account.create({
		data: { userId, name, currency: 'EUR', exponent: 2, source: 'csv', discriminant },
		select: { id: true, name: true, source: true, archivedAt: true, discriminant: true }
	});
}

const rows = (header: string[], ...data: string[][]): ParsedCsvRow[] => [
	{ cells: header, line: 1 },
	...data.map((cells, index) => ({ cells, line: index + 2 }))
];

/** Every column named by the app (#1370's allow-list): the only state the file name is read in. */
const PLAIN = rows(
	['date', 'label', 'amount'],
	['2026-08-01', 'CARD GROCER', '-32,10'],
	['2026-08-02', 'SALARY', '1850,00']
);

/** A masked account column, which reads as no identifier (#1370): the file keeps its own evidence. */
const MASKED = rows(
	['date', 'label', 'amount', 'account'],
	['2026-08-01', 'CARD GROCER', '-32,10', '****9032'],
	['2026-08-02', 'SALARY', '1850,00', '****9032']
);

/** The published French example IBAN on every row: the file names an account, ···0189. */
const IBAN = 'FR7630006000011234567890189';
const NAMING = rows(
	['date', 'label', 'amount', 'iban'],
	['2026-08-01', 'CARD GROCER', '-32,10', IBAN],
	['2026-08-02', 'SALARY', '1850,00', IBAN]
);

type Held = Awaited<ReturnType<typeof account>>;
const resolve = (userId: string, file: ParsedCsvRow[], accounts: Held[], fileName?: string) =>
	resolveStatementAccount({ userId, rows: file, accounts, hasHeaderRow: true, fileName });

// The memory key is an HMAC under this secret; db-smoke's `$env` is an empty stub.
beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'f6'.repeat(32);
});

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

describe('#1208: the file name proposes the account it names', () => {
	it('proposes the one account the file name names', async () => {
		// SEPARATES: "the name is read" FROM "asked as before the feature".
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, PLAIN, [livret, courant], 'releve-livret-a-2026-08.csv')).toEqual({
			rank: 3,
			kind: 'file-name',
			accountIds: [livret.id],
			columnsNamed: true
		});
	});

	it('asks with no proposal when the name matches nothing', async () => {
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, PLAIN, [livret, courant], 'export.csv')).toStrictEqual({
			rank: 3,
			kind: 'unknown',
			fileNamesAccount: false
		});
	});

	it('returns both accounts when the name matches two, so neither is preselected', async () => {
		// SEPARATES: the forcing step (#1206) FROM "the first match wins".
		const userId = await freshUser();
		const compte = await account(userId, 'Compte');
		const joint = await account(userId, 'Compte joint');
		const resolution = await resolve(userId, PLAIN, [compte, joint], 'compte joint.csv');
		expect(resolution).toHaveProperty('kind', 'file-name');
		expect(new Set((resolution as { accountIds: string[] }).accountIds)).toEqual(
			new Set([compte.id, joint.id])
		);
	});

	it('the memory outranks the file name', async () => {
		// SEPARATES: "the member's own answer first" FROM "the name overrides what was answered".
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		await rememberAnsweredAccount({
			userId,
			rows: NAMING,
			accountId: courant.id,
			hasHeaderRow: true
		});
		expect(await resolve(userId, NAMING, [livret, courant], 'livret a.csv')).toStrictEqual({
			rank: 3,
			kind: 'remembered',
			accountId: courant.id
		});
	});

	it('never proposes an account holding another identifier than the one the file names', async () => {
		// SEPARATES: "the file's content contradicts the name" FROM "the name wins anyway".
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A', '4417');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, NAMING, [livret, courant], 'livret a.csv')).toStrictEqual({
			rank: 3,
			kind: 'unknown',
			fileNamesAccount: true
		});
	});

	it('asks when the file names an identifier, even under a file name matching an account', async () => {
		// SEPARATES: the file's own column outranks its name FROM "an account with no number yet is
		// proposed" (contradiction pass R1: "Banque Populaire" proposed for the joint account).
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, NAMING, [livret, courant], 'livret a.csv')).toStrictEqual({
			rank: 3,
			kind: 'unknown',
			fileNamesAccount: true
		});
	});

	it('lists the match without preselecting it when a column the app cannot name remains', async () => {
		// SEPARATES: #1370's allow-list applied to the name FROM a prefill over a masked column
		// (contradiction pass R2).
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, MASKED, [livret, courant], 'livret a.csv')).toStrictEqual({
			rank: 3,
			kind: 'file-name',
			accountIds: [livret.id],
			columnsNamed: false
		});
	});

	it('asks when an archived account also carries the name', async () => {
		// SEPARATES: archived namesakes counted FROM "the live namesake takes the old statement" (R4).
		const userId = await freshUser();
		await prisma.account.create({
			data: {
				userId,
				name: 'Livret A',
				currency: 'EUR',
				exponent: 2,
				source: 'old-bank',
				archivedAt: new Date('2026-01-01')
			}
		});
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		expect(await resolve(userId, PLAIN, [livret, courant], 'livret a.csv')).toStrictEqual({
			rank: 3,
			kind: 'unknown',
			fileNamesAccount: false
		});
	});

	it('reads only the caller’s own accounts, archived included (ASVS 8.2.2)', async () => {
		// SEPARATES: the held set scoped by `userId` FROM a read over every member, under which the
		// other member's namesake withdraws the proposal as an archived one would.
		const userId = await freshUser();
		const other = await freshUser();
		await account(other, 'Livret A');
		const livret = await account(userId, 'Livret A');
		const courant = await account(userId, 'Compte courant');
		const offer = await buildAccountOffer({
			userId,
			rows: PLAIN,
			hasHeaderRow: true,
			fileName: 'livret a.csv'
		});
		expect(offer.resolution).toStrictEqual({
			rank: 3,
			kind: 'file-name',
			accountIds: [livret.id],
			columnsNamed: true
		});
		expect(offer.options.map((option) => option.id).sort()).toEqual([courant.id, livret.id].sort());
	});

	it('lists the matching accounts first when the name matches two', async () => {
		// SEPARATES: "the evidence shown first" (#1206) FROM the alphabetical order alone.
		const userId = await freshUser();
		await account(userId, 'Alpha');
		const compte = await account(userId, 'Compte');
		const joint = await account(userId, 'Compte joint');
		const offer = await buildAccountOffer({
			userId,
			rows: PLAIN,
			hasHeaderRow: true,
			fileName: 'compte joint.csv'
		});
		expect(offer.options.slice(0, 2).map((option) => option.id)).toEqual([compte.id, joint.id]);
	});

	it('reaches the auto path’s account question as a prefill, never as a decision', async () => {
		// SEPARATES: the name read where the first import of a recognised format asks FROM a name
		// passed only on the designation screens; and a prefill FROM an account chosen by the server.
		const userId = await freshUser();
		const livret = await account(userId, 'Livret A');
		await account(userId, 'Compte courant');
		const decision = await decideAutoAccount({
			userId,
			source: 'csv',
			rows: PLAIN,
			fileName: 'livret a.csv'
		});
		expect(decision.kind).toBe('ask');
		expect(decision.kind === 'ask' && decision.offer.resolution).toStrictEqual({
			rank: 3,
			kind: 'file-name',
			accountIds: [livret.id],
			columnsNamed: true
		});
	});
});

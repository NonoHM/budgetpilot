import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { computeNetWorthTotal } from '$lib/domain/netWorth';
import type { LoanEntry } from '$lib/domain/loanTracking';
import { resolveImportBucketAccount } from '$lib/server/import/persist';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import {
	createNetWorthAccount,
	deleteNetWorthAccount,
	linkBankAccountToNetWorth,
	readNetWorthAccounts,
	readNetWorthSeries,
	recordSyncedBalance,
	updateNetWorthAccount
} from './service';

/**
 * A loan's balance goes down at each payment due since it was entered (#191), in the headline and
 * on the curve alike, and only a member's own word moves what came before.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

// A refused reference is logged under a hash of the member's id.
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

const DAY = 86_400_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);
/** The 5th of the month `months` away from this one. */
const fifth = (months: number) => {
	const now = new Date();
	return iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 5)));
};
/** Entered on the 10th, four months ago: at least three payments are due since. */
const entered = `${fifth(-4).slice(0, 8)}10`;
const RATE: LoanEntry = { payment: '1109,20', know: 'rate', end: '', rate: '3', next: '' };
const DEBT = { name: 'Home loan', type: 'debt' };

let userId: string;

async function member() {
	const { id } = await prisma.user.create({
		data: { email: `loan-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'not-a-hash' },
		select: { id: true }
	});
	return id;
}
async function loan(over: { asOfDate?: string; loan?: LoanEntry } = {}) {
	const asked = { asOfDate: entered, loan: { ...RATE, next: nextDue() }, ...over };
	return (await createNetWorthAccount(userId, { ...DEBT, balance: '200000', ...asked })).id;
}
/** The next 5th, as the form fills it. */
function nextDue() {
	return fifth(0) > iso(new Date()) ? fifth(0) : fifth(1);
}
const input = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
const read = async (id: string, now = new Date()) =>
	(await readNetWorthAccounts(userId, now)).find((account) => account.id === id)!;
const stored = async (id: string) => {
	const rows = await prisma.netWorthSnapshot.findMany({
		where: { userId, accountId: id },
		orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }]
	});
	// Plain rows: the client's own carry a symbol that `toEqual` compares.
	return rows.map(({ balanceCents, loanPaymentCents, loanRatePpm, capturedAt }) => ({
		balanceCents,
		loanPaymentCents,
		loanRatePpm,
		capturedAt
	}));
};
const amounts = async (id: string) =>
	(await stored(id)).map((row) => [row.balanceCents, row.loanPaymentCents, row.loanRatePpm]);

/** The card's two figures, at one instant. */
async function bothFigures(now = new Date()) {
	const { points } = await readNetWorthSeries(userId, now);
	const accounts = await readNetWorthAccounts(userId, now);
	return [computeNetWorthTotal(accounts, DEFAULT_DENOMINATION), points.at(-1)?.totalCents ?? 0];
}

beforeEach(async () => {
	userId = await member();
});

describe('a loan, read', () => {
	it('is worth less after each payment, in the headline as at the end of the curve', async () => {
		const id = await loan();
		const seen = new Set<number>();
		// Two months, a day at a time and early in the day: every due date is crossed.
		for (let day = 0; day < 62; day += 1) {
			const now = new Date(Date.now() + day * DAY);
			now.setUTCHours(0, 30);
			if (day === 0) continue;
			const [headline, curve] = await bothFigures(now);
			if (headline !== curve) expect([iso(now), headline]).toEqual([iso(now), curve]);
			seen.add(headline);
		}
		expect(seen.size).toBeGreaterThanOrEqual(2);
		const { balanceCents, debt } = await read(id);
		expect(balanceCents).toBeLessThan(19_900_000);
		expect(debt).toMatchObject({ balanceCents: 20_000_000, since: entered });
	});

	it('stops at the day it is removed', async () => {
		const id = await loan();
		await deleteNetWorthAccount(userId, id);
		expect(await bothFigures(new Date(Date.now() + 70 * DAY))).toEqual([0, 0]);
	});
});

describe('a loan, edited', () => {
	const edit = (id: string, over: Partial<Parameters<typeof updateNetWorthAccount>[2]>) =>
		read(id).then((account) =>
			updateNetWorthAccount(userId, id, {
				...DEBT,
				balance: input(account.balanceCents),
				loan: { ...RATE, next: nextDue() },
				...over
			})
		);

	it('records nothing when the form is sent as it was shown, twice', async () => {
		const id = await loan();
		const before = await stored(id);
		await edit(id, {});
		await edit(id, { name: 'Flat' });
		expect(await stored(id)).toEqual(before);
		expect((await read(id)).name).toBe('Flat');
	});

	it('knows a balance left as shown the day before a payment', async () => {
		const id = await loan();
		const shownOn = iso(new Date(Date.parse(`${fifth(-1)}T00:00:00Z`) - DAY));
		const shown = (await read(id, new Date(`${shownOn}T12:00:00Z`))).balanceCents;
		expect(shown).not.toBe((await read(id)).balanceCents);
		await edit(id, { balance: input(shown), shownOn, loan: { ...RATE, next: fifth(-1) } });
		expect(await amounts(id)).toEqual([[20_000_000, 110_920, 30_000]]);
	});

	it('corrects the terms on the balance they start from', async () => {
		const id = await loan();
		await edit(id, { loan: { ...RATE, payment: '1200', next: nextDue() } });
		expect(await amounts(id)).toEqual([[20_000_000, 120_000, 30_000]]);
		const [headline, curve] = await bothFigures();
		expect(headline).toBe(curve);
	});

	it('moves the due day from today on, without touching the payments made', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		const before = (await readNetWorthSeries(userId)).points;
		const next = iso(new Date(Date.parse(nextDue()) + 9 * DAY));
		await edit(id, { loan: { ...RATE, next } });
		expect((await amounts(id)).map(([cents]) => cents)).toEqual([20_000_000, balanceCents]);
		expect((await readNetWorthSeries(userId)).points.slice(0, before.length - 1)).toEqual(
			before.slice(0, -1)
		);
		expect((await read(id, new Date(Date.parse(next) - DAY / 2))).balanceCents).toBe(balanceCents);
		expect((await read(id, new Date(next))).balanceCents).toBeLessThan(balanceCents);
	});

	it('starts again from a new balance, and leaves the curve before it alone', async () => {
		const id = await loan();
		const before = (await readNetWorthSeries(userId)).points;
		await edit(id, { balance: '150000', loan: { ...RATE, payment: '1200', next: nextDue() } });
		expect(await amounts(id)).toEqual([
			[20_000_000, 110_920, 30_000],
			[15_000_000, 120_000, 30_000]
		]);
		const today = iso(new Date());
		const past = (points: typeof before) => points.filter((p) => p.capturedAt.slice(0, 10) < today);
		expect(past((await readNetWorthSeries(userId)).points)).toEqual(past(before));
		expect((await read(id)).balanceCents).toBe(15_000_000);
	});

	it('goes on with its terms when a balance comes without them, as from the API', async () => {
		const id = await loan();
		await edit(id, { balance: '150000', loan: undefined });
		expect((await amounts(id)).at(-1)).toEqual([15_000_000, 110_920, 30_000]);
	});

	it('gives a balance filled in for a past day the terms that follow it', async () => {
		const id = await loan();
		await edit(id, { balance: '210000', asOfDate: `${fifth(-6).slice(0, 8)}10`, loan: undefined });
		expect((await amounts(id))[0]).toEqual([21_000_000, 110_920, 30_000]);
		expect((await read(id)).debt).toMatchObject({ balanceCents: 20_000_000, since: entered });
	});

	it('takes no terms with a balance for a past day', async () => {
		const id = await loan();
		const before = await stored(id);
		await expect(
			edit(id, { balance: '210000', asOfDate: `${fifth(-6).slice(0, 8)}10` })
		).rejects.toMatchObject({ status: 400 });
		expect(await stored(id)).toEqual(before);
	});

	it('moves the due day of a page left open from what is owed now', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		const shownOn = iso(new Date(Date.parse(`${fifth(-1)}T00:00:00Z`) - DAY));
		const shown = (await read(id, new Date(`${shownOn}T12:00:00Z`))).balanceCents;
		const next = iso(new Date(Date.parse(nextDue()) + 9 * DAY));
		await edit(id, { balance: input(shown), shownOn, loan: { ...RATE, next } });
		expect((await amounts(id)).at(-1)).toEqual([balanceCents, 110_920, 30_000]);
	});

	it('keeps a payment due since a page opened the day the balance was entered', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		const next = iso(new Date(Date.parse(nextDue()) + 9 * DAY));
		await edit(id, { balance: '200000', shownOn: entered, loan: { ...RATE, next } });
		expect(await amounts(id)).toEqual([
			[20_000_000, 110_920, 30_000],
			[balanceCents, 110_920, 30_000]
		]);
	});

	it('is no longer tracked once the payment is cleared, or once it is no debt', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		await edit(id, { loan: { ...RATE, payment: '' } });
		// The form showed that balance: it stays, and so does the past.
		expect(await amounts(id)).toEqual([
			[20_000_000, 110_920, 30_000],
			[balanceCents, null, null]
		]);
		expect(await bothFigures(new Date(Date.now() + 70 * DAY))).toEqual([
			-balanceCents,
			-balanceCents
		]);
		await edit(id, { loan: { ...RATE, next: nextDue() } });
		await edit(id, { type: 'other', balance: '1' });
		expect((await amounts(id)).at(-1)).toEqual([100, null, null]);
		expect((await read(id)).debt).toBeNull();
	});

	it('is tracked after its type was changed for a past day, and the backup can be restored', async () => {
		const { id } = await createNetWorthAccount(userId, {
			name: DEBT.name,
			type: 'other',
			balance: '200000'
		});
		await edit(id, { balance: '200000', asOfDate: entered, loan: undefined });
		expect(await bothFigures()).toEqual([-20_000_000, -20_000_000]);
		await edit(id, {});
		expect((await amounts(id)).at(-1)).toEqual([20_000_000, 110_920, 30_000]);
		expect(await bothFigures()).toEqual([-20_000_000, -20_000_000]);
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		expect(parseBackupExport(file).success).toBe(true);
	});

	it('keeps its terms when the balance of its own day is corrected, whatever the hour', async () => {
		const id = await loan({ asOfDate: `${fifth(-6).slice(0, 8)}10`, loan: undefined });
		const { capturedAt, currency, exponent } = await prisma.netWorthSnapshot.findFirstOrThrow({
			where: { userId, accountId: id }
		});
		expect(capturedAt.getUTCHours()).toBe(12);
		await prisma.netWorthSnapshot.create({
			data: {
				userId,
				accountId: id,
				type: 'debt',
				balanceCents: 19_000_000,
				currency,
				exponent,
				capturedAt: new Date(`${entered}T18:00:00Z`),
				loanPaymentCents: 110_920,
				loanRatePpm: 30_000,
				loanFirstDueDate: '2020-01-05'
			}
		});
		await edit(id, { balance: '185000', asOfDate: entered, loan: undefined });
		expect((await amounts(id)).at(-1)).toEqual([18_500_000, 110_920, 30_000]);
	});

	it('refuses terms that never repay it, and stores nothing', async () => {
		const id = await loan();
		await expect(
			edit(id, { loan: { ...RATE, payment: '100', next: nextDue() } })
		).rejects.toMatchObject({ status: 400 });
		expect(await amounts(id)).toEqual([[20_000_000, 110_920, 30_000]]);
	});

	it('is out of reach of another member', async () => {
		const id = await loan();
		const other = await member();
		await expect(
			updateNetWorthAccount(other, id, { ...DEBT, balance: '1', loan: { ...RATE, payment: '1' } })
		).rejects.toMatchObject({ status: 404 });
		expect(await amounts(id)).toEqual([[20_000_000, 110_920, 30_000]]);
		expect(await readNetWorthAccounts(other)).toEqual([]);
	});
});

describe('a loan whose bank states the balance', () => {
	async function bucket() {
		const connection = await prisma.bankConnection.create({
			data: { userId, provider: 'mock', status: 'active' },
			select: { id: true }
		});
		const name = `Loan ${crypto.randomUUID()}`;
		return prisma.account.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name,
				source: 'bank_sync',
				bankConnectionId: connection.id
			},
			select: { id: true }
		});
	}

	it('keeps today’s balance and works nothing out once it is linked', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		await linkBankAccountToNetWorth(userId, (await bucket()).id, id);
		expect((await amounts(id)).at(-1)).toEqual([balanceCents, null, null]);
		const later = new Date(Date.now() + 70 * DAY);
		expect(await read(id, later)).toMatchObject({
			balanceCents,
			debt: { terms: null },
			synced: true
		});
		expect(await bothFigures(later)).toEqual([-balanceCents, -balanceCents]);
	});

	it('stops too when the bank comes back to an account already linked', async () => {
		const id = await loan();
		const { balanceCents } = await read(id);
		const { id: accountId } = await bucket();
		const { bankConnectionId } = await prisma.account.findUniqueOrThrow({
			where: { id: accountId }
		});
		await prisma.account.update({
			where: { id: accountId },
			data: { bankConnectionId: null, providerAccountId: 'provider-1', netWorthAccountId: id }
		});
		expect((await read(id)).debt?.terms).not.toBeNull();
		const { source, name } = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
		await resolveImportBucketAccount({
			userId,
			name,
			source,
			providerAccountId: 'provider-1',
			bankConnectionId
		} as Parameters<typeof resolveImportBucketAccount>[0]);
		expect(await read(id)).toMatchObject({ balanceCents, debt: { terms: null }, synced: true });
	});

	it('takes no terms while it is linked', async () => {
		const id = await loan({ loan: undefined });
		await linkBankAccountToNetWorth(userId, (await bucket()).id, id);
		await expect(
			updateNetWorthAccount(userId, id, {
				...DEBT,
				balance: '200000',
				loan: { ...RATE, next: nextDue() }
			})
		).rejects.toMatchObject({ status: 400 });
	});

	it('ends the terms at the first balance synced, even the same one', async () => {
		const id = await loan();
		await recordSyncedBalance(userId, id, 20_000_000, new Date(), DEFAULT_DENOMINATION);
		expect((await amounts(id)).at(-1)).toEqual([20_000_000, null, null]);
	});
});

describe('a loan, in a backup', () => {
	it('comes back as it was', async () => {
		await loan();
		const before = await bothFigures();
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		const other = await member();
		await restoreBackup(other, parseBackupExport(file).data!);
		userId = other;
		expect(await bothFigures()).toEqual(before);
		const [row] = await readNetWorthAccounts(userId);
		expect(row.debt).toMatchObject({ since: entered, terms: { paymentCents: 110_920 } });
	});

	it.each([
		{ loanPaymentCents: null },
		{ loanRatePpm: 1_000_001 },
		{ loanPaymentCents: 0 },
		{ loanPaymentCents: Number.MAX_SAFE_INTEGER },
		{ loanFirstDueDate: '2026-02-31' },
		{ type: 'savings' }
	])('is refused with %j', async (over) => {
		await loan();
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		Object.assign(file.netWorthSnapshots[0], over);
		expect(parseBackupExport(file).success).toBe(false);
	});
});

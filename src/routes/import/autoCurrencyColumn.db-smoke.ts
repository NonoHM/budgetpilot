import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { answerKeyFor } from '$lib/server/import/answerBinding';
import { createStatementAccount } from '$lib/server/accounts/service';
import { actions as importActions } from './+page.server';
import { actions as columnsActions } from './columns/+page.server';

/**
 * #1591: A RECOGNISED FILE WITH A CURRENCY COLUMN THE IMPORT DOES NOT READ BY NAME.
 *
 * `/import` imports a file the generic profile (or a remembered mapping) recognises without the
 * designation screen, so the detector that screen asks from (#1262) was never consulted: a `Ccy`
 * column reading USD on every row landed in a EUR account as two EUR rows, in silence. Measured
 * before the fix by this file's first test: status 200, two stored rows, both `EUR`.
 *
 * Now the file is sent to the designation screen with the Currency row prefilled, and nothing is
 * written. The calibration: the same column reading the account's own currency imports as before,
 * because the answer could not change a stored row and asking every month would cost the member a
 * question with one possible answer.
 *
 * db-smoke because the figure is stored rows.
 */

const GENERIC_CCY = (code: string) =>
	[
		'date;label;amount;Ccy',
		`2026-06-01;CB A;-10.00;${code}`,
		`2026-06-02;CB B;-20.00;${code}`
	].join('\n');
/** Headers no profile recognises, so only a remembered mapping reads them. */
const OPAQUE = (code: string) =>
	[
		'poste_1;poste_2;poste_3;Ccy',
		`2026-06-01;CB A;-10.00;${code}`,
		`2026-06-02;CB B;-20.00;${code}`
	].join('\n');

type ActionOutcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

function requestOf(path: string, userId: string, fields: Record<string, string | File>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return {
		locals: { user: { id: userId } },
		request: new Request(`http://localhost${path}`, { method: 'POST', body }),
		// One address per user: the import limiter counts per address too.
		getClientAddress: () => `client-${userId}`
	};
}

async function postImport(userId: string, text: string) {
	const file = fileOf(text);
	const event = requestOf('/import', userId, {
		csvFile: file,
		answersFor: await answerKeyFor(file)
	});
	return (await importActions.default!(
		event as unknown as Parameters<NonNullable<typeof importActions.default>>[0]
	)) as ActionOutcome;
}

async function seedUser(tag: string) {
	const user = await prisma.user.create({
		data: { email: `auto-ccy-${tag}-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const eur = await createStatementAccount({ userId: user.id, name: 'Compte courant' });
	return { userId: user.id, eurId: eur.id };
}

async function storedCurrencies(userId: string) {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		select: { currency: true },
		orderBy: { label: 'asc' }
	});
	return rows.map((row) => row.currency);
}

/** The Currency row the designation payload prefills, and the roles it carries. */
function designatedOf(outcome: ActionOutcome) {
	const designation = outcome.data?.designation as
		{ proposals: { designated: Record<string, number | null> } } | undefined;
	return designation?.proposals.designated;
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c3'.repeat(32);
});

describe('/import, a recognised file with an unnamed currency column (#1591)', () => {
	it('sends a USD `Ccy` column bound for a EUR account to the designation screen, writing nothing', async () => {
		const { userId } = await seedUser('usd');
		const outcome = await postImport(userId, GENERIC_CCY('USD'));

		expect(outcome.status).toBe(400);
		expect(outcome.data?.askCurrency).toBe(true);
		expect(designatedOf(outcome)?.currency).toBe(3);
		expect(await storedCurrencies(userId)).toEqual([]);
	});

	it('calibration: the same column reading the account currency imports as before', async () => {
		const { userId } = await seedUser('eur');
		const outcome = await postImport(userId, GENERIC_CCY('EUR'));

		expect(outcome.status).toBeUndefined();
		expect(await storedCurrencies(userId)).toEqual(['EUR', 'EUR']);
	});

	it('asks under a remembered mapping too, prefilled with its roles and the currency', async () => {
		const { userId, eurId } = await seedUser('mapped');
		// Remembered from a statement whose fourth column held no codes, as before #1262.
		const saved = (await columnsActions.default!(
			requestOf('/import/columns', userId, {
				csvFile: fileOf(OPAQUE('note')),
				hasHeaderRow: 'true',
				dateIndex: '0',
				labelIndex: '1',
				amountIndex: '2',
				accountId: eurId
			}) as unknown as Parameters<NonNullable<typeof columnsActions.default>>[0]
		)) as ActionOutcome;
		expect(saved.status).toBeUndefined();
		expect(await prisma.columnMapping.count({ where: { userId } })).toBe(1);
		await prisma.transaction.deleteMany({ where: { userId } });

		const outcome = await postImport(userId, OPAQUE('USD'));

		expect(outcome.status).toBe(400);
		expect(outcome.data?.askCurrency).toBe(true);
		expect(designatedOf(outcome)).toEqual({
			date: 0,
			label: 1,
			amount: 2,
			category: null,
			currency: 3
		});
		expect(await storedCurrencies(userId)).toEqual([]);
	});
});

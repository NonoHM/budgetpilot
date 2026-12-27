import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { N26_LEGACY_HEADERS, REAL_HEADERS } from '$lib/server/import/profiles/realHeaders.fixture';
import { POST } from './+server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * THE CREATE ENDPOINT, AND THE TWO THINGS A ONE-FIELD FORM HIDES.
 *
 * ## Mass assignment, which is exactly where nobody looks for it
 *
 * The sheet shows ONE field. That is an affordance, not a control: a request is a request whatever
 * the screen offered, and the fields this endpoint does not read are the ones an attacker would
 * want. `source` decides whether the row is a destination at all, `netWorthAccountId` reaches
 * another table, `archivedAt` hides a row from its owner, `institution` is written only by paths
 * that know the bank without asking, and `discriminant` is the fragment rank 1 later treats as
 * CERTAIN. A posted fragment would let a caller claim the identity of a statement they do not hold.
 *
 * Validated POSITIVELY, against a closed allow list at the server boundary, rather than by
 * stripping a deny list: a deny list is a claim about every field that exists today.
 *
 * ## Why it is `db-smoke`
 *
 * The assertions are about the ROW that was written, and about a row another user holds. A fake
 * decides what it returns, so « the create wrote only `name` » and « the fake ignored the rest »
 * are the same green. Only a real engine can be asked what is actually in the column.
 *
 * ## The 5xx standard
 *
 * The last audit drove 49 actions through two hostile passes with zero 5xx. Every refusal below is
 * a status the client can render and a sentence the user can act on. The final test asserts that as
 * a property over the whole battery rather than case by case, because the case that regresses is
 * the one nobody thought to list.
 */

let mine = '';
let other = '';
let foreignNetWorthAccountId = '';

/** A file whose fourth column is a constant eight-digit run, which is rank 1's grammar. */
const FILE_WITH_IDENTIFIER = [
	'Date;Libelle;Montant;Compte',
	'01/07/2026;CARREFOUR;-12,50;12345678',
	'02/07/2026;SNCF;-40,00;12345678'
].join('\n');

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

function requestOf(fields: Record<string, string | File>): Request {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return new Request('http://localhost/import/accounts', { method: 'POST', body });
}

/**
 * ONE ADDRESS PER USER, not one for the file (#693). This endpoint is rate limited alongside the
 * other two import doors, per user AND per address (`IMPORT_RATE_LIMIT_MAX_ATTEMPTS`, default 60,
 * in `auth/rateLimit.ts`). The users are created fresh each run, so the address was the one
 * dimension that carried over: with a fixed `127.0.0.1` and the default, the fifth run of this file
 * inside one window measured 7 of 8 tests red on 429s (SQLite, 2026-09-24),
 * and the eighth stayed green because a 429 is not a 5xx. The same shape the #600 work gives its
 * own import db-smoke. The value is hashed, never parsed.
 */
const clientAddressOf = (userId: string) => `client-${userId}`;

function eventOf(userId: string, fields: Record<string, string | File>) {
	return requestEvent({
		locals: { user: { id: userId } },
		request: requestOf(fields),
		getClientAddress: () => clientAddressOf(userId)
	});
}

async function bodyOf(response: Response): Promise<{ error?: string; account?: { id: string } }> {
	return (await response.json()) as { error?: string; account?: { id: string } };
}

/**
 * The limiter's HMAC key, as an EXPLICIT FIXTURE rather than a value added to the env stub.
 *
 * `vitest.db.env-stub.ts` is empty on purpose and says so: a db-smoke that needs a real secret
 * should fail loudly and then carry its own fixture, instead of that file growing defaults nobody
 * re-reads. This endpoint is rate limited alongside the other two import doors, so it needs one.
 */
beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'a1'.repeat(32);
});

beforeAll(async () => {
	const stamp = Date.now();
	const a = await prisma.user.create({
		data: { email: `endpoint-mine-${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const b = await prisma.user.create({
		data: { email: `endpoint-other-${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	mine = a.id;
	other = b.id;
	const theirNetWorth = await prisma.netWorthAccount.create({
		data: {
			userId: other,
			name: 'Leur patrimoine',
			type: 'checking',
			balanceCents: 0n,
			currency: 'EUR',
			exponent: 2
		},
		select: { id: true }
	});
	foreignNetWorthAccountId = theirNetWorth.id;
});

describe('creating an account from the designation screen', () => {
	it('creates the account and hands back the option the panel will show', async () => {
		// SEPARATES: « the endpoint creates and answers with the row » FROM « it creates and the
		// caller has to go looking ». The panel appends what comes back, so a missing figure here is
		// an option rendering an empty count rather than a failure anything catches.
		expect.assertions(4);
		const response = await POST(eventOf(mine, { name: 'Livret A' }));
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			account: { id: string; name: string; discriminant: string | null; transactionCount: number };
		};
		expect(body.account.name).toBe('Livret A');
		expect(body.account.transactionCount).toBe(0);
		expect(await prisma.account.count({ where: { userId: mine, name: 'Livret A' } })).toBe(1);
	});

	it('hands back the currency the created account holds (#600)', async () => {
		// SEPARATES: « the new option says its currency like every other » FROM « the freshly created
		// account is the one line in the panel with no currency », which the second contradiction
		// pass on #600 found (F3): the panel leads each line with the currency after a currency
		// refusal, and this option was appended without one. The figure is read back from the ROW,
		// so the answer cannot drift from what was written.
		expect.assertions(2);
		const response = await POST(eventOf(mine, { name: 'Compte en euros' }));
		const body = (await response.json()) as { account: { id: string; currency?: string } };
		const stored = await prisma.account.findUniqueOrThrow({
			where: { id: body.account.id },
			select: { currency: true }
		});
		expect(stored.currency).toBe('EUR');
		expect(body.account.currency).toBe(stored.currency);
	});

	it('cannot set a field the sheet does not show', async () => {
		// SEPARATES: « the create wrote only the name » FROM « a posted field reached the column ».
		// The calibration is the first assertion: the row EXISTS, so the nulls below are refusals
		// rather than the absence of a row, which would satisfy every one of them for free.
		expect.assertions(7);
		await POST(
			eventOf(mine, {
				name: 'Compte pirate',
				source: 'enablebanking',
				discriminant: '4417',
				netWorthAccountId: foreignNetWorthAccountId,
				archivedAt: new Date('2020-01-01T00:00:00.000Z').toISOString(),
				institution: 'Banque de France'
			})
		);
		const created = await prisma.account.findFirstOrThrow({
			where: { userId: mine, name: 'Compte pirate' }
		});
		expect(created.name).toBe('Compte pirate');
		expect(created.source).toBe('csv');
		expect(created.discriminant).toBeNull();
		expect(created.netWorthAccountId).toBeNull();
		expect(created.archivedAt).toBeNull();
		expect(created.institution).toBeNull();
		// And the foreign row it named is untouched, which is the assertion that says the reference
		// was never followed rather than merely never stored.
		expect(
			await prisma.netWorthAccount.count({ where: { id: foreignNetWorthAccountId, userId: other } })
		).toBe(1);
	});

	it('takes the fragment from the FILE it read, never from the field that names one', async () => {
		// SEPARATES: « the server derived the fragment from the bytes it parsed » FROM « the server
		// believed the request ». Both produce an account with a discriminant, and only one of them
		// can be trusted by rank 1, which treats the fragment as certain. The posted value is
		// deliberately DIFFERENT from the file's, so the two states have different answers.
		expect.assertions(2);
		await POST(
			eventOf(mine, {
				name: 'Compte lu',
				discriminant: '9999',
				csvFile: fileOf(FILE_WITH_IDENTIFIER)
			})
		);
		const created = await prisma.account.findFirstOrThrow({
			where: { userId: mine, name: 'Compte lu' }
		});
		expect(created.discriminant).toBe('5678');
		expect(created.discriminant).not.toBe('9999');
	});

	// The same, for N26's LEGACY layouts (`N26_LEGACY_HEADERS`), whose counterparty column is
	// spelled like an ordinary account number: `Account number`, `Kontonummer`, `Numéro de compte`.
	// Only the payee column in the same header row says whose it is. Synthetic one-row statements.
	it.each(N26_LEGACY_HEADERS)(
		'does not store the counterparty’s fragment from a %s statement (#702)',
		async (name, header) => {
			expect.assertions(2);
			const row =
				'"2026-08-01","Paul Mercier","FR7630001007941234567890185","Outgoing Transfer","","","-10.00","","",""';
			await POST(eventOf(mine, { name: `Compte ${name}`, csvFile: fileOf(`${header}\n${row}`) }));
			const created = await prisma.account.findFirstOrThrow({
				where: { userId: mine, name: `Compte ${name}` }
			});
			expect(created.name).toBe(`Compte ${name}`);
			expect(created.discriminant).toBeNull();
		}
	);

	it('does not store the counterparty’s fragment as the new account’s own (#702)', async () => {
		// SEPARATES: « the fragment is read from a column naming the holder's account » FROM « a
		// constant counterparty IBAN becomes the new account's discriminant », which rank 1 then
		// treats as CERTAIN on every later statement. N26's recorded header and row
		// (`realHeaders.fixture.ts`): a one-row statement, so `Partner Iban` is constant by
		// construction. The calibration is the row existing, so the null is a refusal to read the
		// column rather than the absence of a row.
		expect.assertions(2);
		const [, n26Header, n26Row] = REAL_HEADERS.find(([name]) => name === 'N26')!;
		await POST(eventOf(mine, { name: 'Compte N26', csvFile: fileOf(`${n26Header}\n${n26Row}`) }));
		const created = await prisma.account.findFirstOrThrow({
			where: { userId: mine, name: 'Compte N26' }
		});
		expect(created.name).toBe('Compte N26');
		expect(created.discriminant).toBeNull();
	});

	it('refuses a missing name, and says what to do', async () => {
		// SEPARATES: « the refusal is readable and the status is a client error » FROM « the field
		// was absent and something threw ». A 500 here is the regression this test exists to catch.
		expect.assertions(3);
		const response = await POST(eventOf(mine, {}));
		expect(response.status).toBe(400);
		const body = await bodyOf(response);
		expect(body.error).toBeTruthy();
		expect(body.account).toBeUndefined();
	});

	it('refuses a malformed body without reaching the database', async () => {
		// SEPARATES: « a body that is not a form is refused at the boundary » FROM « it reaches
		// `formData()` and throws ». `request.formData()` rejects on a body it cannot parse, and an
		// unhandled rejection in an endpoint is a 500.
		expect.assertions(2);
		const before = await prisma.account.count();
		const response = await POST(
			requestEvent({
				locals: { user: { id: mine } },
				getClientAddress: () => clientAddressOf(mine),
				request: new Request('http://localhost/import/accounts', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: '{"name":"x"'
				})
			})
		);
		expect(response.status).toBe(400);
		expect(await prisma.account.count()).toBe(before);
	});

	it('refuses a name this user already holds, folded', async () => {
		// SEPARATES: « the endpoint reports the service's refusal » FROM « it reports a generic
		// failure ». The sentence a user reads for a name they can fix must not be the sentence for
		// a failure they cannot, and only the reason carried through tells the two apart.
		expect.assertions(2);
		const response = await POST(eventOf(mine, { name: '  livret a  ' }));
		expect(response.status).toBe(400);
		expect(await prisma.account.count({ where: { userId: mine, name: '  livret a  ' } })).toBe(0);
	});

	it('refuses a fragment another of MY accounts already holds', async () => {
		// SEPARATES: « two accounts can never share a fragment » FROM « they can ». Rank 1's
		// precondition, asserted at the boundary that could break it: the same file read twice
		// creates one account and refuses the second.
		expect.assertions(2);
		const response = await POST(
			eventOf(mine, { name: 'Compte lu bis', csvFile: fileOf(FILE_WITH_IDENTIFIER) })
		);
		expect(response.status).toBe(400);
		expect(await prisma.account.count({ where: { userId: mine, discriminant: '5678' } })).toBe(1);
	});

	it('never answers a refusal with a server error, over the whole battery', async () => {
		// SEPARATES: « every refusal is a status the client renders » FROM « one of them is a 500 ».
		// Written as a property over the cases rather than case by case, because the case that
		// regresses is the one nobody thought to list. The last audit drove 49 actions through two
		// hostile passes with zero 5xx and that standard does not regress.
		//
		// THE CALIBRATION IS IN THE SAME PASS (#721). The limiter answers before the handler reads
		// anything, and its 429 is not a 5xx, so a battery refused wholesale by the limiter reported
		// « zero server errors » having read nothing: measured green with
		// `IMPORT_RATE_LIMIT_MAX_ATTEMPTS=1` while 10 of this file's 12 tests were red on 429s. So
		// each case must have got past the limiter, counted rather than assumed. The three figures
		// are asserted as ONE value so all three are always computed and shown, rather than the
		// second being skipped whenever the first is red.
		//
		// Break-checked on 2026-09-25 (SQLite), one clause each: the limiter forced to refuse
		// (`IMPORT_RATE_LIMIT_MAX_ATTEMPTS=1`) separates « the battery reached the handler » from « it
		// read only the limiter », and is red on `pastLimiter` 0 of 10; the handler's name refusal
		// answering 500 instead of 400 separates « no refusal is a server error » from « one is », and
		// is red on `serverErrors`.
		expect.assertions(1);
		const hostile: Record<string, string | File>[] = [
			{},
			{ name: '' },
			{ name: '   ' },
			{ name: 'x'.repeat(500) },
			{ name: 'Livret A' },
			{ name: 'Compte lu bis', csvFile: fileOf(FILE_WITH_IDENTIFIER) },
			{ name: 'Fichier vide', csvFile: fileOf('') },
			{ name: 'Fichier blanc', csvFile: fileOf('   ') },
			{ name: 'Nom nul' },
			{ name: '=SOMME(A1)' }
		];
		const statuses: number[] = [];
		for (const fields of hostile) {
			statuses.push((await POST(eventOf(mine, fields))).status);
		}
		// `sent` is the absolute figure beside the emptiness claim: a loop that ran zero times reports
		// zero 5xx just as loudly as one that ran ten. `pastLimiter` is the calibration: 429 is the
		// limiter's answer in `+server.ts` and the handler never gives it, so every other status was
		// produced by code that read the request.
		expect({
			sent: statuses.length,
			pastLimiter: statuses.filter((status) => status !== 429).length,
			serverErrors: statuses.filter((status) => status >= 500)
		}).toStrictEqual({ sent: 10, pastLimiter: 10, serverErrors: [] });
	});
});

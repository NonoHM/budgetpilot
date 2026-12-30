import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The two long lists of /admin (#1878), read on a real engine: what a search matches, which rows a
 * filter keeps and the order of the pages are the database's answers, not a fake's.
 */
vi.mock('$env/dynamic/private', () => ({ env: {} }));

const { prisma } = await import('$lib/server/db');
const { computeNameKey } = await import('$lib/server/naming/nameKey');
const { listMembers, readMemberFilter } = await import('./members');
const { listPendingInvitations, readInvitationFilter } = await import('./invitations');

/** In every address made here, so the rows of the other specs of this database stay out. */
const MARK = 'longlists';
const DAY_MS = 86_400_000;
const membersAt = (query: string) => {
	const params = new URLSearchParams(query);
	return listMembers(readMemberFilter(params), params.get('page'));
};
const invitationsAt = (query: string) => {
	const params = new URLSearchParams(query);
	return listPendingInvitations(readInvitationFilter(params), params.get('page'));
};
const names = (rows: { email: string | null }[]) =>
	rows.map(({ email }) => email?.replace(`.${MARK}@example.test`, ''));
const address = (name: string) => `${name}.${MARK}@example.test`;

async function clear() {
	const where = { email: { contains: MARK } };
	await prisma.transaction.deleteMany({ where: { user: where } });
	await prisma.invitation.deleteMany({ where });
	await prisma.user.deleteMany({ where });
}

beforeAll(async () => {
	await clear();
	// 52 members, created in the order of their number; the ids run the other way, so an order taken
	// from them shows.
	await prisma.user.createMany({
		data: Array.from({ length: 52 }, (_, i) => ({
			id: `${MARK}-member-${String(99 - i)}`,
			email: address(`m${String(i).padStart(2, '0')}`),
			passwordHash: 'x',
			role: i === 7 ? ('ADMIN' as const) : ('USER' as const),
			createdAt: new Date(Date.UTC(2020, 0, 1 + i))
		}))
	});
	const userId = `${MARK}-member-${99 - 3}`;
	const account = await prisma.account.create({
		data: { userId, name: 'Compte', currency: 'EUR', exponent: 2 },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	});
	await prisma.transaction.createMany({
		data: [1, 2, 3].map((n) => ({
			userId,
			accountId: account.id,
			categoryId: category.id,
			date: new Date(Date.UTC(2026, 0, n)),
			label: `KINO NOVA ${n}`,
			amountCents: -100 * n,
			currency: 'EUR',
			exponent: 2,
			source: 'manual'
		}))
	});
	const now = Date.now();
	const at = (days: number) => new Date(now + days * DAY_MS);
	// One open session and one open token; the others ended, one of them used last.
	await prisma.session.createMany({
		data: [
			{ expiresAt: at(1), lastSeenAt: new Date(Date.UTC(2026, 0, 1)) },
			{ expiresAt: at(1), lastSeenAt: new Date(Date.UTC(2026, 0, 3)), revokedAt: at(-1) },
			{ expiresAt: at(-1), lastSeenAt: new Date(Date.UTC(2026, 0, 2)) }
		].map((session, i) => ({ ...session, userId, tokenHash: `${MARK}-session-${i}` }))
	});
	await prisma.personalAccessToken.createMany({
		data: [
			{ expiresAt: at(1) },
			{ expiresAt: at(1), revokedAt: at(-1) },
			{ expiresAt: at(-1) }
		].map((token, i) => ({
			...token,
			userId,
			name: `Script ${i}`,
			tokenHash: `${MARK}-token-${i}`,
			scopes: '',
			createdAt: at(-2)
		}))
	});
	await prisma.user.update({
		where: { id: userId },
		data: { totpEnabled: true, forcePasswordChange: true }
	});
	const invitation = (name: string, days: number, extra: object = {}) => ({
		tokenHash: `${MARK}-${name}`,
		email: address(name),
		expiresAt: new Date(now + days * DAY_MS),
		createdAt: new Date(now + (days - 3) * DAY_MS),
		...extra
	});
	await prisma.invitation.createMany({
		data: [
			invitation('gone', -1),
			invitation('soon', 1),
			invitation('later', 2),
			invitation('used', 2, { usedAt: new Date(now) }),
			invitation('revoked', 2, { revokedAt: new Date(now) })
		]
	});
});
afterAll(clear);

describe('the members of the instance', () => {
	it('reads fifty at a time, the oldest first, and says how many there are', async () => {
		const first = await membersAt(`q=${MARK}`);
		expect(first.members).toHaveLength(50);
		expect(names(first.members).slice(0, 3)).toEqual(['m00', 'm01', 'm02']);
		expect(first.paging).toMatchObject({ total: 52, totalPages: 2, hasNext: true, more: false });

		const second = await membersAt(`q=${MARK}&page=2`);
		expect(names(second.members)).toEqual(['m50', 'm51']);
	});

	it('finds an address by any part of it, in capitals too', async () => {
		expect(names((await membersAt(`q=M07.${MARK.toUpperCase()}`)).members)).toEqual(['m07']);
		expect((await membersAt(`q=${MARK}-nobody`)).members).toEqual([]);
	});

	// #1905. SQLite ignores the capitals of a to z alone, PostgreSQL none by itself, MariaDB all.
	it('finds a member by the name they gave, whatever its capitals', async () => {
		const data = {
			firstName: 'Élodie',
			lastName: 'McMercier',
			birthDate: new Date('1985-03-12T00:00:00.000Z')
		};
		await prisma.user.update({ where: { email: address('m05') }, data });
		const found = async (typed: string) =>
			names((await membersAt(`q=${encodeURIComponent(`${typed} ${MARK}`)}`)).members);
		for (const typed of ['élodie', 'mcmercier', 'MERCIER', 'mercier élodie', 'm05 mercier'])
			expect(await found(typed), typed).toEqual(['m05']);
		// Each word has to be somewhere on the same account.
		expect(await found('élodie m07')).toEqual([]);
		expect((await membersAt(`q=m05.${MARK}`)).members[0]).toMatchObject(data);
	});

	it('keeps one role', async () => {
		expect(names((await membersAt(`q=${MARK}&role=ADMIN`)).members)).toEqual(['m07']);
		expect((await membersAt(`q=${MARK}&role=USER`)).paging.total).toBe(51);
		// Anything else is no filter, never an error.
		expect((await membersAt(`q=${MARK}&role=OWNER`)).paging.total).toBe(52);
	});

	it('counts what each member holds, and zero for who holds nothing', async () => {
		const { members } = await membersAt(`q=${MARK}`);
		const held = ({ transactionCount, categoryCount, budgetCount }: (typeof members)[number]) => [
			transactionCount,
			categoryCount,
			budgetCount
		];
		expect(held(members[3])).toEqual([3, 1, 0]);
		expect(held(members[4])).toEqual([0, 0, 0]);
	});

	it('tells the open sessions and tokens, the last use and how the account signs in', async () => {
		const { members } = await membersAt(`q=${MARK}`);
		expect(members[3]).toMatchObject({
			sessionCount: 1,
			tokenCount: 1,
			lastSeenAt: new Date(Date.UTC(2026, 0, 3)),
			twoFactor: true,
			mustChangePassword: true
		});
		expect(members[4]).toMatchObject({
			sessionCount: 0,
			tokenCount: 0,
			lastSeenAt: null,
			twoFactor: false,
			mustChangePassword: false
		});
	});

	// PostgreSQL refuses a NUL in a text; the page then answered 500.
	it('answers a search that holds a NUL', async () => {
		expect(names((await membersAt(`q=m07%00.${MARK}`)).members)).toEqual(['m07']);
	});
});

describe('the invitations that wait', () => {
	it('leaves out the used and the revoked, the newest first, and tells an expired one', async () => {
		const { invitations, paging } = await invitationsAt(`q=${MARK}`);
		expect(names(invitations)).toEqual(['later', 'soon', 'gone']);
		expect(invitations.map(({ expired }) => expired)).toEqual([false, false, true]);
		expect(paging.total).toBe(3);
	});

	it('keeps the valid ones, or the expired ones', async () => {
		const state = async (value: string) =>
			names((await invitationsAt(`q=${MARK}&state=${value}`)).invitations);
		expect(await state('valid')).toEqual(['later', 'soon']);
		expect(await state('expired')).toEqual(['gone']);
		expect(await state('other')).toEqual(['later', 'soon', 'gone']);
	});
});

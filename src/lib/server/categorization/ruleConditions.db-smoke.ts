import { env } from '$env/dynamic/private';
import { formatCents } from '$lib/domain/budget';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { MAX_TAGS_PER_TRANSACTION } from '$lib/domain/tags';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { previewCategoryRules } from './rules';
import { pruneOrphanTags } from '$lib/server/tags/service';
import { setBaseCurrency } from '$lib/server/money/totalsCurrency';
import { actions } from '../../../routes/rules/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1457: rule conditions (account, direction, amount) and the add-tags action, driven through the
 * /rules actions against a real engine. Every ownership claim here is a where clause, and a unit
 * fake decides what the engine returns.
 */

env.RATE_LIMIT_HASH_SECRET ??= 'c3'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const createdUserIds: string[] = [];

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

type Seed = {
	userId: string;
	main: string;
	savings: string;
	uncategorizedId: string;
	tagIds: string[];
	locals: { user: { id: string; email: string; role: string } };
};

async function account(userId: string, name: string, currency = 'EUR'): Promise<string> {
	const created = await prisma.account.create({
		data: { userId, name, nameKey: computeNameKey(name), source: 'csv', currency, exponent: 2 },
		select: { id: true }
	});
	return created.id;
}

async function seed(): Promise<Seed> {
	const email = `rule-conditions-smoke-${crypto.randomUUID()}@budgetpilot.invalid`;
	const { id: userId } = await prisma.user.create({
		data: { email, passwordHash: 'db-smoke-not-a-real-hash' },
		select: { id: true }
	});
	createdUserIds.push(userId);
	const [uncategorized] = await Promise.all(
		[UNCLASSIFIED_CATEGORY, 'Loisirs'].map((name) =>
			prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		)
	);
	const tagIds: string[] = [];
	for (let i = 0; i < MAX_TAGS_PER_TRANSACTION + 1; i++) {
		const name = `tag-${i}`;
		const tag = await prisma.tag.create({
			data: { userId, name, nameKey: computeNameKey(name), colorToken: 'clay' },
			select: { id: true }
		});
		tagIds.push(tag.id);
	}
	return {
		userId,
		main: await account(userId, 'Compte courant'),
		savings: await account(userId, 'Livret'),
		uncategorizedId: uncategorized.id,
		tagIds,
		locals: { user: { id: userId, email, role: 'user' } }
	};
}

async function row(
	s: Seed,
	label: string,
	amountCents: number,
	options: { accountId?: string; currency?: string; type?: 'income' | 'expense' } = {}
): Promise<string> {
	const created = await prisma.transaction.create({
		data: {
			...DEFAULT_DENOMINATION,
			currency: options.currency ?? 'EUR',
			userId: s.userId,
			accountId: options.accountId ?? s.main,
			categoryId: s.uncategorizedId,
			date: new Date(Date.UTC(2026, 2, 20)),
			label,
			amountCents: BigInt(amountCents),
			type: options.type ?? (amountCents < 0 ? 'expense' : 'income'),
			source: 'csv'
		},
		select: { id: true }
	});
	return created.id;
}

type Outcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function post(
	s: Seed,
	action: 'create' | 'update' | 'apply' | 'delete',
	fields: [string, string][]
): Promise<Outcome> {
	const formData = new FormData();
	for (const [name, value] of fields) formData.append(name, value);
	return (await (actions[action] as (event: unknown) => unknown)(
		requestEvent({
			locals: s.locals,
			request: new Request(`http://localhost/rules?/${action}`, { method: 'POST', body: formData })
		})
	)) as Outcome;
}

const base: [string, string][] = [
	['name', 'Cinema'],
	['matchText', 'CINEMA'],
	['targetCategory', 'Loisirs']
];

async function pinOf(id: string): Promise<string | null> {
	const found = await prisma.transaction.findUniqueOrThrow({
		where: { id },
		select: { manualCategory: true }
	});
	return found.manualCategory;
}

async function tagsOf(id: string): Promise<string[]> {
	const links = await prisma.transactionTag.findMany({
		where: { transactionId: id },
		select: { tagId: true }
	});
	return links.map((link) => link.tagId).sort();
}

describe('rule conditions (#1457)', () => {
	it('categorises only the rows on the rule account, in its direction and amount range', async () => {
		const s = await seed();
		const hit = await row(s, 'CINEMA PATHE', -2500);
		const otherAccount = await row(s, 'CINEMA PATHE', -2500, { accountId: s.savings });
		const credit = await row(s, 'CINEMA PATHE', 2500);
		const tooBig = await row(s, 'CINEMA PATHE', -5001);
		const otherCurrency = await row(s, 'CINEMA PATHE', -2500, { currency: 'USD' });

		const created = await post(s, 'create', [
			...base,
			['accountId', s.main],
			['direction', 'debit'],
			['amountMin', '10'],
			['amountMax', '50'],
			['tags', 'tag-0']
		]);
		expect(created.status).toBeUndefined();

		const preview = await previewCategoryRules(s.userId);
		await post(s, 'apply', []);

		expect(await pinOf(hit)).toBe('Loisirs');
		expect(await tagsOf(hit)).toEqual([s.tagIds[0]]);
		for (const id of [otherAccount, credit, tooBig, otherCurrency]) {
			expect(await pinOf(id)).toBeNull();
			expect(await tagsOf(id)).toEqual([]);
		}
		// The preview counts exactly what the apply wrote.
		expect(preview.count).toBe(1);
	});

	it('stores the amount pair in the account denomination', async () => {
		const s = await seed();
		await post(s, 'create', [...base, ['accountId', s.main], ['amountMax', '12,5']]);
		const rule = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: {
				amountMinMinor: true,
				amountMaxMinor: true,
				amountCurrency: true,
				amountExponent: true
			}
		});
		expect([
			rule.amountMinMinor,
			rule.amountMaxMinor,
			rule.amountCurrency,
			rule.amountExponent
		]).toEqual([null, 1250, 'EUR', 2]);
	});

	it('still categorises a row at the tag cap and adds no tag past it', async () => {
		const s = await seed();
		const full = await row(s, 'CINEMA UGC', -1000);
		await prisma.transactionTag.createMany({
			data: s.tagIds
				.slice(0, MAX_TAGS_PER_TRANSACTION)
				.map((tagId) => ({ transactionId: full, tagId }))
		});
		const tagged = await row(s, 'CINEMA UGC', -1000);
		await prisma.transactionTag.create({
			data: { transactionId: tagged, tagId: s.tagIds[MAX_TAGS_PER_TRANSACTION] }
		});

		await post(s, 'create', [...base, ['tags', `tag-${MAX_TAGS_PER_TRANSACTION}`]]);
		await post(s, 'apply', []);

		expect(await pinOf(full)).toBe('Loisirs');
		expect(await tagsOf(full)).toHaveLength(MAX_TAGS_PER_TRANSACTION);
		expect(await tagsOf(full)).not.toContain(s.tagIds[MAX_TAGS_PER_TRANSACTION]);
		// Already linked: no duplicate pair, no failure.
		expect(await tagsOf(tagged)).toEqual([s.tagIds[MAX_TAGS_PER_TRANSACTION]]);
		expect(await pinOf(tagged)).toBe('Loisirs');
	});

	it('refuses another member account as not found, and writes no rule', async () => {
		const s = await seed();
		const other = await seed();

		const foreignAccount = await post(s, 'create', [...base, ['accountId', other.main]]);
		expect(foreignAccount.status).toBe(404);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	it('links a tag of the member, never another member tag of the same name', async () => {
		const s = await seed();
		const other = await seed();
		await post(s, 'create', [...base, ['tags', 'tag-0\nNouveau']]);
		const links = await prisma.categoryRuleTag.findMany({
			where: { rule: { userId: s.userId } },
			select: { tag: { select: { userId: true, name: true } } }
		});
		expect(links.map((link) => link.tag.name).sort()).toEqual(['Nouveau', 'tag-0']);
		expect(links.every((link) => link.tag.userId === s.userId)).toBe(true);
		expect(links.some((link) => link.tag.userId === other.userId)).toBe(false);
	});

	it('refuses a reversed range and an unknown direction', async () => {
		const s = await seed();
		const reversed = await post(s, 'create', [...base, ['amountMin', '50'], ['amountMax', '10']]);
		expect(reversed.status).toBe(400);
		const direction = await post(s, 'create', [...base, ['direction', 'sideways']]);
		expect(direction.status).toBe(400);
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});

	it('takes an amount of ten billion, and names that limit when it refuses more (#1741)', async () => {
		const s = await seed();
		const refused = await post(s, 'create', [...base, ['amountMax', '10000000000,01']]);
		expect(refused).toMatchObject({
			status: 400,
			data: {
				error: m.rules_error_invalid_amount({
					max: formatCents(1_000_000_000_000, undefined, DEFAULT_DENOMINATION)
				})
			}
		});
		const kept = await post(s, 'create', [...base, ['amountMax', '10000000000']]);
		expect(kept.status).toBeUndefined();
		const rule = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { amountMaxMinor: true }
		});
		expect(Number(rule.amountMaxMinor)).toBe(1_000_000_000_000);
	});

	it('replaces the tag set and the conditions on update', async () => {
		const s = await seed();
		await post(s, 'create', [...base, ['accountId', s.main], ['tags', 'tag-0\ntag-1']]);
		const { id } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { id: true }
		});
		const updated = await post(s, 'update', [['id', id], ...base, ['tags', 'tag-2']]);
		expect(updated.status).toBeUndefined();
		const rule = await prisma.categoryRule.findUniqueOrThrow({
			where: { id },
			select: { accountId: true, tags: { select: { tagId: true } } }
		});
		expect(rule).toEqual({ accountId: null, tags: [{ tagId: s.tagIds[2] }] });
	});

	it('dies with its account rather than widening to every account', async () => {
		const s = await seed();
		await post(s, 'create', [...base, ['accountId', s.savings]]);
		await prisma.account.delete({ where: { id: s.savings } });
		expect(await prisma.categoryRule.count({ where: { userId: s.userId } })).toBe(0);
	});
	it('keeps a tag a rule adds when the last row carrying it lets go', async () => {
		// SEPARATES « the orphan prune spares a tag a rule names » FROM « the prune deletes it and
		// the rule's link cascades away », leaving a rule that silently stops tagging.
		const s = await seed();
		await post(s, 'create', [...base, ['tags', 'tag-0']]);
		expect(await pruneOrphanTags(s.userId, [s.tagIds[0]])).toBe(0);
		const rule = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { tags: { select: { tagId: true } } }
		});
		expect(rule.tags).toEqual([{ tagId: s.tagIds[0] }]);
	});
	it('matches nothing when the stored direction is outside the closed list', async () => {
		// SEPARATES « an unknown stored direction disables the rule » FROM « it reads as no
		// direction », which WIDENS a hand-edited or later-version rule to both signs.
		const s = await seed();
		const id = await row(s, 'CINEMA PATHE', -2500);
		await post(s, 'create', base);
		await prisma.categoryRule.updateMany({
			where: { userId: s.userId },
			data: { direction: 'sideways' }
		});
		await post(s, 'apply', []);
		expect(await pinOf(id)).toBeNull();
	});

	it('never links a tag of another member that a planted link points at', async () => {
		// SEPARATES « the apply re-reads the rule's tags under userId » FROM « it trusts the link
		// table », which no form writes across members but a hand-edited database could.
		const s = await seed();
		const other = await seed();
		const id = await row(s, 'CINEMA PATHE', -2500);
		await post(s, 'create', base);
		const { id: ruleId } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { id: true }
		});
		await prisma.categoryRuleTag.create({ data: { ruleId, tagId: other.tagIds[0] } });
		await post(s, 'apply', []);
		expect(await pinOf(id)).toBe('Loisirs');
		expect(await tagsOf(id)).toEqual([]);
	});
	it('creates no tag for an update refused as not found', async () => {
		// SEPARATES « ownership is checked before the tags are resolved » FROM « a made-up or
		// foreign rule id still leaves the posted tag names behind as orphan tags ».
		const s = await seed();
		const other = await seed();
		await post(other, 'create', base);
		const { id: foreignId } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: other.userId },
			select: { id: true }
		});
		const before = await prisma.tag.count({ where: { userId: s.userId } });
		const refused = await post(s, 'update', [['id', foreignId], ...base, ['tags', 'Planted']]);
		expect(refused.status).toBe(404);
		expect(await prisma.tag.count({ where: { userId: s.userId } })).toBe(before);
	});

	it('deletes a tag an edit takes off the rule when nothing else carries it', async () => {
		// SEPARATES « an edit prunes the tags it lets go of » FROM « they stay forever, since the
		// prune only ever runs on the ids a transaction edit removed ».
		const s = await seed();
		await post(s, 'create', [...base, ['tags', 'Fleeting']]);
		const { id } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { id: true }
		});
		await post(s, 'update', [['id', id], ...base]);
		expect(await prisma.tag.count({ where: { userId: s.userId, name: 'Fleeting' } })).toBe(0);
		// A seeded tag a row still carries is kept: the prune spares what is in use.
		const kept = await row(s, 'CINEMA PATHE', -2500);
		await prisma.transactionTag.create({ data: { transactionId: kept, tagId: s.tagIds[0] } });
		await post(s, 'update', [['id', id], ...base, ['tags', 'tag-0']]);
		await post(s, 'update', [['id', id], ...base]);
		expect(await prisma.tag.count({ where: { id: s.tagIds[0] } })).toBe(1);
	});
	it('keeps the bounds in the unit they were written in when an edit leaves them alone', async () => {
		// SEPARATES « an update re-reads the shown amount in the rule's own stored unit » FROM « it
		// re-reads it in the base currency of today », which silently moves a EUR bound onto USD
		// rows, or refuses the save outright once the base has no fraction (JPY).
		const s = await seed();
		await post(s, 'create', [...base, ['amountMin', '12,50']]);
		const { id } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { id: true }
		});
		await setBaseCurrency(s.userId, 'JPY');
		const saved = await post(s, 'update', [['id', id], ...base, ['amountMin', '12,50']]);
		expect(saved.status).toBeUndefined();
		const rule = await prisma.categoryRule.findUniqueOrThrow({
			where: { id },
			select: { amountMinMinor: true, amountCurrency: true, amountExponent: true }
		});
		expect(JSON.parse(JSON.stringify(rule))).toEqual({
			amountMinMinor: 1250,
			amountCurrency: 'EUR',
			amountExponent: 2
		});
	});

	it("reads the form's « any » choices as no condition", async () => {
		// SEPARATES « « any » is the form's word for no condition » FROM « it reaches the closed
		// list », where the direction is refused and the account resolves to nothing (404).
		const s = await seed();
		const created = await post(s, 'create', [...base, ['accountId', 'any'], ['direction', 'any']]);
		expect(created.status).toBeUndefined();
		const rule = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { accountId: true, direction: true }
		});
		expect(rule).toEqual({ accountId: null, direction: null });
	});
	it('meets Money out on an imported expense, stored as its magnitude', async () => {
		// SEPARATES « the direction is the row's kind » FROM « it is the stored sign »: the import
		// writes Math.abs(amount) and the direction in `type` (persist.ts), the shape of every
		// imported row, which a signed fixture never reaches.
		const s = await seed();
		const imported = await row(s, 'CINEMA PATHE', 2500, { type: 'expense' });
		const refund = await row(s, 'CINEMA PATHE', 2500, { type: 'income' });
		await post(s, 'create', [...base, ['direction', 'debit'], ['amountMin', '10']]);
		await post(s, 'apply', []);
		expect(await pinOf(imported)).toBe('Loisirs');
		expect(await pinOf(refund)).toBeNull();
	});

	it('deletes a tag only its deleted rule carried', async () => {
		// SEPARATES « deleting a rule prunes the tags it let go of » FROM « a tag created in the
		// rule dialog, on no transaction, outlives the rule forever », as an edit already prunes.
		const s = await seed();
		await post(s, 'create', [...base, ['tags', 'Fleeting\ntag-0']]);
		const { id } = await prisma.categoryRule.findFirstOrThrow({
			where: { userId: s.userId },
			select: { id: true }
		});
		const kept = await row(s, 'CINEMA PATHE', -2500);
		await prisma.transactionTag.create({ data: { transactionId: kept, tagId: s.tagIds[0] } });
		await post(s, 'delete', [['id', id]]);
		expect(await prisma.tag.count({ where: { userId: s.userId, name: 'Fleeting' } })).toBe(0);
		expect(await prisma.tag.count({ where: { id: s.tagIds[0] } })).toBe(1);
	});
});

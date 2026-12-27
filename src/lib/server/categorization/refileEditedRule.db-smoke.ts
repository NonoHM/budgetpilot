import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { actions } from '../../../routes/rules/+page.server';
import { applyCategoryRules, previewCategoryRules } from './rules';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1619: an edited rule reaches the rows it already filed. After a save, /rules offers « Apply to
 * N transactions »: N counts the rows this rule wins and would change, the member's own pins
 * excluded, and the apply writes exactly those. Driven through the /rules actions on a real engine.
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
	accountId: string;
	uncategorizedId: string;
	locals: { user: { id: string; email: string; role: string } };
};

async function seed(): Promise<Seed> {
	const email = `refile-edited-rule-${crypto.randomUUID()}@budgetpilot.invalid`;
	const { id: userId } = await prisma.user.create({
		data: { email, passwordHash: 'db-smoke-not-a-real-hash' },
		select: { id: true }
	});
	createdUserIds.push(userId);
	const [uncategorized] = await Promise.all(
		[UNCLASSIFIED_CATEGORY, 'Loisirs', 'Sorties'].map((name) =>
			prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		)
	);
	const { id: accountId } = await prisma.account.create({
		data: {
			userId,
			name: 'Compte courant',
			nameKey: computeNameKey('Compte courant'),
			source: 'csv',
			currency: 'EUR',
			exponent: 2
		},
		select: { id: true }
	});
	return {
		userId,
		accountId,
		uncategorizedId: uncategorized.id,
		locals: { user: { id: userId, email, role: 'user' } }
	};
}

async function row(s: Seed, label: string, day = 20): Promise<string> {
	const created = await prisma.transaction.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId: s.userId,
			accountId: s.accountId,
			categoryId: s.uncategorizedId,
			date: new Date(Date.UTC(2026, 2, day)),
			label,
			amountCents: BigInt(-1200),
			type: 'expense',
			source: 'csv'
		},
		select: { id: true }
	});
	return created.id;
}

type Outcome = { status?: number; data?: Record<string, unknown> } & Record<string, unknown>;

async function post(
	s: Seed,
	action: 'create' | 'update' | 'apply' | 'applyRuleToPast',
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

const cinema: [string, string][] = [
	['name', 'Cinema'],
	['matchText', 'CINEMA'],
	['targetCategory', 'Loisirs']
];

/** A rule created and applied once: its rows now carry a rule pin, as after months of use. */
async function filedRule(s: Seed, fields: [string, string][] = cinema): Promise<string> {
	await post(s, 'create', fields);
	await post(s, 'apply', []);
	const rule = await prisma.categoryRule.findFirstOrThrow({
		where: { userId: s.userId, name: fields[0][1] },
		select: { id: true }
	});
	return rule.id;
}

/** What the page posts after an edit: the rule, and the tags the edit added to it. */
function applyFields(updated: Outcome): [string, string][] {
	const edited = updated.editedRule as { id: string; addedTagIds: string[] };
	return [
		['ruleId', edited.id],
		...edited.addedTagIds.map((id): [string, string] => ['tagId', id])
	];
}

async function stateOf(id: string) {
	const found = await prisma.transaction.findUniqueOrThrow({
		where: { id },
		select: {
			manualCategory: true,
			manualCategorySource: true,
			natureManual: true,
			tags: { select: { tag: { select: { name: true } } } }
		}
	});
	return {
		pin: found.manualCategory,
		by: found.manualCategorySource,
		nature: found.natureManual,
		tags: found.tags.map((link) => link.tag.name).sort()
	};
}

describe('apply an edited rule to the rows it already filed (#1619)', () => {
	it('tags the rows the rule filed once a tag is added, and counts exactly those', async () => {
		const s = await seed();
		const a = await row(s, 'CINEMA PATHE', 2);
		const b = await row(s, 'CINEMA UGC', 3);
		const ruleId = await filedRule(s);
		expect((await stateOf(a)).by).toBe('rule');

		const updated = await post(s, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 2 });

		const applied = await post(s, 'applyRuleToPast', applyFields(updated));
		expect(applied.appliedCount).toBe(2);
		for (const id of [a, b]) {
			expect(await stateOf(id)).toEqual({
				pin: 'Loisirs',
				by: 'rule',
				nature: null,
				tags: ['Vacances']
			});
		}
	});

	it('refiles the rows it filed when the edit changes its category', async () => {
		const s = await seed();
		const a = await row(s, 'CINEMA PATHE');
		const ruleId = await filedRule(s);
		const target: [string, string][] = [
			['name', 'Cinema'],
			['matchText', 'CINEMA'],
			['targetCategory', 'Sorties']
		];
		const updated = await post(s, 'update', [['id', ruleId], ...target]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 1 });
		await post(s, 'applyRuleToPast', [['ruleId', ruleId]]);
		expect(await stateOf(a)).toMatchObject({ pin: 'Sorties', by: 'rule' });
	});

	// « Your corrections always win »: a member pin, or a proposal the member accepted, is theirs.
	it('never counts nor touches a row the member filed or accepted', async () => {
		const s = await seed();
		const member = await row(s, 'CINEMA PATHE', 2);
		const accepted = await row(s, 'CINEMA UGC', 3);
		const ruleId = await filedRule(s);
		await prisma.transaction.update({
			where: { id: member },
			data: manualCategoryUpdate('Sorties', 'member')
		});
		await prisma.transaction.update({
			where: { id: accepted },
			data: manualCategoryUpdate('Loisirs', 'acceptedSuggestion')
		});

		const updated = await post(s, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 0 });
		const applied = await post(s, 'applyRuleToPast', applyFields(updated));
		expect(applied.appliedCount).toBe(0);
		expect(await stateOf(member)).toMatchObject({ pin: 'Sorties', by: 'member', tags: [] });
		expect(await stateOf(accepted)).toMatchObject({ by: 'acceptedSuggestion', tags: [] });
	});

	// A pin changed by a writer that does not stamp its author (1.3, after a rollback) keeps the
	// old « rule » source for another key: its author is unknown, so it is not a rule's to change.
	it('never touches a row whose rule author is stale', async () => {
		const s = await seed();
		const stale = await row(s, 'CINEMA PATHE');
		const ruleId = await filedRule(s);
		await prisma.transaction.update({
			where: { id: stale },
			data: { manualCategory: 'Sorties', manualCategoryKey: computeNameKey('Sorties') }
		});

		const updated = await post(s, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 0 });
		await post(s, 'applyRuleToPast', applyFields(updated));
		expect(await stateOf(stale)).toMatchObject({ pin: 'Sorties', tags: [] });
	});

	it('leaves to an older rule the rows that rule still wins', async () => {
		const s = await seed();
		const pathe = await row(s, 'CINEMA PATHE');
		await filedRule(s, [
			['name', 'Pathe'],
			['matchText', 'PATHE'],
			['targetCategory', 'Sorties']
		]);
		const ugc = await row(s, 'CINEMA UGC');
		const ruleId = await filedRule(s);

		const updated = await post(s, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 1 });
		await post(s, 'applyRuleToPast', applyFields(updated));
		expect(await stateOf(pathe)).toMatchObject({ pin: 'Sorties', tags: [] });
		expect(await stateOf(ugc)).toMatchObject({ pin: 'Loisirs', tags: ['Vacances'] });
	});

	// The count is a promise: a row the rule already left as it would leave it is not « applied ».
	it('counts nothing once the rows are up to date, and a second apply writes nothing', async () => {
		const s = await seed();
		await row(s, 'CINEMA PATHE');
		const ruleId = await filedRule(s);
		const unchanged = await post(s, 'update', [['id', ruleId], ...cinema]);
		expect(unchanged.editedRule).toMatchObject({ id: ruleId, pastCount: 0 });

		const updated = await post(s, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);
		expect((await post(s, 'applyRuleToPast', applyFields(updated))).appliedCount).toBe(1);
		expect((await post(s, 'applyRuleToPast', applyFields(updated))).appliedCount).toBe(0);
	});

	// The rule set this nature itself on its first run: a set nature does not lock its own row out.
	it('tags the rows of a rule that also sets a nature', async () => {
		const s = await seed();
		const a = await row(s, 'CINEMA PATHE');
		const withNature: [string, string][] = [...cinema, ['targetNature', 'spending']];
		const ruleId = await filedRule(s, withNature);
		const before = await stateOf(a);
		expect(before.nature).not.toBeNull();

		const updated = await post(s, 'update', [['id', ruleId], ...withNature, ['tags', 'Vacances']]);
		expect((await post(s, 'applyRuleToPast', applyFields(updated))).appliedCount).toBe(1);
		expect(await stateOf(a)).toMatchObject({ nature: before.nature, tags: ['Vacances'] });
	});

	// Contradiction pass F1: tag links carry no author, so a tag the member took off a filed row is
	// theirs. Only a tag this edit added reaches the rows the rule already filed.
	it('never puts back a rule tag the member removed, and adds only the tags the edit added', async () => {
		const s = await seed();
		const a = await row(s, 'CINEMA PATHE');
		const tagged: [string, string][] = [...cinema, ['tags', 'Sortie']];
		const ruleId = await filedRule(s, tagged);
		expect((await stateOf(a)).tags).toEqual(['Sortie']);
		await prisma.transactionTag.deleteMany({ where: { transactionId: a } });

		const renamed = await post(s, 'update', [['id', ruleId], ...tagged]);
		expect(renamed.editedRule).toMatchObject({ id: ruleId, pastCount: 0 });

		const added = await post(s, 'update', [
			['id', ruleId],
			...cinema,
			['tags', 'Sortie\nVacances']
		]);
		expect(added.editedRule).toMatchObject({ id: ruleId, pastCount: 1 });
		await post(s, 'applyRuleToPast', applyFields(added));
		expect((await stateOf(a)).tags).toEqual(['Vacances']);
	});

	// Contradiction pass F2 and F3: the nature column carries no author either, so the nature of a
	// row the rule already filed is left as it stands, whether the member reset it or the edit
	// changed the rule's nature; the category and the added tags still reach it.
	it('leaves the nature of a filed row alone, and still refiles it when the rule nature changed', async () => {
		const s = await seed();
		const reset = await row(s, 'CINEMA PATHE', 2);
		const kept = await row(s, 'CINEMA UGC', 3);
		const ruleId = await filedRule(s, [...cinema, ['targetNature', 'spending']]);
		await prisma.transaction.update({ where: { id: reset }, data: { natureManual: null } });

		const updated = await post(s, 'update', [
			['id', ruleId],
			['name', 'Cinema'],
			['matchText', 'CINEMA'],
			['targetCategory', 'Sorties'],
			['targetNature', 'fee']
		]);
		expect(updated.editedRule).toMatchObject({ id: ruleId, pastCount: 2 });
		expect((await post(s, 'applyRuleToPast', [['ruleId', ruleId]])).appliedCount).toBe(2);
		expect(await stateOf(reset)).toMatchObject({ pin: 'Sorties', nature: null });
		expect(await stateOf(kept)).toMatchObject({ pin: 'Sorties', nature: 'spending' });
	});

	it("refuses another member's rule as not found and an empty id as invalid", async () => {
		const owner = await seed();
		const intruder = await seed();
		const a = await row(owner, 'CINEMA PATHE');
		const ruleId = await filedRule(owner);
		await post(owner, 'update', [['id', ruleId], ...cinema, ['tags', 'Vacances']]);

		const stolen = await post(intruder, 'applyRuleToPast', [['ruleId', ruleId]]);
		expect(stolen.status).toBe(404);
		expect((await stateOf(a)).tags).toEqual([]);
		expect((await post(owner, 'applyRuleToPast', [['ruleId', '']])).status).toBe(400);
	});
});

describe('#1614: the preview counts what Apply writes', () => {
	it('skips a row whose nature the member set only where the rule sets a nature', async () => {
		const s = await seed();
		await post(s, 'create', [...cinema, ['targetNature', 'spending']]);
		await post(s, 'create', [
			['name', 'Theatre'],
			['matchText', 'THEATRE'],
			['targetCategory', 'Sorties']
		]);
		const plain = await row(s, 'CINEMA A');
		const pinned = await row(s, 'CINEMA B');
		const pinnedNoRuleNature = await row(s, 'THEATRE C');
		await prisma.transaction.updateMany({
			where: { id: { in: [pinned, pinnedNoRuleNature] }, userId: s.userId },
			data: { natureManual: 'transfer' }
		});

		const preview = await previewCategoryRules(s.userId);
		expect(preview.count).toBe(2);
		expect(preview.examples.map((item) => item.transactionId).sort()).toEqual(
			[plain, pinnedNoRuleNature].sort()
		);
		expect(await applyCategoryRules(s.userId)).toBe(2);
	});
});

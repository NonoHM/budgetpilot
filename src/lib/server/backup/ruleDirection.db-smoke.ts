import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import * as m from '$lib/paraglide/messages';
import { load as rulesLoad } from '../../../routes/rules/+page.server';
import { buildBackupExport } from './export';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1615: a stored rule direction outside the closed list matches nothing. /rules says so on the
 * rule, and the export refuses, naming it, rather than write a file the restore refuses whole.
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

const userIds: string[] = [];

async function member(directions: (string | null)[]): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `rule-direction-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	userIds.push(id);
	for (const [index, direction] of directions.entries()) {
		await prisma.categoryRule.create({
			data: {
				userId: id,
				name: `Rule ${index}`,
				matchText: 'CINEMA',
				targetCategory: 'Loisirs',
				direction
			}
		});
	}
	return id;
}

let broken: string;
let sound: string;

beforeAll(async () => {
	broken = await member([null, 'sideways']);
	sound = await member([null, 'debit', 'credit']);
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: userIds } } });
});

describe('#1615: a rule with an unknown stored direction', () => {
	it('is flagged on /rules, and only it', async () => {
		const data = (await rulesLoad(
			requestEvent({
				locals: { user: { id: broken, email: 'x@budgetpilot.invalid', role: 'USER' } },
				url: new URL('http://localhost/rules')
			})
		)) as { rules: { name: string; unknownDirection: boolean }[] };

		expect(data.rules.map((rule) => [rule.name, rule.unknownDirection]).sort()).toEqual([
			['Rule 0', false],
			['Rule 1', true]
		]);
	});

	it('makes the export refuse, naming the rule', async () => {
		await expect(buildBackupExport(broken)).rejects.toMatchObject({
			status: 409,
			body: { message: m.backup_export_error_rule_direction_one({ names: 'Rule 1' }) }
		});
	});

	it('leaves another member export whole', async () => {
		const backup = await buildBackupExport(sound);
		expect(backup.categoryRules.map((rule) => rule.direction).sort()).toEqual([
			'credit',
			'debit',
			null
		]);
	});
});

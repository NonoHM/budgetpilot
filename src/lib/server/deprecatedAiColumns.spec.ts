import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Prisma } from './database/generated/sqlite/browser';
import { searchableSourceFiles } from './security/sourceScan';

/**
 * THE TWO AI PREFERENCE COLUMNS ARE DROPPED (#1195, closing #1011, decision record #1009).
 *
 * `User.aiInsightsEnabled` and `User.aiIncludeLabels` lost their last reader in 1.3 (#1010) and were
 * `@ignore`d in 1.4 (#1011), GitLab's « Ignoring the column (release M) » (docs.gitlab.com, « Avoiding
 * downtime in migrations »). 1.5 takes the next two steps at once: the migration drops both columns
 * and the schemas stop declaring them. The 1.4 client never reads or writes them, so a rollback from
 * 1.5 to 1.4 still works; a rollback to 1.3, whose client writes and selects both, does not (P2022).
 *
 * Each test separates two states:
 * - no schema names either field or column: « dropped » from « still declared »;
 * - the generated client has neither field: « Prisma generates none » from our belief that it does;
 * - no tracked code names either: « gone » from « a reader came back ». Migrations are history and
 *   keep both names, so they are the one exclusion.
 * The database side (both columns absent after `migrate deploy`, a whole-row read and a create still
 * work) is `src/lib/server/database/droppedAiColumns.db-smoke.ts`, on each engine.
 */

const SCHEMAS = [
	'prisma/schema.prisma',
	'prisma/schema.postgresql.prisma',
	'prisma/schema.mysql.prisma'
];

/** Either spelling, as an identifier or inside a string (raw SQL, a select written as text). */
const NAMED = /\b(?:deprecatedAi|ai)(?:InsightsEnabled|IncludeLabels)\b/g;

/** Code a reader could live in. Prose (docs, the changelog) may name a column; it reads nothing. */
const CODE = ['.ts', '.svelte', '.js', '.mjs', '.cjs', '.sh', '.yml', '.yaml', '.prisma'];

/** Migrations are history, and the specs that guard the drop must name what they guard. */
const HISTORY = [
	/^prisma\/migrations\//,
	/^src\/lib\/server\/deprecatedAiColumns\.spec\.ts$/,
	/^src\/lib\/server\/database\/droppedAiColumns\.db-smoke\.ts$/
];

function namesIn(text: string): number {
	return [...text.matchAll(NAMED)].length;
}

describe('the dropped AI preference columns (#1195)', () => {
	it.each(SCHEMAS)('%s declares neither field nor column', (schema) => {
		const text = readFileSync(schema, 'utf8');
		// A field every User has, so an empty or wrong file cannot pass for « dropped ».
		expect(text).toContain('passwordHash ');
		expect(namesIn(text)).toBe(0);
	});

	it('the generated client has neither field', () => {
		const fields = Object.keys(Prisma.UserScalarFieldEnum);
		expect(fields, `${fields.length} User fields in the client`).toContain('passwordHash');
		expect(fields.filter((name) => namesIn(name) > 0)).toEqual([]);
	});

	it('the detector finds a name in each spelling it claims to cover', () => {
		// Calibration in the same run: the same matcher the sweep uses, on one line per spelling.
		const planted = [
			'select: { aiInsightsEnabled: true }',
			'data: { aiIncludeLabels: false }',
			'user.deprecatedAiInsightsEnabled',
			'SELECT "deprecatedAiIncludeLabels" FROM "User"'
		];
		expect(planted.map(namesIn)).toEqual([1, 1, 1, 1]);
		expect(namesIn('const aiInsightsEnabledness = 1; // aiInsights')).toBe(0);
	});

	it('no tracked code names either field or either column', () => {
		const files = searchableSourceFiles()
			.filter((path) => CODE.some((extension) => path.endsWith(extension)))
			.filter((path) => !HISTORY.some((pattern) => pattern.test(path)));
		const hits = files
			.map((path) => ({ path, count: namesIn(readFileSync(path, 'utf8')) }))
			.filter((entry) => entry.count > 0);
		// The population, beside the finding: a sweep over no files would also report none.
		expect(files.length, 'tracked code files read').toBeGreaterThan(500);
		expect(
			files.filter((path) => path.startsWith('prisma/schema')),
			'the schemas are swept'
		).toHaveLength(3);
		expect(hits, `${files.length} files read`).toEqual([]);
	});
});

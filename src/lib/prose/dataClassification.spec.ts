import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The table « Every stored column, by level » of `docs/explanation/data-classification.md` holds
 * each stored column of `prisma/schema.prisma` exactly once (#852, #1582).
 *
 * It drifted for four weeks unseen: eleven models had no row, and a column nobody classified is one
 * nobody decided whether to encrypt, log or export. The level itself stays a judgment made by
 * reading; what is checked is that someone made one.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(`${ROOT}${path}`, 'utf8');
const LEVELS = ['Secret', 'Financial', 'Personal', 'Pseudonymous', 'Operational'];

/** The stored columns of each model: every field whose type is not another model. */
function storedColumns(schema: string): Map<string, string[]> {
	const models = [...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)];
	const names = new Set(models.map(([, name]) => name));
	return new Map(
		models.map(([, name, body]) => [
			name,
			[...body.matchAll(/^[ \t]+(\w+)[ \t]+(\w+)/gm)]
				.filter(([, , type]) => !names.has(type))
				.map(([, column]) => column)
		])
	);
}

const cellsOf = (line: string) =>
	line
		.trim()
		.replace(/^\||\|$/g, '')
		.split('|')
		.map((cell) => cell.trim());

function problems(schema: string, page: string): string[] {
	const section = page.split(/^## /m).find((part) => part.startsWith('Every stored column')) ?? '';
	const [header, , ...rows] = section
		.split('\n')
		.filter((line) => line.startsWith('|'))
		.map(cellsOf);
	const found: string[] = [];
	if (header?.join() !== ['Model', ...LEVELS].join()) found.push('the table header changed');

	const stored = storedColumns(schema);
	const seen = new Set<string>();
	for (const [title, ...levels] of rows) {
		const [, model, count] = /^`(\w+)` \((\d+)\)$/.exec(title) ?? [];
		const columns = stored.get(model);
		if (!columns) {
			found.push(`${title}: no such model`);
			continue;
		}
		if (seen.has(model)) found.push(`${model}: two rows`);
		seen.add(model);
		const listed = levels.flatMap((cell) => [...cell.matchAll(/`(\w+)`/g)].map(([, name]) => name));
		for (const column of columns)
			if (!listed.includes(column)) found.push(`${model}.${column}: not classified`);
		for (const column of new Set(listed)) {
			if (!columns.includes(column)) found.push(`${model}.${column}: not in the schema`);
			if (listed.filter((name) => name === column).length > 1)
				found.push(`${model}.${column}: classified twice`);
		}
		if (Number(count) !== columns.length)
			found.push(`${model}: says ${count} columns, stores ${columns.length}`);
	}
	for (const model of stored.keys()) if (!seen.has(model)) found.push(`${model}: no row`);
	return found;
}

describe('the data classification covers the schema', () => {
	const schema = read('prisma/schema.prisma');
	const page = read('docs/explanation/data-classification.md');

	it('gives every stored column one level, and lists nothing else', () => {
		expect(problems(schema, page)).toEqual([]);
	});

	it('reads every model of the schema', () => {
		const stored = storedColumns(schema);
		expect(stored.size).toBe(schema.match(/^model /gm)?.length);
		// An enum column is stored, a relation is not.
		expect(stored.get('Transaction')).toContain('natureManual');
		expect(stored.get('Transaction')).not.toContain('transferPair');
	});

	it.each([
		[
			'a new column',
			schema.replace(/^model Tag \{/m, 'model Tag {\n  planted String'),
			page,
			'Tag.planted: not classified'
		],
		['a new model', `${schema}\nmodel Planted {\n  id String @id\n}\n`, page, 'Planted: no row'],
		[
			'a column that left',
			schema.replace(/^ {2}colorToken .*\n/m, ''),
			page,
			'Tag.colorToken: not in the schema'
		],
		[
			'a column at two levels',
			schema,
			page.replace(/^(\| `Tag` \(\d+\) +\|)/m, '$1 `colorToken`'),
			'Tag.colorToken: classified twice'
		],
		[
			'a wrong count',
			schema,
			page.replace(/^\| `Tag` \(\d+\)/m, '| `Tag` (99)'),
			'Tag: says 99 columns, stores 7'
		]
	])('names %s', (_, plantedSchema, plantedPage, expected) => {
		expect(problems(plantedSchema, plantedPage)).toContain(expected);
	});
});

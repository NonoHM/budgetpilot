import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => [] as string[]);
vi.mock('$lib/server/db', () => ({
	prisma: new Proxy(
		{},
		{ get: (_, model: string) => ({ findFirst: async () => (asked.push(model), null) }) }
	)
}));

import { readNeed } from './referenceRates';

/** The rate tables hold what the question is about, not a currency someone uses. */
const RATES = ['ReferenceRate', 'MemberRate'];

/**
 * A currency held in a table that is not asked stops the rates once it is the last foreign one, and
 * what needed them goes quiet (#1458). The list comes from the schema, so a new table fails here.
 */
describe('readNeed', () => {
	it('asks every table of the schema that carries a currency', async () => {
		const schema = readFileSync('prisma/schema.prisma', 'utf8');
		const carriers = [...schema.matchAll(/^model (\w+) \{([^}]*)\}/gm)]
			.filter(([, , body]) => /^\s+(currency|baseCurrency|quotedCurrency)\s/m.test(body))
			.map(([, name]) => name)
			.filter((name) => !RATES.includes(name))
			.map((name) => name[0].toLowerCase() + name.slice(1));
		expect(carriers.length).toBeGreaterThan(5);
		expect(await readNeed()).toBeNull();
		expect([...asked].sort()).toEqual(carriers.sort());
	});
});

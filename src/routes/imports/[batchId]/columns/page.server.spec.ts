import { afterEach, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const sample = vi.hoisted(() => ({
	date: new Date(0),
	label: 'RF00005',
	amountCents: 2490,
	currency: 'EUR',
	exponent: 2,
	type: 'expense',
	category: null
}));
vi.mock('$lib/server/db', () => ({
	prisma: {
		importBatch: {
			findFirst: async () => ({
				id: 'batch-123456',
				fileName: 'releve.csv',
				rowCount: 1,
				createdAt: new Date('2026-06-24T10:00:00.000Z'),
				columnMapping: {
					id: 'mapping-1',
					matchBy: 'names',
					dateColumn: 'Date',
					labelColumn: 'Libellé',
					amountColumn: 'Montant',
					categoryColumn: null,
					dateIndex: 0,
					labelIndex: 1,
					amountIndex: 2,
					categoryIndex: null,
					columnCount: 3,
					createdAt: new Date('2026-06-24T10:00:00.000Z'),
					useCount: 1,
					dateLayer: null,
					labelLayer: null,
					amountLayer: null,
					categoryLayer: null,
					layersKey: null,
					amountSign: null,
					amountSignAccountId: null
				}
			})
		},
		transaction: { findFirst: async () => sample }
	}
}));

import { load } from './+page.server';

afterEach(() => vi.unstubAllEnvs());

// #2025: this date is there to be checked against the statement.
it.each(['America/Los_Angeles', 'Pacific/Auckland'])(
	'shows the day the row holds, whatever the zone of the server (%s)',
	async (zone) => {
		vi.stubEnv('TZ', zone);
		expect(new Date().getTimezoneOffset()).not.toBe(0);
		for (const at of ['2026-06-17T00:00:00.000Z', '2026-06-17T23:59:59.999Z']) {
			sample.date = new Date(at);
			const data = await load(
				requestEvent({
					locals: { user: { id: 'user-a' } },
					params: { batchId: 'batch-123456' }
				}) as never
			);
			expect(JSON.stringify(data)).toContain('17/06/2026');
		}
	}
);

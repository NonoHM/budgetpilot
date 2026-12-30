import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * A receipt's row cascades with its transaction, its file does not (#1459). So every deletion that
 * can take a transaction, directly or through its member or its account, first notes the files
 * (`queueReceiptFiles`), or says here why it leaves none. A new deletion fails until it does.
 *
 * Read by delegate name, like `sensitiveDeleteDoors.spec.ts`, whose premises hold here too.
 */
const DELETION = /\b(?:transaction|user|account)\s*\.delete(?:Many)?\(/g;

const DOORS: Record<string, { deletions: number; notes: string }> = {
	'src/lib/server/accounts/reconciliation.ts': { deletions: 1, notes: 'queueReceiptFiles(' },
	// The purge. The files whose receipts come back are kept, the others are queued with them.
	'src/lib/server/backup/import.ts': { deletions: 2, notes: 'takeHeldReceipts(' },
	'src/lib/server/import/deleteBatch.ts': { deletions: 1, notes: 'queueReceiptFiles(' },
	// Merged accounts: their transactions are moved to the one that stays before they go.
	'src/lib/server/naming/backfill.ts': {
		deletions: 1,
		notes: 'transaction.updateMany({ where: { userId, accountId: { in: loserIds } }'
	},
	// One transaction, for its page and for the API.
	'src/lib/server/transactions/delete.ts': { deletions: 1, notes: 'queueReceiptFiles(' },
	// The transactions, then the member.
	'src/routes/admin/+page.server.ts': { deletions: 2, notes: 'queueReceiptFiles(' },
	'src/routes/settings/+page.server.ts': { deletions: 2, notes: 'queueReceiptFiles(' }
};

const code = (path: string) =>
	readFileSync(path, 'utf8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\/\/.*$/gm, '')
		.replace(/\s+/g, ' ');

const measured = Object.fromEntries(
	execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
		.split('\n')
		.filter((path) => path.endsWith('.ts'))
		.filter((path) => !/\.spec\.ts$|\.db-smoke\.ts$|\/paraglide\/|\/generated\//.test(path))
		.map((path) => [path, code(path).match(DELETION)?.length ?? 0] as const)
		.filter(([, count]) => count > 0)
);

describe('every deletion of a transaction notes the files of its receipts', () => {
	it('knows every file that deletes one, and how many times', () => {
		expect(measured).toEqual(
			Object.fromEntries(Object.entries(DOORS).map(([path, { deletions }]) => [path, deletions]))
		);
	});

	it('finds the note before the first deletion of each', () => {
		const unnoted = Object.entries(DOORS).filter(([path, { notes }]) => {
			const source = code(path);
			const at = source.indexOf(notes);
			return at === -1 || at > source.search(DELETION);
		});
		expect(unnoted.map(([path]) => path)).toEqual([]);
	});

	// `queueReceiptFiles` takes the lock itself; this door reads the balance before it calls.
	it('takes the lock before the first read of the door that reads first', () => {
		const source = code('src/lib/server/accounts/reconciliation.ts');
		const door = source.slice(source.indexOf('async function tryAdjustGap'));
		const lock = door.indexOf('lockMember(tx');
		expect(lock).toBeGreaterThan(0);
		expect(lock).toBeLessThan(door.indexOf('computedBalance(tx'));
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readBackupArchive } from '$lib/domain/receipts/archive';
import { requestEvent } from '$lib/testing/requestEvent';

const backup = vi.hoisted(() => ({
	buildBackupExport: vi.fn()
}));

vi.mock('$lib/server/backup/export', () => backup);
const receiptFiles = vi.hoisted(() => ({ archivedReceiptFiles: vi.fn() }));
vi.mock('$lib/server/receipts/backup', () => receiptFiles);
const limiter = vi.hoisted(() => ({ claimExport: vi.fn() }));
vi.mock('$lib/server/auth/rateLimit', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/auth/rateLimit')>()),
	claimExport: limiter.claimExport
}));
// Every line the route writes, captured instead of printed (L4b-2 reads `sensitive_read`).
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
}));
// The log pseudonyms import the limiter, which imports the database; nothing here queries it.
vi.mock('$lib/server/db', () => ({ prisma: {} }));

const { GET } = await import('./+server');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');

describe('GET /settings/export', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		limiter.claimExport.mockResolvedValue(null);
	});

	it("refuse l'accès sans utilisateur connecté", async () => {
		expect.assertions(2);

		await expect(GET(requestEvent() as never)).rejects.toBeTruthy();
		expect(backup.buildBackupExport).not.toHaveBeenCalled();
	});

	it("construit l'export du user connecté uniquement (pas de userId client)", async () => {
		expect.assertions(2);

		backup.buildBackupExport.mockResolvedValue({
			formatVersion: 1,
			exportedAt: '2026-07-01T00:00:00.000Z',
			userEmail: 'user-a@example.test',
			accounts: [],
			categories: [],
			importBatches: [],
			transactions: [],
			monthlyBudgets: [],
			categoryRules: [],
			categorizationRules: [],
			categoryNatureMappings: [],
			receipts: []
		});

		await GET(
			requestEvent({
				locals: { user: { id: 'user-a', email: 'user-a@example.test', role: 'USER' } }
			}) as never
		);

		expect(backup.buildBackupExport).toHaveBeenCalledWith('user-a');
		expect(backup.buildBackupExport).toHaveBeenCalledTimes(1);
	});

	// The same limit as the CSV: this one is the heavier of the two (#822).
	it('refuses past the export limit, before building anything, and logs it', async () => {
		limiter.claimExport.mockResolvedValue({ counter: 'subject' });

		await expect(
			GET(requestEvent({ locals: { user: { id: 'user-a' } } }) as never)
		).rejects.toMatchObject({ status: 429 });
		expect(backup.buildBackupExport).not.toHaveBeenCalled();
		expect(logWriter.log.mock.calls.map(([line]) => line.attributes)).toEqual([
			{
				'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
				'budgetpilot.ratelimit.kind': 'EXPORT',
				'budgetpilot.ratelimit.counter': 'subject'
			}
		]);
	});

	it('sends a browser refused by the limit back to the card, not to a bare error page', async () => {
		limiter.claimExport.mockResolvedValue({ counter: 'subject' });
		const request = new Request('http://localhost/settings/export', {
			headers: { accept: 'text/html,*/*;q=0.8' }
		});

		await expect(
			GET(requestEvent({ request, locals: { user: { id: 'user-a' } } }) as never)
		).rejects.toMatchObject({ status: 303, location: '/settings?view=data&backup=limit' });
		expect(backup.buildBackupExport).not.toHaveBeenCalled();
	});

	it('answers a zip holding the JSON and the files when there is a receipt', async () => {
		const payload = { formatVersion: 1, transactions: [], receipts: [{ id: 'receipt-1' }] };
		backup.buildBackupExport.mockResolvedValue(payload);
		receiptFiles.archivedReceiptFiles.mockImplementation(async function* () {
			yield { name: 'receipts/2026-07-01_ticket_receipt-1.png', bytes: new Uint8Array([1, 2, 3]) };
		});

		const response = await GET(requestEvent({ locals: { user: { id: 'user-a' } } }) as never);

		expect(response.headers.get('Content-Type')).toBe('application/zip');
		expect(response.headers.get('Content-Disposition')).toMatch(/\.zip"$/);
		expect(receiptFiles.archivedReceiptFiles).toHaveBeenCalledWith('user-a', payload.receipts);
		const archive = await readBackupArchive(await response.blob());
		expect(JSON.parse(await archive!.json.text())).toEqual(payload);
		expect(archive!.receipts.map(({ size }) => size)).toEqual([3]);
	});

	it('retourne le JSON en pièce jointe téléchargeable', async () => {
		expect.assertions(4);

		const payload = {
			formatVersion: 1,
			exportedAt: '2026-07-01T00:00:00.000Z',
			userEmail: 'user-a@example.test',
			accounts: [],
			categories: [],
			importBatches: [],
			transactions: [],
			monthlyBudgets: [],
			categoryRules: [],
			categorizationRules: [],
			categoryNatureMappings: [],
			receipts: []
		};
		backup.buildBackupExport.mockResolvedValue(payload);

		const response = await GET(
			requestEvent({
				locals: { user: { id: 'user-a', email: 'user-a@example.test', role: 'USER' } }
			}) as never
		);

		expect(response.headers.get('Content-Type')).toBe('application/json');
		expect(response.headers.get('Content-Disposition')).toContain('attachment');
		expect(response.headers.get('Content-Disposition')).toContain('.json');
		expect(await response.json()).toEqual(payload);
	});
});

/**
 * L4b-2 (#250): a served backup writes `sensitive_read` with the bucket of the transactions it
 * carries. Wire names as literals, as in `logging/data.spec.ts`.
 */
describe('L4b-2: the backup export writes sensitive_read', () => {
	it('one line with the bucket of the transactions in the file', async () => {
		vi.clearAllMocks();
		limiter.claimExport.mockResolvedValue(null);
		backup.buildBackupExport.mockResolvedValue({
			formatVersion: 1,
			transactions: Array.from({ length: 150 }, (_, i) => ({ id: `tx-${i}` })),
			receipts: []
		});
		await GET(
			requestEvent({
				locals: { user: { id: 'user-a', email: 'user-a@example.test', role: 'USER' } }
			}) as never
		);
		expect(
			logWriter.log.mock.calls
				.map(([line]) => line as { event: string })
				.filter((line) => line.event === 'sensitive_read')
		).toEqual([
			{
				event: 'sensitive_read',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
					'budgetpilot.data.export': 'backup',
					'budgetpilot.data.scope': 'account_records',
					'budgetpilot.data.transactions_exported': '100-999'
				}
			}
		]);
	});

	it('and the bucket of the receipt files beside it', async () => {
		vi.clearAllMocks();
		limiter.claimExport.mockResolvedValue(null);
		receiptFiles.archivedReceiptFiles.mockReturnValue([]);
		backup.buildBackupExport.mockResolvedValue({
			formatVersion: 1,
			transactions: [{ id: 'tx-1' }],
			receipts: Array.from({ length: 12 }, (_, i) => ({ id: `receipt-${i}` }))
		});
		await GET(requestEvent({ locals: { user: { id: 'user-a' } } }) as never);
		expect(logWriter.log.mock.calls.map(([line]) => line.attributes)).toEqual([
			expect.objectContaining({
				'budgetpilot.data.export': 'backup',
				'budgetpilot.data.receipts_exported': '10-99'
			})
		]);
	});
});

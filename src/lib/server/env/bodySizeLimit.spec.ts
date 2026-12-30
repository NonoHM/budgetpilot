import { describe, expect, it, vi } from 'vitest';
import { bodySizeLimitAtStart, largestUploadBytes } from './bodySizeLimit';
import { SETTINGS } from './settings';

/** #1738: Compose files written before 1.7 pin 21 MB, which a larger backup would never pass. */
describe('the request limit at start', () => {
	it('leaves room for the largest backup in place of the 21 MB earlier versions shipped', () => {
		const raised = Number(bodySizeLimitAtStart('21000000'));
		expect(raised).toBe((SETTINGS.BP_BACKUP_MAX_MB.max + 1) * 1_000_000);
	});

	it.each([undefined, '', '20000000', '21000001', '50M', '0'])(
		'leaves %s, which someone else chose',
		(written) => expect(bodySizeLimitAtStart(written)).toBe(written)
	);
});

it.each([
	// The adapter's own default, when none is written.
	[undefined, 512 * 1024 * 0.9],
	['41000000', 40_000_000],
	['21M', 21 * 1024 * 1024 - 1_000_000],
	// Read by the adapter too, and once taken here for no limit at all.
	['2e7', 19_000_000],
	['19.5M', 19.5 * 1024 * 1024 - 1_000_000],
	// Room for the form in a small limit as well.
	['2000000', 1_800_000]
])('reads the room %s leaves for a file, as the adapter does', (written, bytes) => {
	vi.stubEnv('BODY_SIZE_LIMIT', written);
	expect(largestUploadBytes()).toBeCloseTo(bytes);
	vi.unstubAllEnvs();
});

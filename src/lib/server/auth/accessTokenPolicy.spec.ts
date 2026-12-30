import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	assertApiConfigured,
	assertApiTokenLifeConfigured,
	apiTakesChanges,
	assertApiAssistantConfigured,
	assistantsAllowed,
	isApiOn,
	tokenLife
} from './accessTokenPolicy';

afterEach(() => vi.unstubAllEnvs());

describe('what the instance decides about the API', () => {
	it('is on, with tokens of a day to a year, when nothing is written', () => {
		for (const name of ['BP_API', 'BP_API_TOKEN_MIN_DAYS', 'BP_API_TOKEN_MAX_DAYS']) {
			vi.stubEnv(name, '');
		}
		expect([isApiOn(), tokenLife()]).toEqual([true, { min: 1, max: 365 }]);
	});

	it('refuses a switch it cannot read rather than leaving the API open', () => {
		vi.stubEnv('BP_API', 'of');
		expect(assertApiConfigured).toThrow('BP_API must be one of on, read_only, off');
		expect(isApiOn).toThrow();
	});

	it('reads and changes when on, reads alone when read_only, and does neither when off', () => {
		const answers = ['on', 'read_only', 'off'].map((value) => {
			vi.stubEnv('BP_API', value);
			return [isApiOn(), apiTakesChanges()];
		});
		expect(answers).toEqual([
			[true, true],
			[true, false],
			[false, false]
		]);
	});

	it('gives an assistant what its own setting says, and never more than the API gives (#1636)', () => {
		const rights = (api: string, assistant: string) => {
			vi.stubEnv('BP_API', api);
			vi.stubEnv('BP_API_ASSISTANT', assistant);
			return [assistantsAllowed(), apiTakesChanges({ assistant: true }), apiTakesChanges()];
		};
		expect(rights('on', '')).toEqual([true, true, true]);
		expect(rights('on', 'on')).toEqual([true, true, true]);
		expect(rights('on', 'read_only')).toEqual([true, false, true]);
		expect(rights('on', 'off')).toEqual([false, false, true]);
		expect(rights('read_only', 'on')).toEqual([true, false, false]);
	});

	it('refuses a setting for assistants it cannot read', () => {
		vi.stubEnv('BP_API_ASSISTANT', 'readonly');
		expect(assertApiAssistantConfigured).toThrow(
			'BP_API_ASSISTANT must be one of on, read_only, off'
		);
		expect(assistantsAllowed).toThrow();
	});

	it('refuses a shortest life above the longest, and takes them equal', () => {
		vi.stubEnv('BP_API_TOKEN_MIN_DAYS', '31');
		vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '30');
		expect(assertApiTokenLifeConfigured).toThrow(
			'BP_API_TOKEN_MIN_DAYS=31 is above BP_API_TOKEN_MAX_DAYS=30'
		);
		vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '31');
		expect(assertApiTokenLifeConfigured).not.toThrow();
	});
});

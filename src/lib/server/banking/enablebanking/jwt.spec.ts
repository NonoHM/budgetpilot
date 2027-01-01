import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loggableError } from '$lib/server/errors';
import { createEnableBankingJwt, getEnableBankingCredentials } from './jwt';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_PRIVATE_KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

let tmpDir: string | undefined;

afterEach(() => {
	if (tmpDir) {
		rmSync(tmpDir, { recursive: true, force: true });
		tmpDir = undefined;
	}
});

function writeTempPemFile(content: string): string {
	tmpDir = mkdtempSync(join(tmpdir(), 'enablebanking-jwt-'));
	const filePath = join(tmpDir, 'key.pem');
	writeFileSync(filePath, content, 'utf8');
	return filePath;
}

describe('getEnableBankingCredentials — inline key', () => {
	it('returns the credentials from ENABLE_BANKING_PRIVATE_KEY, decoding literal "\\n" sequences', () => {
		const literalNewlines = TEST_PRIVATE_KEY_PEM.replace(/\n/g, '\\n');
		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_APP_ID: 'test-app',
			ENABLE_BANKING_PRIVATE_KEY: literalNewlines
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toEqual({ appId: 'test-app', privateKeyPem: TEST_PRIVATE_KEY_PEM });
	});
});

describe('getEnableBankingCredentials — ENABLE_BANKING_PRIVATE_KEY_PATH', () => {
	it('reads the PEM from an absolute file path', () => {
		const filePath = writeTempPemFile(TEST_PRIVATE_KEY_PEM);

		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_APP_ID: 'test-app',
			ENABLE_BANKING_PRIVATE_KEY_PATH: filePath
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toEqual({ appId: 'test-app', privateKeyPem: TEST_PRIVATE_KEY_PEM.trim() });
	});

	it('resolves a relative file path against process.cwd()', () => {
		const filePath = writeTempPemFile(TEST_PRIVATE_KEY_PEM);
		const relativePath = relative(process.cwd(), filePath);

		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_APP_ID: 'test-app',
			ENABLE_BANKING_PRIVATE_KEY_PATH: relativePath
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toEqual({ appId: 'test-app', privateKeyPem: TEST_PRIVATE_KEY_PEM.trim() });
	});

	it('throws when both ENABLE_BANKING_PRIVATE_KEY and ENABLE_BANKING_PRIVATE_KEY_PATH are set', () => {
		const filePath = writeTempPemFile(TEST_PRIVATE_KEY_PEM);

		expect(() =>
			getEnableBankingCredentials({
				ENABLE_BANKING_APP_ID: 'test-app',
				ENABLE_BANKING_PRIVATE_KEY: TEST_PRIVATE_KEY_PEM,
				ENABLE_BANKING_PRIVATE_KEY_PATH: filePath
			} as unknown as NodeJS.ProcessEnv)
		).toThrow(/ENABLE_BANKING_PRIVATE_KEY.*ENABLE_BANKING_PRIVATE_KEY_PATH.*not both/);
	});

	it('names the variable and never its value when the file is missing', () => {
		tmpDir = mkdtempSync(join(tmpdir(), 'enablebanking-jwt-'));
		const missingPath = join(tmpDir, 'does-not-exist.pem');

		try {
			getEnableBankingCredentials({
				ENABLE_BANKING_APP_ID: 'test-app',
				ENABLE_BANKING_PRIVATE_KEY_PATH: missingPath
			} as unknown as NodeJS.ProcessEnv);
			throw new Error('expected getEnableBankingCredentials to throw');
		} catch (caught) {
			const message = (caught as Error).message;
			expect(message).toContain('ENABLE_BANKING_PRIVATE_KEY_PATH');
			expect(message).not.toContain(missingPath);
			expect(message).not.toContain('PRIVATE KEY');
			expect(message).not.toContain(TEST_PRIVATE_KEY_PEM);
		}
	});
});

// #2022: the message reaches the log, and the two variables are easy to swap.
describe('getEnableBankingCredentials — a key pasted in ENABLE_BANKING_PRIVATE_KEY_PATH', () => {
	it('puts no part of the key in what the log may say', () => {
		let caught: unknown;
		try {
			getEnableBankingCredentials({
				ENABLE_BANKING_APP_ID: 'test-app',
				ENABLE_BANKING_PRIVATE_KEY_PATH: TEST_PRIVATE_KEY_PEM
			} as unknown as NodeJS.ProcessEnv);
		} catch (error) {
			caught = error;
		}
		const line = loggableError(caught);
		expect(line.message).toContain('ENABLE_BANKING_PRIVATE_KEY_PATH');
		for (const part of TEST_PRIVATE_KEY_PEM.split('\n').filter(Boolean)) {
			expect(line.message).not.toContain(part);
		}
	});
});

describe('getEnableBankingCredentials — unconfigured', () => {
	it('returns null when neither ENABLE_BANKING_PRIVATE_KEY nor ENABLE_BANKING_PRIVATE_KEY_PATH is set', () => {
		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_APP_ID: 'test-app'
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toBeNull();
	});

	it('returns null when the key env vars are set to empty strings', () => {
		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_APP_ID: 'test-app',
			ENABLE_BANKING_PRIVATE_KEY: '',
			ENABLE_BANKING_PRIVATE_KEY_PATH: ''
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toBeNull();
	});

	it('returns null when ENABLE_BANKING_APP_ID is missing, even with a valid inline key', () => {
		const credentials = getEnableBankingCredentials({
			ENABLE_BANKING_PRIVATE_KEY: TEST_PRIVATE_KEY_PEM
		} as unknown as NodeJS.ProcessEnv);

		expect(credentials).toBeNull();
	});
});

/** #2022: a key pasted wrong was logged nowhere, and read « Invalid operation » on screen. */
describe('createEnableBankingJwt with a key it cannot read', () => {
	it('names the settings in the log, and no part of the key', async () => {
		const caught: unknown = await createEnableBankingJwt({
			appId: 'test-app',
			privateKeyPem: 'KEYPART-3f1c'
		}).catch((error: unknown) => error);

		expect(loggableError(caught)).toEqual({
			name: 'EnableBankingConfigurationError',
			message: expect.stringContaining('ENABLE_BANKING_PRIVATE_KEY')
		});
		expect(JSON.stringify(loggableError(caught))).not.toContain('KEYPART');
	});
});

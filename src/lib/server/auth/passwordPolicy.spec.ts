import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateTemporaryPassword } from '$lib/server/auth/temporaryPassword';
import { commonPasswordCount, refuseNewPassword } from './passwordPolicy';

const account = { email: 'paul.mercier@example.test' };
const refusal = (password: string, email = account.email) => refuseNewPassword(password, { email });

afterEach(() => vi.unstubAllEnvs());

describe('refuseNewPassword()', () => {
	it('refuses under 12 characters and accepts 12, counting code points and not UTF-16 units', () => {
		expect(refusal('kzvwpqmtrbx')).toBe('too_short');
		expect(refusal('kzvwpqmtrbxj')).toBeNull();
		// Eleven emoji are 22 UTF-16 units: `.length` would accept them.
		expect(refusal('🌵🦊🚲🎻🧊🪁🌋🦉🍋🧭🪵')).toBe('too_short');
	});

	it('refuses past 72 BYTES, where bcrypt stops reading (#244), and permits 64 characters', () => {
		const ascii = 'kzvwpqmtrbxj'.repeat(6);
		expect(refusal(ascii)).toBeNull();
		expect(refusal(`${ascii}k`)).toBe('too_long');
		// 37 characters, 74 bytes.
		expect(refusal('éàùôîçëêï'.repeat(4) + 'é')).toBe('too_long');
		expect(refusal(ascii.slice(0, 64))).toBeNull();
	});

	// The bytes are weighed first: splitting 10 MB into characters would hold the server.
	it('weighs a password before it reads its characters', () => {
		expect(refusal('🌵'.repeat(11) + '\u200d'.repeat(20))).toBe('too_long');
		vi.stubEnv('BP_PASSWORD_MIN_LENGTH', '64');
		expect(refusal('é'.repeat(40))).toBe('too_long');
	});

	it.each(['qwerty123456', 'azertyuiop123', 'motdepasse123', 'password1234', 'PassWord1234'])(
		'refuses the common password %s, whatever its case (#824)',
		(password) => expect(refusal(password)).toBe('common')
	);

	it('holds at least 3000 common passwords at the default minimum', () => {
		expect(commonPasswordCount()).toBeGreaterThanOrEqual(3000);
	});

	it.each([
		['budgetpilot2026!', 'the app name and five characters'],
		['BudgetPilot-budgetpilot', 'the app name twice'],
		['paul.mercier@example.test', 'the address'],
		['Paul.Mercier1984', 'the name part of the address'],
		['paulmercier.84', 'the name part without its separator'],
		['budget-pilot 26', 'the app name with one'],
		['nas-des-mercier!', 'the host of the instance']
	])('refuses %s: %s', (password) => {
		vi.stubEnv('ORIGIN', 'https://nas-des-mercier.example.test');
		expect(refusal(password)).toBe('context');
	});

	it('accepts a context word inside a password that stands without it', () => {
		expect(refusal('budgetpilot kzvwpq')).toBeNull();
		// A two-letter name part is in half of all passwords: too short to be a context word.
		expect(refusal('alvalkalqalzalt', 'al@example.test')).toBeNull();
	});

	it('asks for no kind of character (ASVS v5.0.0-6.2.5)', () => {
		expect(refusal('cheval agrafe pile')).toBeNull();
		expect(refusal('738201946573')).toBeNull();
	});

	it('follows BP_PASSWORD_MIN_LENGTH', () => {
		vi.stubEnv('BP_PASSWORD_MIN_LENGTH', '15');
		expect(refusal('kzvwpqmtrbxjhd')).toBe('too_short');
		expect(refusal('kzvwpqmtrbxjhdf')).toBeNull();
	});

	it('accepts what the admin reset generates', () => {
		for (let i = 0; i < 20; i++) expect(refusal(generateTemporaryPassword())).toBeNull();
	});
});

// #511: /settings retyped the policy, so a rule added to the shared function never reached it.
// Counted per file over all of src/: an API route, a second action in a listed file and a hash made
// in the library each move a figure here, and whoever adds one decides whether somebody chose it.
describe('every place that hashes a password', () => {
	const root = join(process.cwd(), 'src');
	const calls = (source: string, name: RegExp) => source.match(name)?.length ?? 0;

	it('applies the one policy to every password somebody chooses', () => {
		const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
			.filter((path) => path.endsWith('.ts') && !/\.(spec|db-smoke|d)\.ts$/.test(path))
			.map((path) => [path, readFileSync(join(root, path), 'utf8')])
			.map(([path, source]) => [
				path,
				{
					hashed: calls(source, /(?<!function )\bhashPassword\(|\bbcrypt\.hash(Sync)?\(/g),
					checked: calls(source, /\brefuseNewPassword\(/g)
				}
			])
			.filter(([, count]) => (count as { hashed: number }).hashed > 0);

		expect(Object.fromEntries(found)).toEqual({
			// `hashPassword` itself, and the placeholder of the timing-safe comparison.
			'lib/server/auth.ts': { hashed: 2, checked: 0 },
			// Recovery codes, generated.
			'lib/server/auth/totp.ts': { hashed: 1, checked: 0 },
			// The temporary password, generated.
			'routes/admin/+page.server.ts': { hashed: 1, checked: 0 },
			'routes/force-password-change/+page.server.ts': { hashed: 1, checked: 1 },
			'routes/register/+page.server.ts': { hashed: 1, checked: 1 },
			'routes/reset-password/+page.server.ts': { hashed: 1, checked: 1 },
			'routes/settings/+page.server.ts': { hashed: 1, checked: 1 }
		});
	});
});

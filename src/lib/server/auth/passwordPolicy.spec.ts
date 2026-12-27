import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateTemporaryPassword } from '$lib/server/auth';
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

	it.each(['password1234', 'qwerty123456', 'azertyuiop123', 'motdepasse123', 'PassWord1234'])(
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
		['nas-des-mercier!', 'the host of the instance']
	])('refuses %s: %s', (password) => {
		vi.stubEnv('ORIGIN', 'https://nas-des-mercier.example.test');
		expect(refusal(password)).toBe('context');
	});

	it('accepts a context word inside a password that stands without it', () => {
		expect(refusal('budgetpilot kzvwpq')).toBeNull();
		// A two-letter name part is in half of all passwords: too short to be a context word.
		expect(refusal('kzvwalpqmtrx', 'al@example.test')).toBeNull();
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
describe('every door that stores a chosen password', () => {
	const routes = join(process.cwd(), 'src/routes');
	const hashing = readdirSync(routes, { recursive: true, encoding: 'utf8' })
		.filter((path) => path.endsWith('.server.ts'))
		.map((path) => ({ path, source: readFileSync(join(routes, path), 'utf8') }))
		.filter(({ source }) => /\bhashPassword\(/.test(source));

	it('reads the one policy, except the admin reset, which stores a generated password', () => {
		const unchecked = hashing.filter(({ source }) => !/\brefuseNewPassword\(/.test(source));
		expect(hashing.map(({ path }) => path).sort()).toEqual([
			'admin/+page.server.ts',
			'force-password-change/+page.server.ts',
			'register/+page.server.ts',
			'settings/+page.server.ts'
		]);
		expect(unchecked.map(({ path }) => path)).toEqual(['admin/+page.server.ts']);
	});
});

// Rebuilds src/lib/server/auth/commonPasswords.txt, the bundled list of common passwords (#824):
//
//   node scripts/common-passwords.mjs
//
// The passwords come from leaks, so some are addresses, phone numbers or insults. The file holds 48
// bits of scrypt of each one in lower case, never the password: enough to recognise a password
// somebody types (a false match has odds of about one in ten billion). A fast hash would give the
// phone numbers back in seconds. The salt is public and the same for all, or nothing could be looked
// up. Building takes about five minutes on four cores.
//
// Kept: the 10,000 most common of 12 characters or more in each source, and every one of 15 or more,
// so that an instance that raises BP_PASSWORD_MIN_LENGTH still compares against thousands.
import { createHash, scrypt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const COMMIT = '7b31b9561a0865b7a6c815c095e98d9db70c274e';
const BASE = `https://raw.githubusercontent.com/danielmiessler/SecLists/${COMMIT}/Passwords/Common-Credentials/`;
/** SecLists, MIT License, Copyright (c) 2018 Daniel Miessler. Both files are ordered by frequency. */
const SOURCES = [
	{
		sha256: '424a3e03a17df0a2bc2b3ca749d81b04e79d59cb7aeec8876a5a3f308d0caf51',
		file: 'xato-net-10-million-passwords-1000000.txt'
	},
	{
		sha256: 'e9a88f67aafe65496682dc374559ee714e978bee50314767494c3e37a18c9fc8',
		file: 'Pwdb_top-1000000.txt'
	}
];
const MIN_LENGTH = 12;
const MOST_COMMON = 10_000;
const KEEP_ALL_FROM = 15;
/** The same call as in passwordPolicy.ts. */
const SALT = 'budgetpilot common passwords';
const AT_ONCE = 64;

const kept = new Set();
for (const { file, sha256 } of SOURCES) {
	const response = await fetch(BASE + file);
	if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	const read = createHash('sha256').update(bytes).digest('hex');
	if (read !== sha256) throw new Error(`${file}: SHA-256 is ${read}, expected ${sha256}`);

	const long = bytes
		.toString('utf8')
		.split(/\r?\n/)
		.filter((word) => [...word].length >= MIN_LENGTH);
	long.forEach((word, rank) => {
		if (rank < MOST_COMMON || [...word].length >= KEEP_ALL_FROM) kept.add(word.toLowerCase());
	});
}

const derive = promisify(scrypt);
const words = [...kept];
const entries = new Set();
for (let at = 0; at < words.length; at += AT_ONCE) {
	const keys = await Promise.all(
		words.slice(at, at + AT_ONCE).map((word) => derive(word, SALT, 6))
	);
	for (const key of keys) entries.add(key.toString('hex'));
}
const lines = [...entries].sort();
writeFileSync('src/lib/server/auth/commonPasswords.txt', lines.join('\n') + '\n');
console.log(`${lines.length} common passwords written`);

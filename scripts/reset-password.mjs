#!/usr/bin/env node
/**
 * Gives one account a temporary password (#1792): the way back in for an administrator who forgot
 * theirs, when nobody else can reset it from the app.
 *
 *   docker compose exec budgetpilot /nodejs/bin/node scripts/reset-password.mjs
 *   npm run db:reset-password
 *
 * It does what /admin's « Reset password » does, through the same function: the account's sessions and
 * access tokens end, a new password is asked at the next sign-in, two-factor stays on. It opens no
 * door: whoever can run it already holds the database, where a password hash can be written by hand.
 *
 * The email is read from standard input and refused on the command line, which `ps` and the shell's
 * history keep (CWE-214, as `log-pseudonym.mjs`). At a terminal, the only administrator is proposed.
 *
 * The password alone on stdout, everything else on stderr. Exit status: 0 done, 1 no account, 2 a
 * refusal or a failure. Cut before it printed a password, it is run again: only the last one works.
 */
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import bcrypt from 'bcrypt';
import { BACKFILL_USER_EMAIL, validateEmail } from '../src/lib/server/auth/emailAddress.ts';
import {
	generateTemporaryPassword,
	setTemporaryPassword
} from '../src/lib/server/auth/temporaryPassword.ts';
import { createPrismaClient } from '../src/lib/server/database/client.ts';
import { applySecretSources } from '../src/lib/server/env/secretSources.ts';
import { SETTINGS } from '../src/lib/server/env/settings.ts';

const NO_ACCOUNT = 1;
const REFUSED = 2;

/** A reason the command stops before changing anything, written for the operator. */
class Refusal extends Error {
	/** @param {string} message @param {number} [status] */
	constructor(message, status = REFUSED) {
		super(message);
		this.status = status;
	}
}

/** @param {string} line */
const say = (line) => process.stderr.write(`${line}\n`);

/** The cost the server hashes with. The server refuses to start on a value outside the range. */
function passwordCost() {
	const { min, max, default: fallback } = SETTINGS.PASSWORD_HASH_COST;
	const written = process.env.PASSWORD_HASH_COST?.trim();
	if (!written) return fallback;
	const cost = /^[0-9]+$/.test(written) ? Number(written) : NaN;
	if (cost >= min && cost <= max) return cost;
	throw new Refusal(`PASSWORD_HASH_COST must be a whole number between ${min} and ${max}.`);
}

/**
 * The email as typed, or `proposed` when a person at a terminal just presses Enter. Ctrl+C and Ctrl+D
 * end the input with no line at all, and must never read as that Enter.
 * @param {string | undefined} proposed
 */
async function readEmail(proposed) {
	const lines = createInterface({
		input: process.stdin,
		output: process.stdin.isTTY ? process.stderr : undefined
	});
	if (process.stdin.isTTY) {
		lines.setPrompt(proposed ? `Email of the account [${proposed}]: ` : 'Email of the account: ');
		lines.prompt();
	}
	let typed;
	for await (const line of lines) {
		typed = line.trim() || proposed;
		break;
	}
	lines.close();
	if (typed) return typed;
	if (process.stdin.isTTY) say('');
	throw new Refusal('No email was given, so nothing was changed.');
}

/** @param {ReturnType<typeof createPrismaClient>} prisma */
async function onlyAdministrator(prisma) {
	const admins = await prisma.user.findMany({
		where: { role: 'ADMIN', email: { not: BACKFILL_USER_EMAIL } },
		select: { email: true },
		take: 2
	});
	return admins.length === 1 ? admins[0].email : undefined;
}

/** @param {ReturnType<typeof createPrismaClient>} prisma */
async function reset(prisma) {
	const cost = passwordCost();
	const typed = await readEmail(process.stdin.isTTY ? await onlyAdministrator(prisma) : undefined);
	const email = validateEmail(typed);
	if (email === null) throw new Refusal('That is not an email address an account can have.');

	const user = await prisma.user.findUnique({
		where: { email },
		select: { id: true, email: true, totpEnabled: true }
	});
	// MySQL's collation also finds « cafe@ » for « café@ »; sign-in takes the exact address only.
	// The placeholder of an instance nobody registered on is no account either: the first registration
	// claims it by the hash it was created with, so a new one would make that fail for good.
	if (user?.email !== email || email === BACKFILL_USER_EMAIL) {
		throw new Refusal('No account has this email.', NO_ACCOUNT);
	}

	const password = generateTemporaryPassword();
	const passwordHash = await bcrypt.hash(password, cost);
	await prisma.$transaction((tx) =>
		setTemporaryPassword(tx, user.id, passwordHash, 'password_reset_on_server')
	);

	say(`Temporary password for ${user.email}:`);
	process.stdout.write(`${password}\n`);
	say('Sign in with it, then choose a new one. Every device and access token was signed out.');
	say('If sign-in answers that there were too many attempts, wait 15 minutes.');
	if (user.totpEnabled) say('The account still asks for its two-factor code.');
}

let prisma;
try {
	if (process.argv.length > 2) {
		throw new Refusal('This command takes no argument: it asks for the email.');
	}
	// As a container's main process, alone or under Docker's `--init`, its output would be kept with the
	// container's log. What `docker compose exec` starts has neither number. A container that shares the
	// host's process numbers is not seen.
	if (process.pid === 1 || process.ppid === 1) {
		throw new Refusal(
			'Run this in the running container, so the password stays out of its log:\n' +
				'  docker compose exec budgetpilot /nodejs/bin/node scripts/reset-password.mjs'
		);
	}
	// DATABASE_PASSWORD_FILE (#826, #1099), as scripts/normalize-names.mjs.
	applySecretSources(process.env);
	// As the server in production: the development default could be another database.
	if (!process.env.DATABASE_URL?.trim()) {
		throw new Refusal(
			'DATABASE_URL is not set. Give this command the settings the server runs with.'
		);
	}
	prisma = createPrismaClient();
	await reset(prisma);
} catch (error) {
	const reason = error instanceof Error ? error.message : String(error);
	say(error instanceof Refusal ? reason : `The reset did not finish, run it again: ${reason}`);
	process.exitCode = error instanceof Refusal ? error.status : REFUSED;
} finally {
	await prisma?.$disconnect();
}

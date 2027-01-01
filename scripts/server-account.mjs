/**
 * What `reset-password.mjs` (#1792) and `reset-two-factor.mjs` (#155) share: they ask which account,
 * open the server's own database, and do one thing to it. It opens no door: whoever can run one
 * already holds the database, where a password hash can be written by hand.
 *
 * The email is read from standard input and refused on the command line, which `ps` and the shell's
 * history keep (CWE-214, as `log-pseudonym.mjs`). At a terminal, the only administrator is proposed.
 *
 * Everything is said on stderr, so stdout is the command's result alone. Exit status: 0 done, 1 no
 * account, 2 a refusal or a failure.
 */
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { BACKFILL_USER_EMAIL, validateEmail } from '../src/lib/server/auth/emailAddress.ts';
import { createPrismaClient } from '../src/lib/server/database/client.ts';
import { applySecretSources } from '../src/lib/server/env/secretSources.ts';

const NO_ACCOUNT = 1;
const REFUSED = 2;

/** @typedef {ReturnType<typeof createPrismaClient>} Prisma */
/** @typedef {{ id: string, email: string, totpEnabled: boolean, suspendedAt: Date | null }} Account */

/** A reason a command stops before changing anything, written for the operator. */
export class Refusal extends Error {
	/** @param {string} message @param {number} [status] */
	constructor(message, status = REFUSED) {
		super(message);
		this.status = status;
	}
}

/** @param {string} line */
export const say = (line) => process.stderr.write(`${line}\n`);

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

/** @param {Prisma} prisma */
async function onlyAdministrator(prisma) {
	const admins = await prisma.user.findMany({
		where: { role: 'ADMIN', suspendedAt: null, email: { not: BACKFILL_USER_EMAIL } },
		select: { email: true },
		take: 2
	});
	return admins.length === 1 ? admins[0].email : undefined;
}

/** @param {Prisma} prisma @returns {Promise<Account>} */
async function askAccount(prisma) {
	const typed = await readEmail(process.stdin.isTTY ? await onlyAdministrator(prisma) : undefined);
	const email = validateEmail(typed);
	if (email === null) throw new Refusal('That is not an email address an account can have.');

	const user = await prisma.user.findUnique({
		where: { email },
		select: { id: true, email: true, totpEnabled: true, suspendedAt: true }
	});
	// MySQL's collation also finds « cafe@ » for « café@ »; sign-in takes the exact address only.
	// The placeholder of an instance nobody registered on is no account either: the first registration
	// claims it by the hash it was created with, so a new one would make that fail for good.
	if (user?.email !== email || email === BACKFILL_USER_EMAIL) {
		throw new Refusal('No account has this email.', NO_ACCOUNT);
	}
	return user;
}

/**
 * Asks for the account and runs `change` on it. `prepare` runs before anything is asked, so a setting
 * that cannot be read stops the command first.
 * @template T
 * @param {string} script the command's own path, for the message that says how to run it
 * @param {(prisma: Prisma, account: Account, prepared: T) => Promise<void>} change
 * @param {() => T} [prepare]
 */
export async function runOnAccount(script, change, prepare) {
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
				'Run this in the running container, so its output stays out of the log:\n' +
					`  docker compose exec budgetpilot /nodejs/bin/node ${script}`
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
		const prepared = /** @type {T} */ (prepare?.());
		prisma = createPrismaClient();
		const account = await askAccount(prisma);
		await change(prisma, account, prepared);
		if (account.suspendedAt)
			say('This account is suspended: an administrator must reactivate it before it can sign in.');
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		say(error instanceof Refusal ? reason : `The reset did not finish, run it again: ${reason}`);
		process.exitCode = error instanceof Refusal ? error.status : REFUSED;
	} finally {
		await prisma?.$disconnect();
	}
}

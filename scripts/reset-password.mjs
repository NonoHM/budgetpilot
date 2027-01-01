#!/usr/bin/env node
/**
 * Gives one account a temporary password (#1792): the way back in for an administrator who forgot
 * theirs, when nobody else can reset it from the app.
 *
 *   docker compose exec budgetpilot /nodejs/bin/node scripts/reset-password.mjs
 *   npm run db:reset-password
 *
 * It does what /admin's « Reset password » does, through the same function: the account's sessions and
 * access tokens end, and alerts sent to another address (#1886), a new password is asked at the next sign-in, two-factor stays on. How the account
 * is asked for: `server-account.mjs`.
 *
 * The password alone on stdout, everything else on stderr. Cut before it printed a password, it is run
 * again: only the last one works.
 */
import process from 'node:process';
import bcrypt from 'bcrypt';
import {
	generateTemporaryPassword,
	setTemporaryPassword,
	temporaryPasswordEndsAt
} from '../src/lib/server/auth/temporaryPassword.ts';
import {
	isTransientWriteConflict,
	withConcurrentWriteRetry
} from '../src/lib/server/database/upsert.ts';
import { holdStoredSettings, inForce } from '../src/lib/server/env/instanceSettings.ts';
import { SETTINGS } from '../src/lib/server/env/settings.ts';
import { Refusal, runOnAccount, say } from './server-account.mjs';

/**
 * A setting as the server reads it, which refuses to start on a value outside the range.
 * @param {'PASSWORD_HASH_COST' | 'BP_TEMPORARY_PASSWORD_HOURS'} name
 * @param {string | undefined} [value]
 */
function wholeNumber(name, value = process.env[name]) {
	const { min, max, default: fallback } = SETTINGS[name];
	const written = value?.trim();
	if (!written) return fallback;
	const number = /^[0-9]+$/.test(written) ? Number(written) : NaN;
	if (number >= min && number <= max) return number;
	throw new Refusal(`${name} must be a whole number between ${min} and ${max}.`);
}

const LIFE = 'BP_TEMPORARY_PASSWORD_HOURS';

await runOnAccount(
	'scripts/reset-password.mjs',
	async (prisma, user, cost) => {
		const password = generateTemporaryPassword();
		const passwordHash = await bcrypt.hash(password, cost);
		// An administrator may have stored another duration than `.env` holds (#1737).
		holdStoredSettings(await prisma.instanceSetting.findMany());
		const hours = wholeNumber(LIFE, inForce(LIFE, process.env[LIFE]));
		const expiresAt = temporaryPasswordEndsAt(hours);
		// The server's hourly alert run takes the same rows: an engine that aborts this side kept nothing.
		await withConcurrentWriteRetry(
			() =>
				prisma.$transaction((tx) =>
					setTemporaryPassword(tx, user.id, { passwordHash, expiresAt }, 'password_reset_on_server')
				),
			isTransientWriteConflict
		);

		say(`Temporary password for ${user.email}:`);
		process.stdout.write(`${password}\n`);
		say(`It works once, within ${hours} ${hours === 1 ? 'hour' : 'hours'}.`);
		say('Sign in with it, then choose a new one. Every device and access token was signed out.');
		say('Alerts to another app or email address were stopped.');
		say('If sign-in answers that there were too many attempts, wait 15 minutes.');
		if (user.totpEnabled) say('The account still asks for its two-factor code.');
	},
	() => {
		wholeNumber(LIFE);
		return wholeNumber('PASSWORD_HASH_COST');
	}
);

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
	setTemporaryPassword
} from '../src/lib/server/auth/temporaryPassword.ts';
import {
	isTransientWriteConflict,
	withConcurrentWriteRetry
} from '../src/lib/server/database/upsert.ts';
import { SETTINGS } from '../src/lib/server/env/settings.ts';
import { Refusal, runOnAccount, say } from './server-account.mjs';

/** The cost the server hashes with. The server refuses to start on a value outside the range. */
function passwordCost() {
	const { min, max, default: fallback } = SETTINGS.PASSWORD_HASH_COST;
	const written = process.env.PASSWORD_HASH_COST?.trim();
	if (!written) return fallback;
	const cost = /^[0-9]+$/.test(written) ? Number(written) : NaN;
	if (cost >= min && cost <= max) return cost;
	throw new Refusal(`PASSWORD_HASH_COST must be a whole number between ${min} and ${max}.`);
}

await runOnAccount(
	'scripts/reset-password.mjs',
	async (prisma, user, cost) => {
		const password = generateTemporaryPassword();
		const passwordHash = await bcrypt.hash(password, cost);
		// The server's hourly alert run takes the same rows: an engine that aborts this side kept nothing.
		await withConcurrentWriteRetry(
			() =>
				prisma.$transaction((tx) =>
					setTemporaryPassword(tx, user.id, passwordHash, 'password_reset_on_server')
				),
			isTransientWriteConflict
		);

		say(`Temporary password for ${user.email}:`);
		process.stdout.write(`${password}\n`);
		say('Sign in with it, then choose a new one. Every device and access token was signed out.');
		say('Alerts that went to another address or app were stopped.');
		say('If sign-in answers that there were too many attempts, wait 15 minutes.');
		if (user.totpEnabled) say('The account still asks for its two-factor code.');
	},
	passwordCost
);

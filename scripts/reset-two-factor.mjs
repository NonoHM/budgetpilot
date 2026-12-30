#!/usr/bin/env node
/**
 * Turns two-factor authentication off for one account (#155): the way back in for a member who lost
 * both their device and their recovery codes. The app has no button for it, on purpose.
 *
 *   docker compose exec budgetpilot /nodejs/bin/node scripts/reset-two-factor.mjs
 *   npm run db:reset-two-factor
 *
 * The recovery codes go, the account's sessions and access tokens end, the password stays. How the
 * account is asked for: `server-account.mjs`. Everything is said on stderr. Run again, it changes
 * nothing.
 */
import { resetTwoFactor } from '../src/lib/server/auth/twoFactorReset.ts';
import { runOnAccount, say } from './server-account.mjs';

await runOnAccount('scripts/reset-two-factor.mjs', async (prisma, user) => {
	if (!(await prisma.$transaction((tx) => resetTwoFactor(tx, user.id)))) {
		say(`Two-factor authentication was already off for ${user.email}. Nothing was changed.`);
		return;
	}
	say(`Two-factor authentication is off for ${user.email}.`);
	say('The password is unchanged. Every device and access token was signed out.');
	say('Until it is set up again, the password alone opens the account: sign in and do it now.');
});

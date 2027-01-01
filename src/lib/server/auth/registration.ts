import { env } from '$env/dynamic/private';
import { BACKFILL_USER_EMAIL, BACKFILL_USER_ID } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { inForce } from '$lib/server/env/instanceSettings';

// Fail-safe: any missing or unknown value falls back to "admin_only" (never an
// implicit opening of public registration on an unrecognized value).
export function getRegistrationMode(): 'admin_only' | 'open' {
	return inForce('REGISTRATION_MODE', env.REGISTRATION_MODE) === 'open' ? 'open' : 'admin_only';
}

/**
 * Whether anyone may register without BOOTSTRAP_TOKEN, given how many accounts there are. The first
 * account is an administrator, so with none only `.env` may waive the token: a value stored from
 * /admin (#1737) outlives the last account, and would hand the instance to the next visitor.
 */
export function isOpenWith(userCount: number): boolean {
	return userCount === 0 ? env.REGISTRATION_MODE === 'open' : getRegistrationMode() === 'open';
}

export async function isOnlyBackfillUser(): Promise<boolean> {
	const [totalUsers, backfillUser] = await Promise.all([
		prisma.user.count(),
		prisma.user.findUnique({
			where: { id: BACKFILL_USER_ID },
			select: {
				email: true
			}
		})
	]);

	return totalUsers === 1 && backfillUser?.email === BACKFILL_USER_EMAIL;
}

// Used by /login to know whether the link to /register should be shown: reflects
// self-service registration (initial bootstrap), not the "logged-in admin creates an account" case.
export async function isSelfRegistrationOpen(): Promise<boolean> {
	if (getRegistrationMode() === 'open') return true;
	if (await isOnlyBackfillUser()) return true;
	const userCount = await prisma.user.count();
	return userCount === 0;
}

/** How many accounts there are while anyone may add one as a member, or null: the first is no member. */
export async function openSignUpCount(): Promise<number | null> {
	if (await isOnlyBackfillUser()) return null;
	const userCount = await prisma.user.count();
	return userCount > 0 && isOpenWith(userCount) ? userCount : null;
}

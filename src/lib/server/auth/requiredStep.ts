import type { AuthUser } from '$lib/server/auth';
import { needsTwoFactorSetup } from '$lib/server/auth/twoFactorPolicy';

/**
 * The one page a signed-in member may use before any other, `/logout` aside: `handleAuth` holds them
 * there, and the layout sends nothing of their data meanwhile. One at a time, or they would loop.
 */
export function requiredStep(
	user: Pick<AuthUser, 'forcePasswordChange' | 'role' | 'totpEnabled'>
): '/force-password-change' | '/two-factor-setup' | null {
	if (user.forcePasswordChange) return '/force-password-change';
	return needsTwoFactorSetup(user) ? '/two-factor-setup' : null;
}

import type { TransactionClient } from '$lib/server/auth';
import { eraseOtherAlertAddresses } from './alertAddresses';
import type { RequestOrigin } from './requestOrigin';
import { recordSecurityEvent } from './securityEvents';

/**
 * The member's own change of password or second factor: the alerts that went elsewhere stop, and
 * their activity says so (#1886). Run after `revokeSessionsOtherThan`, see
 * `eraseOtherAlertAddresses`. The resets by somebody else write their own line, with no origin.
 */
export async function endOtherAlerts(
	tx: TransactionClient,
	userId: string,
	origin: RequestOrigin
): Promise<boolean> {
	const erased = await eraseOtherAlertAddresses(tx, userId);
	if (erased) await recordSecurityEvent(tx, userId, 'alert_address_erased', origin);
	return erased;
}

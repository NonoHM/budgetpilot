import { prisma } from '$lib/server/db';
import type { TransactionClient } from '$lib/server/database/types';
import { bankFailureFields } from '$lib/server/banking/failures';
import { getBankConnector } from '$lib/server/banking/connectors/registry';
import type { ConnectionContext } from '$lib/server/banking/connectors/types';
import { log } from '$lib/server/logging';
import { EVENT } from '$lib/server/logging/names';

/**
 * Withdrawing a bank consent when what it was given for goes (#832). Without it the member's bank
 * goes on granting this instance access that nobody uses or sees, until the consent ends by itself.
 *
 * Four doors drop a connection: forgetting it (`deleteBankConnection`), deleting one's account, an
 * administrator deleting a member, and a restore. The last three read the consents inside their
 * transaction and withdraw them after its commit, because that transaction can still refuse: a
 * consent withdrawn for a deletion that did not happen cannot be given back.
 *
 * ONE ATTEMPT, NEVER A REASON TO KEEP THE ROW. The member is told when the provider did not confirm.
 * No order is kept to try again later: it would hold the consent's id after the member asked for
 * everything to go. So a server stopped between such a commit and the provider's answer withdraws
 * nothing and says nothing, and the consent then ends at its own date. Nor does a renewal that lands
 * during a deletion, or the session an earlier renewal replaced, which no row names any more
 * (#2054).
 */

/** A consent that may still be live at the provider. */
export interface HeldConsent extends ConnectionContext {
	id: string;
	provider: string;
	aspspName: string | null;
}

/** The member's consents, or the one of `connectionId`. None for a restored or an ended one. */
export function heldConsents(
	client: TransactionClient | typeof prisma,
	userId: string,
	connectionId?: string
): Promise<HeldConsent[]> {
	return client.bankConnection.findMany({
		where: {
			userId,
			id: connectionId,
			providerSessionId: { not: null },
			OR: [{ consentExpiresAt: null }, { consentExpiresAt: { gt: new Date() } }]
		},
		select: {
			id: true,
			provider: true,
			aspspName: true,
			providerSessionId: true,
			credentialsEncrypted: true,
			consentExpiresAt: true
		}
	});
}

/**
 * Asks the provider to end each consent, all at once, and returns the bank names of those it did not
 * confirm. Never throws: the deletion it goes with is done, or goes on.
 */
export async function withdrawConsents(
	consents: HeldConsent[],
	env: NodeJS.ProcessEnv
): Promise<string[]> {
	const kept = await Promise.all(
		consents.map(async (consent) => {
			const connector = getBankConnector(consent.provider, { env });
			try {
				if (!connector) throw new Error('Unknown bank provider');
				await connector.withdrawConsent(consent);
				return [];
			} catch (caught) {
				log({
					event: EVENT.bankConsentWithdrawalFailed,
					attributes: bankFailureFields(consent.id, caught, 'withdrawal_failed')
				});
				return [consent.aspspName ?? connector?.displayName ?? consent.provider];
			}
		})
	);
	return kept.flat();
}

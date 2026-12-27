import { parseManualAmountCents, type Denomination } from '$lib/domain/money';
import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';

/** Which alerts a member gets (#1458). A null threshold is that alert switched off. */
export interface AlertSettings {
	consentExpiry: boolean;
	weeklyDigest: boolean;
	budgetLimit: boolean;
	largeChargeCents: number | null;
	lowBalanceCents: number | null;
	/** The unit of both thresholds: see `AlertSettings.currency` in the schema. */
	denomination: Denomination;
}

/** On without being asked for: the two that need no threshold and that a member would miss. */
const DEFAULT_ALERT_SETTINGS = {
	consentExpiry: true,
	weeklyDigest: true,
	budgetLimit: false,
	largeChargeCents: null,
	lowBalanceCents: null
} as const;

export async function readAlertSettings(userId: string): Promise<AlertSettings> {
	const row = await prisma.alertSettings.findUnique({
		where: { userId },
		select: {
			consentExpiry: true,
			weeklyDigest: true,
			budgetLimit: true,
			largeChargeCents: true,
			lowBalanceCents: true,
			currency: true,
			exponent: true
		}
	});
	if (!row) return { ...DEFAULT_ALERT_SETTINGS, denomination: await totalsCurrency(userId) };
	// Field by field: an extended-client row carries a symbol key the page's payload refuses.
	const { consentExpiry, weeklyDigest, budgetLimit, largeChargeCents, lowBalanceCents } = row;
	const typed = largeChargeCents !== null || lowBalanceCents !== null;
	return {
		consentExpiry,
		weeklyDigest,
		budgetLimit,
		largeChargeCents,
		lowBalanceCents,
		denomination: typed
			? { currency: row.currency, exponent: row.exponent }
			: await totalsCurrency(userId)
	};
}

/** As posted: a threshold is the raw text typed, or null when its alert is off. */
export interface AlertSettingsInput {
	consentExpiry: boolean;
	weeklyDigest: boolean;
	budgetLimit: boolean;
	largeCharge: string | null;
	lowBalance: string | null;
}

export type AlertThreshold = 'largeCharge' | 'lowBalance';

/** Saves the whole choice at once, or names the threshold it could not read and writes nothing. */
export async function saveAlertSettings(
	userId: string,
	input: AlertSettingsInput
): Promise<{ saved: true } | { saved: false; refused: AlertThreshold }> {
	const { denomination } = await readAlertSettings(userId);
	const largeChargeCents =
		input.largeCharge === null ? null : parseManualAmountCents(input.largeCharge, denomination);
	if (input.largeCharge !== null && (largeChargeCents === null || largeChargeCents < 0))
		return { saved: false, refused: 'largeCharge' };
	const lowBalanceCents =
		input.lowBalance === null ? null : parseNetWorthBalanceCents(input.lowBalance, denomination);
	if (input.lowBalance !== null && lowBalanceCents === null)
		return { saved: false, refused: 'lowBalance' };

	const data = {
		consentExpiry: input.consentExpiry,
		weeklyDigest: input.weeklyDigest,
		budgetLimit: input.budgetLimit,
		largeChargeCents,
		lowBalanceCents,
		currency: denomination.currency,
		exponent: denomination.exponent
	};
	await withConcurrentWriteRetry(() =>
		prisma.alertSettings.upsert({ where: { userId }, update: data, create: { userId, ...data } })
	);
	return { saved: true };
}

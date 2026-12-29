import { parseManualAmountCents, type Denomination } from '$lib/domain/money';
import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import type { TransactionClient } from '$lib/server/auth';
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

export async function readAlertSettings(
	userId: string,
	db: TransactionClient | typeof prisma = prisma
): Promise<AlertSettings> {
	const row = await db.alertSettings.findUnique({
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
	if (!row) return { ...DEFAULT_ALERT_SETTINGS, denomination: await totalsCurrency(userId, db) };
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
			: await totalsCurrency(userId, db)
	};
}

/** As posted: a threshold is the raw text typed, or null when its alert is off. */
export interface AlertSettingsInput {
	consentExpiry: boolean;
	weeklyDigest: boolean;
	budgetLimit: boolean;
	largeCharge: string | null;
	lowBalance: string | null;
	/** The currency the amounts were typed in, as the screen showed it. */
	currency: string;
	/** Off for the API, see `parseNetWorthBalanceCents`. */
	allowThousandsSeparator?: boolean;
}

export type AlertThreshold = 'largeCharge' | 'lowBalance';

/**
 * Saves the choice and names the thresholds it could not read. Those keep what was stored, so one
 * unfinished amount never loses the other changes. An amount typed beside another currency than the
 * one it would be stored in (the base changed since) is not read at all.
 */
export async function saveAlertSettings(
	userId: string,
	input: AlertSettingsInput
): Promise<{ refused: AlertThreshold[] }> {
	const { data, refused } = checkAlertSettings(await readAlertSettings(userId), input);
	await withConcurrentWriteRetry(() =>
		prisma.alertSettings.upsert({ where: { userId }, update: data, create: { userId, ...data } })
	);
	return { refused };
}

/** The columns `input` gives, and the thresholds it could not read. */
export function checkAlertSettings(
	{ denomination, ...stored }: AlertSettings,
	input: AlertSettingsInput
) {
	const refused: AlertThreshold[] = [];
	const threshold = (
		name: AlertThreshold,
		read: (typed: string) => number | null,
		kept: number | null
	): number | null => {
		const typed = input[name];
		if (typed === null) return null;
		const cents = input.currency === denomination.currency ? read(typed) : null;
		if (cents !== null) return cents;
		refused.push(name);
		return kept;
	};
	const data = {
		consentExpiry: input.consentExpiry,
		weeklyDigest: input.weeklyDigest,
		budgetLimit: input.budgetLimit,
		largeChargeCents: threshold(
			'largeCharge',
			(typed) => {
				const cents = parseManualAmountCents(typed, denomination);
				return cents !== null && cents > 0 ? cents : null;
			},
			stored.largeChargeCents
		),
		lowBalanceCents: threshold(
			'lowBalance',
			(typed) => parseNetWorthBalanceCents(typed, denomination, input.allowThousandsSeparator),
			stored.lowBalanceCents
		),
		currency: denomination.currency,
		exponent: denomination.exponent
	};
	return { data, refused };
}

import {
	DEFAULT_UNUSUAL_FROM_CENTS,
	DEFAULT_UNUSUAL_PERCENT,
	storedUnusualPercent,
	type UnusualPercent
} from '$lib/domain/alerts';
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
	/** The dashboard's unusual spending line (#1739), never sent as an alert. Null: off. */
	unusualPercent: UnusualPercent | null;
	/** Null: `DEFAULT_UNUSUAL_FROM_CENTS`, in the base whatever the unit of the others. */
	unusualFromCents: number | null;
	/** The unit of every amount: see `AlertSettings.currency` in the schema. */
	denomination: Denomination;
}

/** On without being asked for: the two that need no threshold and that a member would miss. */
const DEFAULT_ALERT_SETTINGS = {
	consentExpiry: true,
	weeklyDigest: true,
	budgetLimit: false,
	largeChargeCents: null,
	lowBalanceCents: null,
	unusualPercent: DEFAULT_UNUSUAL_PERCENT,
	unusualFromCents: null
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
			unusualPercent: true,
			unusualFromCents: true,
			currency: true,
			exponent: true
		}
	});
	if (!row) return { ...DEFAULT_ALERT_SETTINGS, denomination: await totalsCurrency(userId, db) };
	// Field by field: an extended-client row carries a symbol key the page's payload refuses.
	const { consentExpiry, weeklyDigest, budgetLimit, largeChargeCents, lowBalanceCents } = row;
	const { unusualPercent, unusualFromCents } = row;
	const typed = largeChargeCents !== null || lowBalanceCents !== null || unusualFromCents !== null;
	return {
		consentExpiry,
		weeklyDigest,
		budgetLimit,
		largeChargeCents,
		lowBalanceCents,
		unusualPercent: storedUnusualPercent(unusualPercent),
		unusualFromCents,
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
	/** Null: off. Left out: what is stored stays. `percent` is one of `UNUSUAL_PERCENTS`. */
	unusual?: { percent: UnusualPercent; from: string } | null;
	/** The currency the amounts were typed in, as the screen showed it. */
	currency: string;
	/** Off for the API, see `parseNetWorthBalanceCents`. */
	allowThousandsSeparator?: boolean;
}

export type AlertThreshold = 'largeCharge' | 'lowBalance' | 'unusualFrom';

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
		typed: string | null,
		read: (typed: string) => number | null,
		kept: number | null
	): number | null => {
		if (typed === null) return null;
		const cents = input.currency === denomination.currency ? read(typed) : null;
		if (cents !== null) return cents;
		refused.push(name);
		return kept;
	};
	const positive = (typed: string) => {
		const cents = parseManualAmountCents(typed, denomination);
		return cents !== null && cents > 0 ? cents : null;
	};
	const unusual =
		input.unusual === undefined
			? { percent: stored.unusualPercent, fromCents: stored.unusualFromCents }
			: {
					percent: input.unusual?.percent ?? null,
					fromCents: threshold(
						'unusualFrom',
						input.unusual?.from ?? null,
						positive,
						stored.unusualFromCents
					)
				};
	const data = {
		consentExpiry: input.consentExpiry,
		weeklyDigest: input.weeklyDigest,
		budgetLimit: input.budgetLimit,
		largeChargeCents: threshold(
			'largeCharge',
			input.largeCharge,
			positive,
			stored.largeChargeCents
		),
		lowBalanceCents: threshold(
			'lowBalance',
			input.lowBalance,
			(typed) => parseNetWorthBalanceCents(typed, denomination, input.allowThousandsSeparator),
			stored.lowBalanceCents
		),
		unusualPercent: unusual.percent,
		// The default is stored as no choice, or saving any alert would keep every amount in the base
		// of the day.
		unusualFromCents: unusual.fromCents === DEFAULT_UNUSUAL_FROM_CENTS ? null : unusual.fromCents,
		currency: denomination.currency,
		exponent: denomination.exponent
	};
	return { data, refused };
}

import { isExchange, type FoundExchange } from '$lib/domain/positions';
import type { Denomination } from '$lib/domain/money';
import { findRate } from '$lib/domain/conversion';
import { loadRates, todayUtc } from './conversion';
import { requestReferenceRefresh, type RefreshOptions } from './referenceRates';

/**
 * Today's rates between each currency and an account's, for a price typed in it (#1460). One with no
 * rate says so, never taken 1:1.
 */
export async function readExchanges(
	userId: string,
	currencies: Iterable<string>,
	account: Denomination
): Promise<Map<string, FoundExchange>> {
	const codes = [...new Set(currencies)].filter((code) => code !== account.currency);
	if (codes.length === 0) return new Map();
	const today = todayUtc();
	const rates = await loadRates(userId, codes, account, today, today);
	const to = findRate(rates, account.currency, today)?.rate;
	return new Map(
		codes.map((code) => {
			const from = findRate(rates, code, today)?.rate;
			if (!to) return [code, { missing: account.currency }];
			return [code, from ? { from, to } : { missing: code }];
		})
	);
}

/**
 * The same for one currency, after asking the ECB when no rate is stored: an install where all is
 * in euros holds none. That run is bounded in time and in number (`requestReferenceRefresh`).
 */
export async function fetchExchange(
	userId: string,
	currency: string,
	account: Denomination,
	options: RefreshOptions = {}
): Promise<FoundExchange> {
	const read = async () => (await readExchanges(userId, [currency], account)).get(currency)!;
	let found = await read();
	// Twice: the run already going on may have been asked for less than this one needs.
	for (let run = 0; run < 2 && !isExchange(found); run++) {
		await requestReferenceRefresh({ readNeed: async () => todayUtc(), ...options });
		found = await read();
	}
	return found;
}

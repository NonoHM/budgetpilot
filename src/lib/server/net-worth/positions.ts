import { createHash } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { denominationOf } from '$lib/domain/currencies';
import type { Denomination } from '$lib/domain/money';
import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
import {
	accountPrice,
	gainOf,
	isShownPrice,
	MAX_POSITION_NAME_LENGTH,
	MAX_POSITIONS,
	positionValueCents,
	positionsBalanceCents,
	QUANTITY,
	readTypedDecimal,
	shownPrice,
	UNIT_PRICE,
	isExchange,
	type Exchange,
	type FoundExchange,
	type Gain
} from '$lib/domain/positions';
import {
	asPriceCode,
	isPriceCode,
	isPriceSource,
	isUnlikelyMove,
	type PriceIssue,
	type PriceSource,
	type Quote
} from '$lib/domain/priceSources';
import { isStorableIsoDate } from '$lib/domain/transaction';
import * as m from '$lib/paraglide/messages';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { readExchanges } from '$lib/server/money/exchange';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { lockMember } from '$lib/server/receipts/removals';
import { normalizeId } from '$lib/server/transactions/where';
import { recordBalanceWithin } from './service';

/** The positions of an investment account (#1460), and the only writer of them but the restore. */

/** As typed: each text is read here. */
export type PositionChange =
	| {
			kind: 'save';
			/** Null for a new position. */
			id: string | null;
			name: string;
			quantity: string;
			price: string;
			/** What the price is in. Null when the form has no such field: the account's. */
			currency: string | null;
			/** The same price, at today's rate. */
			reprice?: boolean;
			/** Empty: not known. Null when the form has no such field: as it was. */
			paid: string | null;
			/** The code the price was read by, and its day. Empty: typed. Null or absent: as it was. */
			found?: { source: PriceSource; code: string; day: string } | 'none' | null;
	  }
	/** None for the cash alone. Each price is in the currency its position shows it in. */
	| { kind: 'prices'; prices: { id: string; price: string }[] }
	| { kind: 'remove'; id: string };

export interface PositionsForm {
	change: PositionChange;
	/** Posted by every window, which shows it: the balance is written from it. */
	cash: string;
	/** `AccountPositions.seen` of the page the window was opened on. */
	seen: string;
	/** The balance the window said it would write, in minor units. Null when it said none. */
	worth: string | null;
}

interface Position {
	id: string;
	name: string;
	quantity: string;
	price: string;
	pricedOn: string;
	quotedPrice: string | null;
	quotedCurrency: string | null;
	paidCents: number | null;
	/** Where the price is read from without being typed (#1955). Both or neither. */
	priceSource: string | null;
	priceCode: string | null;
	priceIssue: string | null;
}

export interface AccountPositions {
	positions: (Position & { valueCents: number })[];
	/** Null without positions. */
	cashCents: number | null;
	balanceCents: number;
	/** The balance less the positions and the cash. An older version leaves some, or a backup. */
	gapCents: number;
	/** Today's rates of the currencies the prices are in, those that have one. */
	exchanges: Record<string, Exchange>;
	/** What this state is, for a form to say which one it was opened on. */
	seen: string;
}

const POSITION = {
	id: true,
	name: true,
	quantity: true,
	price: true,
	pricedOn: true,
	quotedPrice: true,
	quotedCurrency: true,
	paidCents: true,
	priceSource: true,
	priceCode: true,
	priceIssue: true
} as const;

export async function readPositions(userId: string, accountId: string): Promise<AccountPositions> {
	const account = await ownAccount(prisma, userId, accountId);
	// Named one by one: a row of the database carries a symbol, which no page can be sent.
	const positions = account.positions.map((position) => ({
		id: position.id,
		name: position.name,
		quantity: position.quantity,
		price: position.price,
		pricedOn: position.pricedOn,
		quotedPrice: position.quotedPrice,
		quotedCurrency: position.quotedCurrency,
		paidCents: position.paidCents,
		priceSource: position.priceSource,
		priceCode: position.priceCode,
		priceIssue: position.priceIssue,
		// Never null for a stored one: both writers refuse a value past the bound.
		valueCents: positionValueCents(position, account) ?? 0
	}));
	const { cashCents, balanceCents } = account;
	const held = positions.reduce((sum, { valueCents }) => sum + valueCents, cashCents ?? 0);
	return {
		positions,
		cashCents,
		balanceCents,
		gapCents: positions.length > 0 ? balanceCents - held : 0,
		exchanges: Object.fromEntries(
			[...(await readExchanges(userId, currenciesOf(positions), account))].flatMap(
				([code, found]) => (isExchange(found) ? [[code, found]] : [])
			)
		),
		seen: stateOf(account)
	};
}

/** What the account's own prices are in. */
export async function positionsCurrency(userId: string, accountId: string): Promise<Denomination> {
	const { currency, exponent } = await ownAccount(prisma, userId, accountId);
	return { currency, exponent };
}

/** The gain of each open account where a price paid is known, by account. */
export async function readGains(userId: string): Promise<Map<string, Gain>> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: {
			userId,
			deletedAt: null,
			type: 'investment',
			positions: { some: { userId, paidCents: { not: null } } }
		},
		select: {
			id: true,
			currency: true,
			exponent: true,
			positions: { where: { userId }, select: { quantity: true, price: true, paidCents: true } }
		}
	});
	const gains = new Map<string, Gain>();
	for (const account of accounts) {
		const gain = gainOf(account.positions, account);
		if (gain) gains.set(account.id, gain);
	}
	return gains;
}

/** One change of a window: the positions, the cash and the balance, all or none. */
export async function changePositions(
	userId: string,
	accountId: string,
	{ change, cash, seen, worth }: PositionsForm,
	locale: string
): Promise<void> {
	// Read before the member's lock: what changes in between is out of date, and refused as such.
	const before = await ownAccount(prisma, userId, accountId);
	const exchanges = await readExchanges(
		userId,
		change.kind === 'save' && change.currency
			? [change.currency]
			: currenciesOf(change.kind === 'prices' ? before.positions : []),
		before
	);
	await prisma.$transaction(async (tx) => {
		await lockMember(tx, userId);
		const account = await ownAccount(tx, userId, accountId);
		if (account.type !== 'investment') throw error(400, m.positions_error_type());
		// Positions already there win over a bank that comes back (`recordSyncedBalance`).
		if (account.positions.length === 0 && account.accounts.length > 0) {
			throw error(409, m.positions_error_synced());
		}

		const cashCents = parseNetWorthBalanceCents(cash, account);
		if (cashCents === null) throw error(400, m.positions_error_cash());
		const now = new Date();
		const today = now.toISOString().slice(0, 10);
		const fresh = seen === stateOf(account);
		const positions = changed(userId, account, change, {
			locale,
			today,
			fresh,
			exchanges
		});
		if (positions.length > MAX_POSITIONS) {
			throw error(400, m.positions_error_too_many({ max: MAX_POSITIONS }));
		}
		const balanceCents = positionsBalanceCents(positions, cashCents, account);
		if (balanceCents === null) throw error(400, m.positions_error_too_large());

		const next = {
			positions,
			balanceCents,
			// Without a position the account is one balance again, which the cash now is.
			cashCents: positions.length > 0 ? cashCents : null
		};
		// The same form again, after a lost answer or a double click: it is done, and says so.
		if (stateOf(next) === stateOf(account)) return;
		if (!fresh) throw error(409, m.positions_error_stale());
		// What the window showed is what is stored: a rate can move, or arrive, while it is open.
		if (worth !== null && worth !== String(balanceCents)) {
			throw error(409, m.positions_error_rate_moved());
		}

		await writePositions(tx, userId, account.id, account.positions, positions);
		await tx.netWorthAccount.updateMany({
			where: { id: account.id, userId },
			data: { cashCents: next.cashCents }
		});
		await recordBalanceWithin(tx, userId, account, {
			type: 'investment',
			balanceCents,
			fromPositions: true
		});
	});
}

async function ownAccount(
	tx: Pick<TransactionClient, 'netWorthAccount'>,
	userId: string,
	accountId: string
) {
	const id = normalizeId(accountId);
	const account =
		id &&
		(await tx.netWorthAccount.findFirst({
			where: { id, userId, deletedAt: null },
			select: {
				id: true,
				type: true,
				balanceCents: true,
				cashCents: true,
				currency: true,
				exponent: true,
				positions: {
					where: { userId },
					orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
					select: POSITION
				},
				accounts: { where: { userId, bankConnectionId: { not: null } }, select: { id: true } }
			}
		}));
	if (!account) {
		logReferenceRefused(userId, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}
	return account;
}

/** A position not stored yet has no id. */
type Draft = Omit<Position, 'id'> & { id: string | null };

interface Changing {
	locale: string;
	today: string;
	/** The window shows the account as it is stored. */
	fresh: boolean;
	exchanges: ReadonlyMap<string, FoundExchange>;
}

const NO_SOURCE = { priceSource: null, priceCode: null, priceIssue: null } as const;

const currenciesOf = (positions: readonly Position[]) =>
	positions.flatMap(({ quotedCurrency }) => quotedCurrency ?? []);

function changed(
	userId: string,
	account: Denomination & { positions: Position[] },
	change: PositionChange,
	{ locale, today, fresh, exchanges }: Changing
): Draft[] {
	const own = (id: string) => {
		const position = account.positions.find((held) => held.id === id);
		if (!position) {
			// Removed since the window opened: out of date, and no stranger's reference.
			if (!fresh) throw error(409, m.positions_error_stale());
			logReferenceRefused(userId, 'investment_position');
			throw error(404, m.positions_error_not_found());
		}
		return position;
	};
	const priced = (text: string, currency: string, before?: Position, reprice = false) => {
		const said = readTypedDecimal(text, locale, UNIT_PRICE);
		if (said === null) throw error(400, m.positions_error_price());
		if (!denominationOf(currency)) throw error(400, m.money_error_currency_not_listed());
		const quoted =
			currency === account.currency
				? { quotedPrice: null, quotedCurrency: null }
				: { quotedPrice: said, quotedCurrency: currency };
		// A price left as it was shown says nothing of today, nor does today's rate of it.
		const typed = { price: said, currency };
		const kept = !reprice && before && isShownPrice(before, typed, account);
		const found = exchanges.get(currency);
		const exchange = isExchange(found) ? found : null;
		if (!kept && quoted.quotedCurrency && !exchange) {
			const missing = found && 'missing' in found ? found.missing : currency;
			if (!fresh) throw error(409, m.positions_error_stale());
			throw error(400, m.positions_error_rate({ currency: missing }));
		}
		const price = accountPrice(typed, account, exchange, kept ? before : null);
		if (price === null) throw error(400, m.positions_error_too_large());
		return { ...quoted, price, pricedOn: kept ? before.pricedOn : today };
	};

	switch (change.kind) {
		case 'remove':
			// Sent again, it finds the position already gone: the same result.
			if (fresh) own(change.id);
			return account.positions.filter((held) => held.id !== change.id);
		case 'prices': {
			const prices = new Map(
				change.prices.map(({ id, price }) => {
					const held = own(id);
					return [id, priced(price, held.quotedCurrency ?? account.currency, held)] as const;
				})
			);
			return account.positions.map((held) => ({ ...held, ...prices.get(held.id) }));
		}
		case 'save': {
			const name = change.name.trim();
			if (!name || name.length > MAX_POSITION_NAME_LENGTH) {
				throw error(400, m.positions_error_name());
			}
			const quantity = readTypedDecimal(change.quantity, locale, QUANTITY);
			if (quantity === null) throw error(400, m.positions_error_quantity());
			const before = change.id === null ? undefined : own(change.id);
			const paid = change.paid?.trim();
			const paidCents = paid
				? parseNetWorthBalanceCents(paid, account)
				: paid === undefined
					? (before?.paidCents ?? null)
					: null;
			if ((paid && paidCents === null) || (paidCents ?? 0) < 0) {
				throw error(400, m.positions_error_paid());
			}

			const { found } = change;
			if (
				found &&
				found !== 'none' &&
				!(isPriceSource(found.source) && isPriceCode(found.code) && isStorableIsoDate(found.day))
			) {
				throw error(400, m.price_error_code());
			}
			const nameKey = computeNameKey(name);
			const namesake = account.positions.find(
				(held) => held.id !== before?.id && computeNameKey(held.name) === nameKey
			);
			const saved = {
				name,
				quantity,
				paidCents,
				...priced(
					change.price,
					change.currency ?? account.currency,
					before ?? namesake,
					// Sent again, the one it made is there: at that day's rate already.
					change.reprice && before !== undefined
				),
				...(found === 'none' && NO_SOURCE),
				...(found &&
					found !== 'none' && {
						priceSource: found.source,
						priceCode: asPriceCode(found.code),
						priceIssue: null,
						// The day it was traded, which today is not on a Sunday.
						pricedOn: found.day < today ? found.day : today
					})
			};
			if (namesake) {
				// From a window that already shows it, it is a second one, whose value left the cash.
				const same =
					!fresh &&
					!before &&
					namesake.name === name &&
					namesake.quantity === quantity &&
					namesake.price === saved.price &&
					namesake.quotedCurrency === saved.quotedCurrency &&
					namesake.paidCents === paidCents &&
					(!('priceCode' in saved) || namesake.priceCode === saved.priceCode);
				if (!same) throw error(400, m.positions_error_duplicate_name());
				return account.positions;
			}
			return before
				? account.positions.map((held) => (held.id === before.id ? { ...held, ...saved } : held))
				: [...account.positions, { id: null, ...NO_SOURCE, ...saved }];
		}
	}
}

/** What a source said of a code: its last price, or why there is none. */
export type PriceAnswer = { quote: Quote } | { issue: PriceIssue };
export const priceKey = (source: string, code: string) => `${source}:${code}`;

/**
 * The prices read for one account (#1955), written at once: one point of its curve a day, however
 * many positions it holds. The balance moves by what the values moved, so whatever else it counts
 * stays. Written again with the same answers, it changes nothing.
 *
 * Read again under the member's lock: a position that has another code by then, or an account closed
 * or no longer an investment, is left as it is. Answers whether anything was written.
 */
export async function applyPrices(
	userId: string,
	accountId: string,
	answers: ReadonlyMap<string, PriceAnswer>,
	now = new Date()
): Promise<boolean> {
	const live = { id: accountId, userId, deletedAt: null, type: 'investment' } as const;
	const unit = await prisma.netWorthAccount.findFirst({
		where: live,
		select: { currency: true, exponent: true }
	});
	if (!unit) return false;
	// Before the lock, as `changePositions` does: these reads would wait on it.
	const exchanges = await readExchanges(
		userId,
		[...answers.values()].flatMap((answer) => ('quote' in answer ? answer.quote.currency : [])),
		unit
	);
	return prisma.$transaction(async (tx) => {
		await lockMember(tx, userId);
		const account = await tx.netWorthAccount.findFirst({
			where: live,
			select: {
				id: true,
				balanceCents: true,
				currency: true,
				exponent: true,
				positions: { where: { userId }, select: POSITION }
			}
		});
		if (!account || account.currency !== unit.currency) return false;
		const today = now.toISOString().slice(0, 10);
		const { positions } = account;
		const next = positions.map((held) => {
			const answer =
				held.priceSource && held.priceCode
					? answers.get(priceKey(held.priceSource, held.priceCode))
					: undefined;
			return answer ? repriced(held, answer, account, exchanges, today) : held;
		});
		const worth = (held: readonly Position[]) => positionsBalanceCents(held, 0, account);
		const [before, after] = [worth(positions), worth(next)];
		if (before === null || after === null) return false;
		const balanceCents = positionsBalanceCents([], account.balanceCents + after - before, account);
		if (balanceCents === null) return false;
		const changes = next.some((position, i) => position !== positions[i]);
		if (changes) await writePositions(tx, userId, account.id, positions, next);
		if (after !== before) {
			await recordBalanceWithin(tx, userId, account, {
				type: 'investment',
				balanceCents,
				fromPositions: true
			});
		}
		return changes;
	});
}

/** The position with the price read, or with why it was not taken: its last one and its day stay. */
function repriced(
	held: Position,
	answer: PriceAnswer,
	account: Denomination,
	exchanges: ReadonlyMap<string, FoundExchange>,
	today: string
): Position {
	const kept = (issue: PriceIssue | null) =>
		held.priceIssue === issue ? held : { ...held, priceIssue: issue };
	if ('issue' in answer) return kept(answer.issue);
	const { price: said, currency, day } = answer.quote;
	const last = shownPrice(held, account);
	if (currency !== last.denomination.currency) return kept('currency');
	const pricedOn = day < today ? day : today;
	if (pricedOn < held.pricedOn || (pricedOn === held.pricedOn && said === last.price)) {
		return kept(null);
	}
	if (isUnlikelyMove(last.price, said, held.priceSource)) return kept('jump');
	const found = exchanges.get(currency);
	const price = accountPrice({ price: said, currency }, account, isExchange(found) ? found : null);
	if (price === null) return kept('rate');
	const next = {
		...held,
		price,
		pricedOn,
		quotedPrice: held.quotedCurrency ? said : null,
		priceIssue: null
	};
	// Past what a position holds: a price nobody can check is not one to write.
	return positionValueCents(next, account) === null ? kept('jump') : next;
}

async function writePositions(
	tx: TransactionClient,
	userId: string,
	accountId: string,
	before: Position[],
	after: Draft[]
): Promise<void> {
	const kept = new Set(after.map(({ id }) => id));
	const removed = before.filter(({ id }) => !kept.has(id)).map(({ id }) => id);
	if (removed.length > 0) {
		await tx.investmentPosition.deleteMany({ where: { id: { in: removed }, userId, accountId } });
	}
	const known = new Map(before.map((position) => [position.id, JSON.stringify(position)]));
	for (const position of after) {
		const { id, ...values } = position;
		const data = { ...values, nameKey: computeNameKey(position.name) };
		if (id === null) {
			await tx.investmentPosition.create({ data: { ...data, userId, accountId } });
		} else if (known.get(id) !== JSON.stringify(position)) {
			await tx.investmentPosition.updateMany({ where: { id, userId, accountId }, data });
		}
	}
}

/** A digest of everything a window shows, so any change since it opened gives another one. */
function stateOf({
	positions,
	cashCents,
	balanceCents
}: {
	positions: Draft[];
	cashCents: number | null;
	balanceCents: number;
}): string {
	const rows = positions.map((position) => [
		position.id,
		position.name,
		position.quantity,
		position.price,
		position.pricedOn,
		position.quotedPrice,
		position.quotedCurrency,
		position.paidCents,
		position.priceSource,
		position.priceCode,
		position.priceIssue
	]);
	return createHash('sha256')
		.update(JSON.stringify([balanceCents, cashCents, rows]))
		.digest('hex');
}

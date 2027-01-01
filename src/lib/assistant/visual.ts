import { budgetStatus, byUrgency } from '$lib/domain/budget';
import { formatMonthRange, formatShortDate, formatShortRange } from '$lib/domain/dateFormat';
import { CATEGORY_PALETTE_OTHERS } from '$lib/domain/colors';
import { formatBudgetDelta, formatCents } from '$lib/money/display';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { AssistantCard } from '$lib/server/assistant/answer';
import type { Amount, CardValue } from '$lib/server/assistant/card';
import type { ProgressTone } from '$lib/components/ui/ProgressBar.svelte';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import type { Turn } from './conversation.svelte';
import { normalizeForMatch } from '$lib/domain/normalize';
import { CARD_LIST } from './limits';

/**
 * WHAT A CARD LOOKS LIKE (#1995, A3). One visual for each answer: what it is about, one figure, one
 * drawing, a link. It is chosen from the tool and from what came back, never from what the model wrote.
 *
 * Call it while rendering: amounts go through `$lib/money/display`, which hides them in discreet mode.
 */
export interface Visual {
	kind: VisualKind;
	/** What the figure is, and over which days. */
	caption: string;
	figure: string;
	beside?: string;
	/** One line under the figure. */
	note?: { text: string; bad?: boolean };
	drawing?: Drawing;
	/** Rows of the same kind that are not drawn, where no figure tells. */
	more?: number;
	link: { href: string; label: string };
	/** Rows with no exchange rate, which no figure here holds. */
	leftOut?: { count: number; currencies: string[] };
}
export type VisualKind =
	| 'figure'
	| 'split'
	| 'months'
	| 'cash'
	| 'compare'
	| 'list'
	| 'budget'
	| 'budgets'
	| 'bills'
	| 'subs'
	| 'forecast'
	| 'networth'
	| 'goal'
	/** Nothing of the kind is there: no budget, no goal, no balance. */
	| 'none';

/** A share is of the longest bar, 0 to 100. */
export interface Bar {
	key: string;
	label: string;
	href?: string;
	text: string;
	aside?: string;
	share: number;
	color?: string;
	tone?: 'in' | 'out';
}
export interface ListRow {
	key: string;
	label: string;
	href?: string;
	date?: string;
	text: string;
	late?: boolean;
	/** On the line of days: 0 is today, 1 the end of the month. */
	at?: number;
}
export interface MonthBar {
	key: string;
	at: number;
	/** Under the bar. */
	short: string;
	name: string;
	label: string;
	count: string;
	sides: { tone: 'in' | 'out'; height: number; over: boolean; text: string }[];
	/** Against the budget. */
	status?: { text: string; over: boolean };
}
export interface CurvePoint {
	key: string;
	at: number;
	top: number;
	text: string;
	when: string;
	label: string;
	change?: string;
	planned: { label: string; text: string }[];
}
export interface Gauge {
	key: string;
	label: string;
	href?: string;
	percent: number;
	tone: ProgressTone;
	text: string;
	over: boolean;
}
export type Drawing =
	| { kind: 'bars'; rows: Bar[] }
	| {
			kind: 'pairs';
			now: string;
			before: string;
			rows: (Bar & { beforeText: string; beforeShare: number; change: string })[];
	  }
	| { kind: 'months'; months: MonthBar[]; limit?: { text: string; height: number } }
	| {
			kind: 'curve';
			points: CurvePoint[];
			/** The point the figure is about. */
			marked: number;
			/** Where zero is, from the top, when it is in the drawing. */
			zero?: number;
			from: string;
			to: string;
	  }
	| {
			kind: 'gauge';
			percent: number;
			tone: ProgressTone;
			text: string;
			over: boolean;
			rows: ListRow[];
	  }
	| { kind: 'gauges'; rows: Gauge[] }
	| { kind: 'rows'; rows: ListRow[]; end?: string };

export interface VisualOptions {
	/** The day in UTC, as the server reads it. */
	today: string;
	/** The question is about what the payments cost, not about what is left to pay. */
	yearly?: boolean;
}

type Fields = { readonly [key: string]: CardValue };
type Card = Pick<AssistantCard, 'tool' | 'data' | 'chart' | 'href'>;

const ROWS = 3;
const SLICES = 4;

const fields = (value: CardValue): Fields =>
	typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
const list = (value: CardValue): Fields[] =>
	Array.isArray(value) ? (value as readonly CardValue[]).map(fields) : [];
const text = (value: CardValue): string => (typeof value === 'string' ? value : '');
const count = (value: CardValue): number => (typeof value === 'number' ? value : 0);
const amountOf = (value: CardValue): Amount | undefined =>
	'cents' in fields(value) ? (value as Amount) : undefined;
/** A category, a goal, a payee or an account, with the link to its rows. */
const nameOf = (value: CardValue) => {
	const { name, outside, href, color } = fields(value);
	return {
		label: text(name) || text(outside),
		href: text(href) || undefined,
		color: text(color) || undefined
	};
};

type Sign = Intl.NumberFormatOptions['signDisplay'];
const shown = (amount: Amount, signDisplay: Sign = 'auto') =>
	formatCents(amount.cents, getLocale(), amount, signDisplay);
const change = (after: Amount, before: Amount): Amount => ({
	...after,
	cents: after.cents - before.cents
});
const share = (part: number, whole: number) =>
	whole <= 0 ? 0 : Math.min(100, Math.max(0, (100 * part) / whole));
const percentText = (part: number, whole: number) =>
	new Intl.NumberFormat(getLocale(), { style: 'percent' }).format(whole > 0 ? part / whole : 0);

const monthEnd = (month: string) => {
	const [year, number] = month.split('-').map(Number);
	return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
};
/** Whole months by their names, the year when it is another one, and any other days as they are. */
export function periodText(from: string, to: string, today: string): string {
	const whole = from.endsWith('-01') && to === monthEnd(to.slice(0, 7));
	if (!whole) return formatShortRange(from, to, getLocale());
	const year = from.slice(0, 4);
	if (from === `${year}-01-01` && to === `${year}-12-31`) return year;
	if (from.slice(0, 7) === to.slice(0, 7)) return monthText(from, today);
	return formatMonthRange(from.slice(0, 7), to.slice(0, 7), getLocale());
}
function monthText(date: string, today: string, month: 'long' | 'short' | 'narrow' = 'long') {
	return new Intl.DateTimeFormat(getLocale(), {
		month,
		year: month !== 'narrow' && date.slice(0, 4) !== today.slice(0, 4) ? 'numeric' : undefined,
		timeZone: 'UTC'
	}).format(new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`));
}
const capital = (words: string) => words.charAt(0).toLocaleUpperCase(getLocale()) + words.slice(1);
const transactionsText = (number: number) =>
	number === 0
		? m.assistant_no_transaction()
		: number === 1
			? m.assistant_transactions_one()
			: m.assistant_transactions_other({ count: number });

/** The page a link opens counts as it always does, so the label promises no number. */
function linkTo(card: Card): Visual['link'] {
	const { pathname, searchParams } = new URL(card.href, 'http://app.invalid');
	const label = pathname.startsWith('/transactions')
		? m.assistant_see_transactions()
		: pathname.startsWith('/budgets')
			? m.assistant_see_budgets()
			: pathname.startsWith('/upcoming-bills')
				? m.assistant_see_bills()
				: card.tool === 'get_goals'
					? m.assistant_see_goals()
					: pathname.startsWith('/net-worth')
						? m.assistant_see_net_worth()
						: searchParams.get('view') === 'forecast'
							? m.assistant_see_forecast()
							: m.assistant_see_report();
	return { href: card.href, label };
}

export function readVisual(card: Card, options: VisualOptions): Visual {
	const data = fields(card.data);
	const visual = READERS[card.tool](data, card, options);
	// A comparison has its own on each side.
	const leftOut = [data, fields(data.period), fields(data.compared_with)]
		.map((each) => fields(each.not_counted))
		.filter(({ rows }) => count(rows) > 0);
	return {
		...visual,
		link: linkTo(card),
		...(leftOut.length > 0 && {
			leftOut: {
				count: leftOut.reduce((total, { rows }) => total + count(rows), 0),
				currencies: [
					...new Set(
						leftOut.flatMap(({ currencies }) => list(currencies).map((each) => nameOf(each).label))
					)
				]
			}
		})
	};
}

const YEARLY =
	/\b(abonnements?|factures?|subscriptions?|bills?)\b.*\b(baisser|reduire|diminuer|economiser|lower|lowered|reduce|cut|save|an|year|yearly)\b|\b(baisser|reduire|diminuer|lower|reduce|cut)\b.*\b(abonnements?|factures?|subscriptions?|bills?)\b/;
/** The payments drawn by what they cost in a year, and not by what is left to pay. */
export const asksYearly = (question: string) => YEARLY.test(normalizeForMatch(question));

/** The drawing of a question: of the last tool that ran. */
export function turnVisual({ cards, question }: Turn): Visual | undefined {
	const card = cards.at(-1);
	return (
		card &&
		readVisual(card, {
			today: new Date().toISOString().slice(0, 10),
			yearly: asksYearly(question)
		})
	);
}
/** The figure in words, for a screen reader: the sentence after it is often about it without naming it. */
export const visualText = ({ caption, figure, beside, note }: Visual) =>
	[`${caption}, ${[figure, beside].filter(Boolean).join(' ')}`, ...(note ? [note.text] : [])].join(
		'. '
	);

/** What is counted in a list the server cut: « 15+ » when it goes on. */
const atLeast = (number: number, more: boolean) => (more ? `${number}+` : number);

/** What is beyond the rows drawn. */
const beyond = (number: number) => (number > ROWS ? { more: number - ROWS } : {});

type Read = Omit<Visual, 'link' | 'leftOut'>;
type Reader = (data: Fields, card: Card, options: VisualOptions) => Read;

const readTotals: Reader = (data, { chart, href }, { today }) => {
	// The months drawn start with the member's first transaction, and so does what is said of them.
	const drawn = chart?.kind === 'months' ? chart.months : [];
	const first = drawn.length > 0 ? `${drawn[0].month}-01` : '';
	const final = drawn.length > 0 ? monthEnd(drawn[drawn.length - 1].month) : '9999-12-31';
	const period = periodText(
		text(data.from) > first ? text(data.from) : first,
		text(data.to) < final ? text(data.to) : final,
		today
	);
	const searched = new URL(href, 'http://app.invalid').searchParams.get('q');
	const named = [searched && m.search_phrase_text({ text: searched }), nameOf(data.category).label]
		.filter(Boolean)
		.join(', ');
	const [spent, received] = [amountOf(data.spent), amountOf(data.received)];
	// Asked about one shop or one category, both sides come back, and one is most often nothing.
	const both =
		spent && received && !(named && (spent.cents === 0 || received.cents === 0))
			? { spent, received }
			: undefined;
	const main = !spent
		? received!
		: received && (named ? received.cents > spent.cents : spent.cents === 0)
			? received
			: spent;
	const side = main === spent ? 'spent' : 'received';
	const words = side === 'spent' ? m.assistant_spent() : m.assistant_received();
	const transactions = count(data.transactions);
	// Under a name, a figure reads as spending unless it says otherwise.
	const what = named && !both && side === 'received' ? `${named}, ${words}` : named;
	const about = (words: string) => m.assistant_caption({ what: what || words, period });
	const transfers = count(data.transfers_left_out);
	// Said where the figure is about them: a name that only transfers hold, or nothing counted at all.
	const apart =
		transfers > 0 && (named || transactions === 0)
			? [m.assistant_transfers_left_out({ count: transfers })]
			: [];
	const noted = (...said: string[]) =>
		said.length + apart.length > 0 ? { note: { text: [...said, ...apart].join(' · ') } } : {};

	if (chart?.kind === 'months') {
		const sides = both ? (['received', 'spent'] as const) : ([side] as const);
		const average = chart.average?.[side];
		const over = amountOf(data.spent_more_than_received_by);
		return {
			kind: 'months',
			...(both && !named
				? {
						caption: about(over ? m.assistant_overspent() : m.assistant_put_aside()),
						figure: shown(over ?? amountOf(data.left_over) ?? main)
					}
				: {
						caption: about(words),
						figure: shown(main),
						// Money in and out under one name: which one the figure is.
						...(both && { beside: words }),
						...noted(
							...(average
								? [
										chart.average!.months < chart.months.length
											? m.assistant_average_before({
													amount: shown(average),
													month: monthText(chart.months[chart.average!.months].month, today)
												})
											: m.assistant_average({ amount: shown(average) })
									]
								: [])
						)
					}),
			drawing: drawMonths(chart, sides, today)
		};
	}
	if (both) {
		const over = amountOf(data.spent_more_than_received_by);
		const most = Math.max(both.spent.cents, both.received.cents);
		return {
			kind: 'cash',
			caption: about(over ? m.assistant_overspent() : m.assistant_put_aside()),
			figure: shown(over ?? amountOf(data.left_over) ?? main),
			...noted(),
			...(named && { beside: words }),
			...(transactions === 0
				? { beside: transactionsText(0) }
				: {
						drawing: {
							kind: 'bars',
							rows: [
								{
									key: 'in',
									label: m.assistant_received(),
									amount: both.received,
									tone: 'in' as const
								},
								{ key: 'out', label: m.assistant_spent(), amount: both.spent, tone: 'out' as const }
							].map(({ amount, ...row }) => ({
								...row,
								text: shown(amount),
								share: share(amount.cents, most)
							}))
						}
					})
		};
	}
	const split = fields(side === 'spent' ? data.spent_by_category : data.received_by_category);
	const slices = list(split.list);
	if (slices.length > 1) {
		return {
			kind: 'split',
			caption: about(words),
			figure: shown(main),
			drawing: { kind: 'bars', rows: drawSplit(slices, amountOf(split.others), main) }
		};
	}
	return {
		kind: 'figure',
		caption: about(words),
		figure: shown(main),
		beside: transactionsText(transactions),
		...noted(...(chart?.kind === 'before' ? versus(chart, side, text(data.to), today) : []))
	};
};

function versus(
	{ period, before }: Extract<NonNullable<Card['chart']>, { kind: 'before' }>,
	side: 'spent' | 'received',
	asked: string,
	today: string
): string[] {
	const [now, then] = [period[side], before[side]];
	if (!now || !then) return [];
	const moved = change(now, then);
	const earlier = periodText(before.from, before.to, today);
	if (moved.cents === 0) return [m.assistant_same_as({ period: earlier })];
	const words = { change: shown(moved, 'exceptZero'), before: earlier };
	return [
		period.to === asked
			? m.assistant_versus(words)
			: // A period still running: what is dated later is in the figure, and compared with nothing.
				m.assistant_versus_days({
					...words,
					days: formatShortRange(period.from, period.to, getLocale())
				})
	];
}

function drawSplit(slices: Fields[], others: Amount | undefined, total: Amount): Bar[] {
	const known = slices.flatMap((slice) => {
		const amount = amountOf(slice.amount);
		return amount ? [{ ...nameOf(slice.category), amount }] : [];
	});
	const first = known.slice(0, known.length === SLICES + 1 && !others ? SLICES + 1 : SLICES);
	const rest =
		known.slice(first.length).reduce((sum, { amount }) => sum + amount.cents, 0) +
		(others?.cents ?? 0);
	const rows = [
		...first,
		...(rest > 0
			? [
					{
						label: m.assistant_others(),
						href: undefined,
						color: CATEGORY_PALETTE_OTHERS,
						amount: { ...total, cents: rest }
					}
				]
			: [])
	];
	const most = Math.max(...rows.map(({ amount }) => amount.cents));
	return rows.map(({ label, href, color, amount }, index) => ({
		key: String(index),
		label,
		href,
		color: color ?? CATEGORY_PALETTE_OTHERS,
		text: shown(amount),
		aside: percentText(amount.cents, total.cents),
		share: share(amount.cents, most)
	}));
}

/** Room above the highest bar for its figure. */
const HEADROOM = 1.15;
function drawMonths(
	{ months, limit }: Extract<NonNullable<Card['chart']>, { kind: 'months' }>,
	sides: readonly ('spent' | 'received')[],
	today: string
): Drawing {
	const all = months.flatMap((month) => sides.map((side) => month[side]?.cents ?? 0));
	const top = Math.max(...all, limit?.cents ?? 0) * HEADROOM;
	const short = months.length > 6 ? 'narrow' : 'short';
	return {
		kind: 'months',
		...(limit && { limit: { text: shown(limit), height: share(limit.cents, top) } }),
		months: months.map((month, index) => {
			const name = capital(monthText(month.month, today));
			const drawn = sides.flatMap((side) => {
				const amount = month[side];
				return amount ? [{ side, amount }] : [];
			});
			const spent = month.spent;
			const status =
				limit && spent
					? {
							text: formatBudgetDelta(spent.cents, limit.cents, limit).text,
							over: spent.cents > limit.cents
						}
					: undefined;
			const said = drawn.map(({ side, amount }) =>
				sides.length === 1
					? shown(amount)
					: m.assistant_side({
							what: side === 'spent' ? m.assistant_spent() : m.assistant_received(),
							amount: shown(amount)
						})
			);
			const counted = transactionsText(month.transactions);
			return {
				key: month.month,
				at: (index + 0.5) / months.length,
				short: new Intl.DateTimeFormat(getLocale(), { month: short, timeZone: 'UTC' }).format(
					new Date(`${month.month}-01T00:00:00.000Z`)
				),
				name,
				count: counted,
				label: [name, ...said, ...(status ? [status.text] : []), counted].join(', '),
				sides: drawn.map(({ side, amount }, at) => ({
					tone: side === 'spent' ? ('out' as const) : ('in' as const),
					height: share(amount.cents, top),
					over: side === 'spent' && status?.over === true,
					text: said[at]
				})),
				status
			};
		})
	};
}

const readCompare: Reader = (data, _, { today }) => {
	const [now, before] = [fields(data.period), fields(data.compared_with)];
	const [nowText, beforeText] = [now, before].map((side) =>
		periodText(text(side.from), text(side.to), today)
	);
	const [spent, earlier] = [amountOf(now.spent)!, amountOf(before.spent)!];
	const moved = change(spent, earlier);
	const caption = m.assistant_compared({ period: capital(nowText), before: beforeText });
	const changes = list(data.spending_that_changed_most).slice(0, ROWS);
	const sides = changes.flatMap(({ period, compared_with }) => [
		amountOf(period)!.cents,
		amountOf(compared_with)!.cents
	]);
	const most = Math.max(...sides, 0);
	// Rows without a rate are missing from a side: both totals, and no difference.
	if ('no_comparison' in data) {
		const larger = Math.max(spent.cents, earlier.cents);
		return {
			kind: 'compare',
			caption,
			figure: shown(spent),
			beside: m.assistant_of_spending(),
			drawing: {
				kind: 'bars',
				rows: [
					{ key: 'now', label: capital(nowText), amount: spent },
					{ key: 'before', label: capital(beforeText), amount: earlier }
				].map(({ amount, ...row }) => ({
					...row,
					tone: 'out' as const,
					text: shown(amount),
					share: share(amount.cents, larger)
				}))
			}
		};
	}
	return {
		kind: 'compare',
		caption,
		figure: shown(moved, 'exceptZero'),
		beside: m.assistant_of_spending(),
		...(changes.length > 0 && {
			drawing: {
				kind: 'pairs',
				now: capital(nowText),
				before: capital(beforeText),
				rows: changes.map((each, index) => {
					const [after, past] = [amountOf(each.period)!, amountOf(each.compared_with)!];
					return {
						key: String(index),
						...nameOf(each.category),
						text: shown(after),
						share: share(after.cents, most),
						beforeText: shown(past),
						beforeShare: share(past.cents, most),
						change: shown(change(after, past), 'exceptZero')
					};
				})
			}
		})
	};
};

const readList: Reader = (data, { href }, { today }) => {
	const found = count(data.found);
	const total = amountOf(data.total);
	const rows = list(data.transactions).slice(0, ROWS);
	const { searchParams } = new URL(href, 'http://app.invalid');
	const [searched, category, kind] = ['q', 'category', 'type'].map((key) => searchParams.get(key));
	const named = [
		searched && m.search_phrase_text({ text: searched }),
		category && categoryDisplayName(category, getLocale())
	].filter(Boolean);
	const least = amountOf(data.from_amount);
	const what = [
		named.length > 0
			? [...named, ...(kind === 'income' ? [m.assistant_received()] : [])].join(', ')
			: kind === 'expense'
				? m.assistant_spent()
				: kind === 'income'
					? m.assistant_received()
					: m.nav_transactions(),
		...(least ? [m.assistant_from_amount({ amount: shown(least) })] : [])
	].join(' ');
	const transfers = count(data.transfers_left_out);
	return {
		kind: 'list',
		...(transfers > 0 &&
			(named.length > 0 || found === 0) && {
				note: { text: m.assistant_transfers_left_out({ count: transfers }) }
			}),
		caption: m.assistant_caption({
			what,
			period: periodText(text(data.from), text(data.to), today)
		}),
		...(total && found > 0
			? { figure: shown(total), beside: transactionsText(found) }
			: { figure: transactionsText(found) }),
		...(rows.length > 0 && {
			drawing: {
				kind: 'rows',
				rows: rows.map((row, index) => {
					const amount = amountOf(row.amount)!;
					// Without a total both kinds are here, and the sign tells them apart.
					const signed = {
						...amount,
						cents: row.kind === 'expense' ? -amount.cents : amount.cents
					};
					return {
						key: String(index),
						label: nameOf(row.label).label,
						date: formatShortDate(text(row.date), getLocale()),
						text: total ? shown(amount) : shown(signed, 'exceptZero')
					};
				})
			}
		})
	};
};

const readBudgets: Reader = (data, { chart }, { today }) => {
	const month = monthText(text(data.month), today);
	const budgets = list(data.budgets).map((budget) => {
		const [limit, spent] = [amountOf(budget.limit)!, amountOf(budget.spent)!];
		const { text: delta } = formatBudgetDelta(spent.cents, limit.cents, limit);
		const status = budgetStatus(spent.cents, limit.cents);
		return {
			...nameOf(budget.category),
			limit,
			spent,
			spentCents: spent.cents,
			availableCents: limit.cents,
			percent: limit.cents > 0 ? share(spent.cents, limit.cents) : spent.cents > 0 ? 100 : 0,
			tone: ({ over_budget: 'danger', near_limit: 'warning', ok: 'ok' } as const)[status],
			text: delta,
			over: status === 'over_budget'
		};
	});
	const only = nameOf(data.category).label;
	const caption = m.assistant_caption({ what: only || m.nav_budgets(), period: month });
	const elsewhere = count(data.budgets_in_another_currency);
	if (budgets.length === 0) {
		const other = elsewhere > 0 || text(data.no_budget).includes('another currency');
		return {
			kind: 'none',
			caption,
			figure: other ? m.assistant_budget_elsewhere() : m.assistant_no_budget()
		};
	}
	if (only) {
		const [{ limit, spent, percent, tone, text: delta, over }] = budgets;
		const largest = chart?.kind === 'rows' ? chart.largest : [];
		return {
			kind: 'budget',
			caption,
			figure: shown(spent),
			beside: m.assistant_of_limit({ amount: shown(limit) }),
			...(chart?.kind === 'rows' && beyond(chart.transactions)),
			drawing: {
				kind: 'gauge',
				percent,
				tone,
				text: delta,
				over,
				rows: largest.map(({ date, label, amount }, index) => ({
					key: String(index),
					label: label.outside,
					date: formatShortDate(date, getLocale()),
					text: shown(amount)
				}))
			}
		};
	}
	const over = budgets.filter((budget) => budget.over).length;
	return {
		kind: 'budgets',
		caption,
		figure:
			over === 0
				? m.assistant_budgets_over_none()
				: over === 1
					? m.assistant_budgets_over_one()
					: m.assistant_budgets_over_other({
							// The server sends the most urgent first, and a part of them.
							count: atLeast(over, over === budgets.length && count(data.budgets_in_all) > over)
						}),
		beside: m.assistant_out_of({ count: count(data.budgets_in_all) || budgets.length }),
		...(elsewhere > 0 && { note: { text: m.assistant_budgets_elsewhere({ count: elsewhere }) } }),
		drawing: {
			kind: 'gauges',
			rows: byUrgency(budgets)
				.slice(0, ROWS)
				.map(({ label, href, percent, tone, text, over }, index) => ({
					key: String(index),
					label,
					href,
					percent,
					tone,
					text,
					over
				}))
		}
	};
};

const TIMES_A_YEAR: Record<string, number> = {
	weekly: 52,
	biweekly: 26,
	monthly: 12,
	quarterly: 4,
	yearly: 1
};
/**
 * Two rows of one label: the same payment met twice in the month, as a weekly one is or a rent paid on
 * the 1st and the 31st, or two payments a bank names alike. In doubt one is counted: the sum is « at least ».
 */
function isAgain(held: Fields, row: Fields): boolean {
	if (held.every !== row.every) return false;
	const days = Math.abs(Date.parse(text(held.date)) - Date.parse(text(row.date))) / 86_400_000;
	return (
		TIMES_A_YEAR[text(row.every)] > 12 ||
		days > 20 ||
		amountOf(held.amount)!.cents === amountOf(row.amount)!.cents
	);
}

const readBills: Reader = (data, _, { today, yearly }) => {
	const month = text(data.month);
	const isExpense = (row: Fields) => row.kind === 'expense';
	if (yearly) {
		const payments: { label: string; href?: string; row: Fields; year: Amount }[] = [];
		// What the app only guesses is in no total of the page either.
		for (const row of [...list(data.still_to_come), ...list(data.already_paid_or_received)]) {
			if (!isExpense(row)) continue;
			const { label, href } = nameOf(row.name);
			const amount = amountOf(row.amount)!;
			const times = TIMES_A_YEAR[text(row.every)] ?? 1;
			if (payments.some((each) => each.label === label && isAgain(each.row, row))) continue;
			payments.push({ label, href, row, year: { ...amount, cents: amount.cents * times } });
		}
		const dearest = payments.sort((a, b) => b.year.cents - a.year.cents);
		if (dearest.length > 0) {
			const [{ year }] = dearest;
			const sum = dearest.reduce((total, each) => total + each.year.cents, 0);
			return {
				kind: 'subs',
				caption: m.assistant_caption({
					what: m.assistant_recurring(),
					period: monthText(month, today)
				}),
				figure: shown({ ...year, cents: sum }),
				// The card holds the payments of one month: one due every quarter or year is often missing.
				beside: m.assistant_a_year_at_least(),
				...beyond(dearest.length),
				drawing: {
					kind: 'bars',
					rows: dearest.slice(0, ROWS).map((each, index) => ({
						key: String(index),
						label: each.label,
						href: each.href,
						text: shown(each.year),
						aside: m.assistant_a_month({
							amount: shown({ ...each.year, cents: Math.round(each.year.cents / 12) })
						}),
						share: share(each.year.cents, year.cents),
						tone: 'out'
					}))
				}
			};
		}
	}
	const left = amountOf(data.still_to_pay)!;
	const open = list(data.still_to_come);
	const coming = open.filter(isExpense);
	const guessed = list(data.uncertain_and_not_counted).filter(isExpense).length;
	const end = monthEnd(month);
	const day = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`);
	const at = (iso: string) => share(day(iso) - day(today), day(end) - day(today)) / 100;
	return {
		kind: 'bills',
		caption: m.assistant_caption({ what: m.assistant_to_pay(), period: monthText(month, today) }),
		figure: shown(left),
		beside:
			coming.length === 0
				? m.assistant_no_bill()
				: coming.length === 1
					? m.assistant_bills_one()
					: m.assistant_bills_other({
							count: atLeast(coming.length, open.length === CARD_LIST)
						}),
		...(coming.length === 0 &&
			guessed > 0 && { note: { text: m.assistant_bills_guessed({ count: guessed }) } }),
		...(coming.length > 0 && {
			drawing: {
				kind: 'rows',
				...(today < end && { end: formatShortDate(end, getLocale()) }),
				rows: coming.slice(0, ROWS).map((row, index) => {
					const date = text(row.date);
					const { label, href } = nameOf(row.name);
					return {
						key: String(index),
						label,
						href,
						date: row.late === true ? m.assistant_late() : formatShortDate(date, getLocale()),
						late: row.late === true,
						text: shown(amountOf(row.amount)!),
						at: at(date)
					};
				})
			}
		})
	};
};

/** Each value from the top of the drawing, in percent, between a floor and a ceiling. */
const heights = (floor: number, ceiling: number) => (value: number) =>
	100 - (100 * (value - floor)) / (ceiling - floor || 1);
/** Away from the edges, where half of a dot would be cut. */
const along = (index: number, length: number) => 0.015 + (0.97 * index) / Math.max(1, length - 1);

const readForecast: Reader = (data, { chart }) => {
	if (chart?.kind !== 'balance') {
		return { kind: 'none', caption: m.reports_view_forecast(), figure: m.assistant_no_balance() };
	}
	const { days } = chart;
	const cents = days.map(({ balance }) => balance.cents);
	const marked = cents.indexOf(Math.min(...cents));
	const lowest = days[marked];
	const floor = Math.min(0, lowest.balance.cents);
	const ceiling = Math.max(0, ...cents);
	const top = heights(floor, ceiling + (ceiling - floor) * 0.08);
	const below = text(data.first_day_below_zero);
	const when = (date: string, index: number) =>
		index === 0 ? m.forecast_chart_today_label() : formatShortDate(date, getLocale());
	return {
		kind: 'forecast',
		caption: m.assistant_caption({ what: m.assistant_lowest(), period: when(lowest.date, marked) }),
		figure: shown(lowest.balance),
		note: below
			? {
					text: m.assistant_below_zero({ date: formatShortDate(below, getLocale()) }),
					bad: true
				}
			: { text: m.assistant_never_below() },
		drawing: {
			kind: 'curve',
			marked,
			zero: top(0),
			from: when(days[0].date, 0),
			to: formatShortDate(days[days.length - 1].date, getLocale()),
			points: days.map(({ date, balance, planned = [] }, index) => {
				const rows = planned.map(({ label, kind, amount }) => ({
					label: label.outside,
					text: shown(
						{ ...amount, cents: kind === 'expense' ? -amount.cents : amount.cents },
						'exceptZero'
					)
				}));
				return {
					key: date,
					at: along(index, days.length),
					top: top(balance.cents),
					text: shown(balance),
					when: when(date, index),
					label: [
						when(date, index),
						shown(balance),
						...rows.map(({ label, text }) => `${label} ${text}`)
					].join(', '),
					planned: rows
				};
			})
		}
	};
};

const readNetWorth: Reader = (data, { chart }, { today }) => {
	const caption = m.assistant_net_worth();
	const total = amountOf(data.total);
	if (total) {
		const accounts = list(data.accounts)
			.map((account) => ({
				...nameOf(account.name),
				asked: account.asked_about === true,
				owed: amountOf(account.owed),
				amount: (amountOf(account.owed) ?? amountOf(account.balance))!
			}))
			.sort((a, b) => Number(b.asked) - Number(a.asked) || b.amount.cents - a.amount.cents);
		// Each in its own currency, so no bar sets one against the other.
		return {
			kind: 'networth',
			caption,
			figure: shown(total),
			...beyond(count(data.accounts_in_all) || accounts.length),
			...(accounts.length > 0 && {
				drawing: {
					kind: 'rows',
					rows: accounts.slice(0, ROWS).map(({ label, owed, amount }, index) => ({
						key: String(index),
						label,
						...(owed && { date: m.assistant_owed() }),
						text: shown({ ...amount, cents: owed ? -Math.abs(amount.cents) : amount.cents })
					}))
				}
			})
		};
	}
	const [start, end] = [fields(data.start), fields(data.end)];
	const [first, last] = [amountOf(start.total), amountOf(end.total)];
	if (!first || !last) return { kind: 'none', caption, figure: m.assistant_no_balance() };
	const moved = change(last, first);
	const since = formatShortDate(text(start.date), getLocale());
	const missed = count(data.accounts_not_counted);
	const notes = [
		// Since the day of the figure itself, nothing could have changed.
		...(text(start.date) === text(end.date)
			? []
			: moved.cents === 0
				? [m.assistant_same_since({ date: since })]
				: [m.assistant_since({ change: shown(moved, 'exceptZero'), date: since })]),
		...(missed > 0 ? [m.assistant_accounts_missed({ count: missed })] : [])
	];
	const points = chart?.kind === 'worth' ? chart.points : [];
	const cents = points.map(({ total }) => total.cents);
	const [low, high] = [Math.min(...cents), Math.max(...cents)];
	const room = (high - low) * 0.12;
	const top = heights(low - room, high + room);
	return {
		kind: 'networth',
		caption: m.assistant_caption({
			what: caption,
			period: formatShortDate(text(end.date), getLocale())
		}),
		figure: shown(last),
		...(notes.length > 0 && { note: { text: notes.join(' · ') } }),
		// A flat line says less than « unchanged » does.
		...(low < high && {
			drawing: {
				kind: 'curve',
				marked: points.length - 1,
				from: capital(monthText(points[0].date, today, 'short')),
				to: capital(monthText(points[points.length - 1].date, today, 'short')),
				points: points.map(({ date, total }, index) => {
					const earlier = points[index - 1]?.total;
					const moved = earlier && shown(change(total, earlier), 'exceptZero');
					const when = formatShortDate(date, getLocale());
					return {
						key: `${index}`,
						at: along(index, points.length),
						top: top(total.cents),
						text: shown(total),
						when,
						label: [when, shown(total), ...(moved ? [moved] : [])].join(', '),
						change: moved || undefined,
						planned: []
					};
				})
			}
		})
	};
};

const GOAL_TONE: Record<string, ProgressTone> = { 'behind schedule': 'warning' };

const readGoals: Reader = (data, _, { today }) => {
	const goals = list(data.goals).map((goal) => ({
		...goal,
		label: nameOf(goal.goal).label,
		target: amountOf(goal.target)!,
		saved: amountOf(goal.saved)!,
		percent: count(fields(goal.progress).percent),
		tone: GOAL_TONE[text(goal.status)] ?? 'ok'
	}));
	if (goals.length === 0) {
		return { kind: 'none', caption: m.assistant_goals(), figure: m.assistant_no_goal() };
	}
	const asked = goals.filter((goal) => 'asked_about' in goal && goal.asked_about === true);
	const [only] = asked.length === 1 ? asked : goals.length === 1 ? goals : [];
	if (only) {
		const { due, needed_each_month } = only as Fields;
		const pace = amountOf(needed_each_month);
		const month = text(due) && capital(monthText(text(due), today));
		return {
			kind: 'goal',
			caption: only.label,
			figure: shown(only.saved),
			beside: m.assistant_of_limit({ amount: shown(only.target) }),
			drawing: {
				kind: 'gauge',
				percent: share(only.percent, 100),
				tone: only.tone,
				text: [
					percentText(only.percent, 100),
					...(month && pace ? [m.assistant_pace({ month, amount: shown(pace) })] : [])
				].join(' · '),
				over: false,
				rows: []
			}
		};
	}
	const late = goals.filter(({ tone }) => tone === 'warning').length;
	const rows = goals.toSorted(
		(a, b) => Number(b.tone === 'warning') - Number(a.tone === 'warning')
	);
	const inAll = count(data.goals_in_all) || goals.length;
	return {
		kind: 'goal',
		caption: m.assistant_goals(),
		figure:
			late === 0
				? m.assistant_goals_late_none()
				: late === 1
					? m.assistant_goals_late_one()
					: m.assistant_goals_late_other({
							// The server sends the ones asked about, then the late ones, and a part of them.
							count: atLeast(late, inAll > goals.length && late + asked.length >= goals.length)
						}),
		beside: m.assistant_out_of({ count: inAll }),
		drawing: {
			kind: 'gauges',
			rows: rows.slice(0, ROWS).map(({ label, percent, tone }, index) => ({
				key: String(index),
				label,
				percent: share(percent, 100),
				tone,
				text: percentText(percent, 100),
				over: false
			}))
		}
	};
};

const READERS: Record<AssistantCard['tool'], Reader> = {
	get_totals: readTotals,
	compare_periods: readCompare,
	find_transactions: readList,
	get_budgets: readBudgets,
	get_recurring_payments: readBills,
	get_forecast: readForecast,
	get_net_worth: readNetWorth,
	get_goals: readGoals
};

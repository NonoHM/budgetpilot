import { z } from 'zod';
import { countedInIncomeAndExpense, sumIncomeAndExpense } from '$lib/domain/allocation';
import type { CategoryAllocation } from '$lib/domain/allocation';
import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { categoryColor } from '$lib/domain/colors';
import { DEFAULT_FORECAST_DAYS } from '$lib/domain/lookAhead';
import type { Denomination } from '$lib/domain/money';
import { computeNetWorthTotal } from '$lib/domain/netWorth';
import { normalizeForMatch } from '$lib/domain/normalize';
import { computeSuggestedMonthlyPaceCents } from '$lib/domain/savingsGoal';
import { getTransactionKind, type TransactionKind } from '$lib/domain/transaction';
import type { Locale } from '$lib/paraglide/runtime';
import { byUrgency } from '$lib/domain/budget';
import { CARD_LIST } from '$lib/assistant/limits';
import { readBudgetMonth } from '$lib/server/budget/month';
import { readFirstTransactionDate, type DashboardData } from '$lib/server/budget/dashboard';
import { readCategoryColors } from '$lib/server/categories/colors';
import { exclusiveEndOf } from '$lib/server/date-range';
import { prisma } from '$lib/server/db';
import { toDisplayCashFlowForecast } from '$lib/server/forecast';
import type { ModelTool } from '$lib/server/insights/modelProtocol';
import { convertBalances, type Coverage } from '$lib/server/money/conversion';
import { inTotalsCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { readNetWorthAccounts, readNetWorthSeries } from '$lib/server/net-worth/service';
import { refusingParse } from '$lib/server/refusingParse';
import { readForecastWithCoverage, readTransactionsForRange } from '$lib/server/reports/read';
import { viewSavingsGoals } from '$lib/server/savings-goals/service';
import { getCurrentBillsMonth, readBillsMonth } from '$lib/server/upcoming-bills/service';
import { amount, named, outside, readableName, type CardValue } from './card';
import type { Chart, MonthSums } from './chart';
import {
	comparable,
	lastDayOf,
	monthsIn,
	PERIOD_MAX_CHARS,
	periodBefore,
	readPeriod,
	type AssistantPeriod
} from './period';

/**
 * WHAT THE ASSISTANT MAY READ (#1995, A2), and nothing it may write. Each tool is one question people
 * ask, over the functions the screens read, so a card and its screen hold the same figures. The app
 * works out days, differences and percentages: the model only chooses.
 *
 * NO TOOL NAMES A MEMBER. Whose data it is comes from the session, through `Reader.userId`, and the
 * strict schemas refuse an argument that is not listed (AISVS 1.0 C5.2.1).
 *
 * « Spent » and « received » are the Reports screen's: linked transfers and rows marked as transfers
 * are left out, and counted on the card. A budget counts as its own screen does.
 *
 * A CHANGE HAS A DIRECTION, NOT A SIGN (`rose_by`, `fell_by`), and only a balance can be negative: a
 * small model reads « -239.91 » either way.
 */
export interface Reader {
	userId: string;
	locale: Locale;
	base: Denomination;
	now: Date;
	/** The day in UTC, as every screen reads it. */
	today: string;
	/** The member's stored category names. */
	categories: readonly string[];
	/** What `categoryColor` reads, as on every screen. */
	colors: Record<string, string>;
	/** The words of the question, folded: what tells « my Livret A » from the other accounts. */
	asked: ReadonlySet<string>;
	/** Once it is aborted, no other range is read. */
	signal?: AbortSignal;
	/** One range is read once in a question. */
	ranges: Map<string, Promise<DashboardData>>;
}

/** What a tool found. The model is given `data` alone: see `chart.ts`. */
interface Found {
	data: CardValue;
	href: string;
	chart?: Chart;
}
/** A tool's answer: a card, or what the model has to correct. */
export type ToolAnswer = Found | { error: string };

const ROWS = 10;
/** Months a chart has a bar for, and the longest period that is compared with the one before. */
const CHART_MONTHS = { least: 3, most: 12 };
const BUDGET_ROWS = 3;
/** Choices listed to the model. Another category is still found by its name. */
const CATEGORY_CHOICES = 60;
/** A name costs at most a token a byte, and the list goes out three times: this keeps room for the rest. */
const CATEGORY_CHOICES_MAX_BYTES = 1500;

const foldedWords = (text: string) =>
	normalizeForMatch(text)
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 2);

export async function createReader(
	userId: string,
	question: string,
	locale: Locale,
	{ now = new Date(), signal }: { now?: Date; signal?: AbortSignal } = {}
): Promise<Reader> {
	const [base, colors, categories] = await Promise.all([
		totalsCurrency(userId),
		readCategoryColors(userId),
		prisma.category.findMany({
			where: { userId },
			orderBy: [{ name: 'asc' }, { id: 'asc' }],
			select: { name: true }
		})
	]);
	return {
		userId,
		locale,
		base,
		colors,
		now,
		signal,
		today: now.toISOString().slice(0, 10),
		categories: categories.map(({ name }) => name),
		asked: new Set(foldedWords(question)),
		ranges: new Map()
	};
}

const shownCategory = (reader: Reader, name: string) => categoryDisplayName(name, reader.locale);

/** The names the model may choose from, as it reads them everywhere else. */
export function categoryChoices(reader: Reader): string[] {
	const names = reader.categories
		.map((name) => readableName(shownCategory(reader, name)))
		.filter((name) => name !== null);
	let room = CATEGORY_CHOICES_MAX_BYTES;
	return [...new Set(names)]
		.slice(0, CATEGORY_CHOICES)
		.filter((name) => (room -= Buffer.byteLength(name)) >= 0);
}

const PERIOD =
	'A month is written 2026-11, a year 2026, several months 2026-03..2026-06 with both included, « since November » is written since 2026-11. The app works out the days.';
const periodOf = (what: string) => z.string().max(PERIOD_MAX_CHARS).describe(`${what} ${PERIOD}`);
const category = z.string().min(1).max(80).optional().describe('Only this category.');
const label = z
	.string()
	.trim()
	.min(1)
	.max(60)
	.optional()
	.describe('Only transactions whose label holds this text, such as a shop.');
const kind = z.enum(['expense', 'income']).optional();

class Refused extends Error {}

function periodIn(reader: Reader, asked: string): AssistantPeriod {
	const period = readPeriod(asked, reader.today);
	if (!period) throw new Refused('period: write a month as 2026-11, a year as 2026.');
	return period;
}

async function rangeOf(reader: Reader, { from, to }: AssistantPeriod): Promise<DashboardData> {
	const key = `${from}/${to}`;
	const known = reader.ranges.get(key);
	if (known) return known;
	reader.signal?.throwIfAborted();
	const read = readTransactionsForRange(
		reader.userId,
		new Date(`${from}T00:00:00.000Z`),
		exclusiveEndOf(new Date(`${to}T00:00:00.000Z`))
	);
	reader.ranges.set(key, read);
	return read;
}

interface Filter {
	category?: string;
	label?: string;
	kind?: TransactionKind;
}

/** The member's own name for what the model chose, or a refusal the model can act on. */
function storedCategory(reader: Reader, asked: string | undefined): string | undefined {
	if (asked === undefined) return undefined;
	const wanted = normalizeForMatch(asked);
	const found = reader.categories.find((name) => {
		const shown = shownCategory(reader, name);
		const read = readableName(shown);
		return (
			normalizeForMatch(shown) === wanted || (read !== null && normalizeForMatch(read) === wanted)
		);
	});
	if (found === undefined) throw new Refused('category: not one of the categories listed.');
	return found;
}

function keep(
	{ transactions, allocations }: DashboardData,
	{ category, label, kind }: Filter
): CategoryAllocation[] {
	const text = label === undefined ? undefined : normalizeForMatch(label);
	const labelled =
		text === undefined
			? null
			: new Set(
					transactions
						.filter((each) => normalizeForMatch(each.label).includes(text))
						.map(({ id }) => id)
				);
	const key = category === undefined ? undefined : normalizeForMatch(category);
	return allocations.filter(
		(each) =>
			(kind === undefined || each.kind === kind) &&
			(key === undefined || normalizeForMatch(each.category) === key) &&
			(labelled === null || labelled.has(each.transactionId))
	);
}

const transactionsIn = (allocations: readonly CategoryAllocation[]) =>
	new Set(allocations.map(({ transactionId }) => transactionId)).size;

/** Own transfers among them, which « spent » and « received » leave out. */
const transfersIn = (allocations: readonly CategoryAllocation[]) =>
	transactionsIn(allocations) - transactionsIn(countedInIncomeAndExpense(allocations)) || undefined;

/**
 * One entry a month, but for the months before the member's first transaction and the empty ones
 * after the last to hold one, to come: « nothing spent » is not what the member would say of them. What is left adds up to the card.
 */
async function byMonth(
	reader: Reader,
	period: AssistantPeriod,
	{ transactions, coverage }: DashboardData,
	matching: readonly CategoryAllocation[],
	kind: TransactionKind | undefined
): Promise<Extract<Chart, { kind: 'months' }> | undefined> {
	const asked = monthsIn(period);
	if (asked.length < CHART_MONTHS.least || asked.length > CHART_MONTHS.most) return undefined;
	const recorded = new Set(transactions.map(({ date }) => date.slice(0, 7)));
	const thisMonth = reader.today.slice(0, 7);
	const firstDay = await readFirstTransactionDate(reader.userId);
	const first = asked.findIndex((month) => firstDay !== null && month >= firstDay.slice(0, 7));
	const last = asked.findLastIndex((month) => month <= thisMonth || recorded.has(month));
	const months = first < 0 ? [] : asked.slice(first, last + 1);
	if (months.length < CHART_MONTHS.least) return undefined;
	const sums = months.map((month) => {
		const own = matching.filter(({ date }) => date.startsWith(month));
		return {
			month,
			transactions: transactionsIn(countedInIncomeAndExpense(own)),
			...sumIncomeAndExpense(own)
		};
	});
	const shown = (incomeCents: number, expenseCents: number): MonthSums => ({
		...(kind !== 'income' && { spent: amount(expenseCents, reader.base) }),
		...(kind !== 'expense' && { received: amount(incomeCents, reader.base) })
	});
	const over = sums.filter(({ month }) => month < thisMonth);
	const mean = (side: 'incomeCents' | 'expenseCents') =>
		Math.round(over.reduce((total, each) => total + each[side], 0) / over.length);
	return {
		kind: 'months',
		months: sums.map(({ month, transactions, incomeCents, expenseCents }) => ({
			month,
			transactions,
			...shown(incomeCents, expenseCents)
		})),
		...(over.length > 0 &&
			coverage.leftOut.count === 0 && {
				average: { months: over.length, ...shown(mean('incomeCents'), mean('expenseCents')) }
			})
	};
}

/** The same days of the period before, or nothing when the two cannot be compared. */
async function before(
	reader: Reader,
	asked: AssistantPeriod,
	whole: DashboardData,
	filter: Filter
): Promise<Extract<Chart, { kind: 'before' }> | undefined> {
	if (asked.from > reader.today || monthsIn(asked).length > CHART_MONTHS.most) return undefined;
	const earlier = periodBefore(asked, reader.today);
	if (!earlier) return undefined;
	const sides = await Promise.all(
		comparable(asked, earlier, reader.today).map(async (period, index) => {
			const read = index === 0 ? whole : await rangeOf(reader, period);
			const { incomeCents, expenseCents } = sumIncomeAndExpense(
				keep(read, filter).filter(({ date }) => date <= period.to)
			);
			return {
				read,
				shown: {
					from: period.from,
					to: period.to,
					...(filter.kind !== 'income' && { spent: amount(expenseCents, reader.base) }),
					...(filter.kind !== 'expense' && { received: amount(incomeCents, reader.base) })
				}
			};
		})
	);
	// As on Reports: a period with rows left out is no base for a comparison, nor is an empty one.
	if (sides.some(({ read }) => read.coverage.leftOut.count > 0)) return undefined;
	if (sides[1].read.transactions.length === 0) return undefined;
	return { kind: 'before', period: sides[0].shown, before: sides[1].shown };
}

/** The largest rows a budget counts: own transfers too, and a split purchase for its part alone. */
function largestOf(
	reader: Reader,
	read: DashboardData,
	category: string
): Extract<Chart, { kind: 'rows' }> {
	const spent = new Map<string, number>();
	for (const { transactionId, amountCents } of keep(read, { category, kind: 'expense' })) {
		spent.set(transactionId, (spent.get(transactionId) ?? 0) + Math.abs(amountCents));
	}
	const rows = read.transactions
		.flatMap(({ id, date, label }) => {
			const cents = spent.get(id);
			return cents === undefined ? [] : [{ date, label, cents }];
		})
		.sort((a, b) => b.cents - a.cents);
	return {
		kind: 'rows',
		transactions: rows.length,
		largest: rows.slice(0, BUDGET_ROWS).map(({ date, label, cents }) => ({
			date,
			label: outside(label),
			amount: amount(cents, reader.base)
		}))
	};
}

/** The monthly budget of a category as it is set today. None when an earlier month carries over into
 *  it: its limit then changes from a month to the next, and no one line is right. */
async function budgetLimit(reader: Reader, category: string) {
	const budgets = await prisma.monthlyBudget.findMany({
		where: { userId: reader.userId, carryFromMonth: null, ...inTotalsCurrency(reader.base) },
		select: { categoryName: true, amountCents: true }
	});
	const key = normalizeForMatch(category);
	const budget = budgets.find(({ categoryName }) => normalizeForMatch(categoryName) === key);
	return budget && amount(budget.amountCents, reader.base);
}

/** Nothing when nothing was left out, so that the model reads no zero. */
const notCounted = ({ leftOut }: Coverage) =>
	leftOut.count === 0
		? undefined
		: {
				rows: leftOut.count,
				currencies: leftOut.currencies.map((code) => named(code)),
				why: 'no exchange rate'
			};

const dayRange = ({ from, to, running }: AssistantPeriod) => ({
	from,
	to,
	...(running && { still_running: true })
});

function listed(reader: Reader, from: AssistantPeriod, { category, label, kind }: Filter): string {
	const params = new URLSearchParams();
	if (label) params.set('q', label);
	if (category) params.set('category', category);
	params.set('from', from.from);
	params.set('to', from.to);
	if (kind) params.set('type', kind);
	return `/transactions?${params}`;
}

/** A category with the link to its rows: by the name it is stored under, which may not be the shown one. */
function linkedCategory(
	reader: Reader,
	period: AssistantPeriod,
	filter: Omit<Filter, 'category'> & { category: string | null }
) {
	const category = filter.category ?? UNCLASSIFIED_CATEGORY;
	return named(
		shownCategory(reader, category),
		listed(reader, period, { ...filter, category }),
		categoryColor(reader.colors, category)
	);
}

/** Reports leaves transfers out as a card does, so its totals over the same days are the card's. */
const reported = ({ from, to }: AssistantPeriod) =>
	`/reports?${new URLSearchParams({ period: 'custom', from, to })}`;

/** None of nothing, and none of a debt: a worth that goes from -1,820 to 3,613 did not grow by 299%. */
const percentOf = (part: number, whole: number) =>
	whole <= 0 ? undefined : { percent: Math.round((part / whole) * 100) };

const moved = (after: number, earlier: number, denomination: Denomination) => {
	const by = amount(Math.abs(after - earlier), denomination);
	if (after === earlier) return { no_change: true };
	return {
		...(after > earlier ? { rose_by: by } : { fell_by: by }),
		in_percent: percentOf(Math.abs(after - earlier), earlier)
	};
};

/** Whether the question names it, for a model that is given no name. */
const mentions = (reader: Reader, text: string) =>
	foldedWords(text).some((word) => reader.asked.has(word)) || undefined;
/** What any question about goals says: « Holiday savings » is not named by « the savings goals ». */
const GOAL_WORDS = new Set(
	foldedWords(
		'the for and are savings saving goal goals les des une pour épargne objectif objectifs'
	)
);
const mentionsGoal = (reader: Reader, name: string) =>
	mentions(
		reader,
		foldedWords(name)
			.filter((word) => !GOAL_WORDS.has(word))
			.join(' ')
	);

type Bill = Awaited<ReturnType<typeof readBillsMonth>>['bills']['rows'][number];
/**
 * One list for each answer to « is it still to come? »: with the status in each row, the model read a
 * paid bill as one to pay. Each has its own length, for a card the model has room to read. A guess of the app is apart because `still_to_pay` does not count it.
 */
const BILL_LISTS: [string, number, (row: Bill) => boolean][] = [
	['still_to_come', CARD_LIST, (row) => isOpen(row) && row.tier !== 'uncertain'],
	['uncertain_and_not_counted', 5, (row) => isOpen(row) && row.tier === 'uncertain'],
	['already_paid_or_received', ROWS, (row) => row.status === 'settled'],
	['ignored_by_the_member', 3, (row) => row.status === 'ignored']
];
/** The transactions behind a bill, by id as on its own page: no shop's name in an address. */
function paidBefore({ actionPayload }: Bill): string | undefined {
	const ids: string[] = JSON.parse(actionPayload.anchorTransactionIds);
	return ids.length > 0
		? `/transactions?${new URLSearchParams({ ids: ids.join(',') })}`
		: undefined;
}
const isOpen = ({ status }: Bill) => status === 'upcoming' || status === 'overdue';

type WorthPoint = Awaited<ReturnType<typeof readNetWorthSeries>>['points'][number];
/** From the card's start to its end, with the last total known at the end of each month between. */
function worthByMonth(
	reader: Reader,
	period: AssistantPeriod,
	points: readonly WorthPoint[],
	start: WorthPoint,
	end: WorthPoint
): Extract<Chart, { kind: 'worth' }> {
	const dayOf = ({ capturedAt }: WorthPoint) => capturedAt.slice(0, 10);
	const later = (a: string, b: string) => (a > b ? a : b);
	const drawn = (date: string, { totalCents }: WorthPoint) => ({
		date,
		total: amount(totalCents, reader.base)
	});
	// A restored balance can be dated after today, and the card ends on it.
	const until = later(reader.today, dayOf(end)).slice(0, 7);
	const line = [drawn(dayOf(start), start)];
	// Both lists are in order, so one pass is enough however many balances there are.
	let at = -1;
	for (const month of monthsIn(period)) {
		if (month > until) break;
		const last = lastDayOf(month);
		while (at + 1 < points.length && dayOf(points[at + 1]) <= last) at++;
		// Nothing is recorded yet.
		if (at < 0) continue;
		const isThisMonth = month === reader.today.slice(0, 7);
		const point = drawn(isThisMonth ? later(reader.today, dayOf(points[at])) : last, points[at]);
		const isStart = point.date === line[0].date && point.total.cents === line[0].total.cents;
		if (!isStart) line.push(point);
	}
	return { kind: 'worth', points: line };
}

interface Tool<S extends z.ZodType> {
	description: string;
	arguments: S;
	run(asked: z.output<S>, reader: Reader): Promise<Found>;
}
const tool = <S extends z.ZodType>(definition: Tool<S>) => definition;
const NOTHING = z.strictObject({});

export const TOOLS = {
	get_totals: tool({
		description:
			'What was spent and received over a period: the total, the number of transactions and the split by category. Use it for any « how much ».',
		arguments: z.strictObject({
			period: periodOf('The period.'),
			category,
			label,
			kind: kind.describe('Left out: both.')
		}),
		async run(asked, reader) {
			const period = periodIn(reader, asked.period);
			const filter = { ...asked, category: storedCategory(reader, asked.category) };
			const read = await rangeOf(reader, period);
			const matching = keep(read, filter);
			const counted = countedInIncomeAndExpense(matching);
			const { incomeCents, expenseCents } = sumIncomeAndExpense(matching);
			const { income, expenses } = buildCashFlowSankey(matching, Infinity);
			const split = (side: typeof income, kind: TransactionKind) => ({
				list: side.slice(0, ROWS).map(({ category, cents }) => ({
					category: linkedCategory(reader, period, { ...filter, category, kind }),
					amount: amount(cents, reader.base)
				})),
				...(side.length > ROWS && {
					others: amount(
						side.slice(ROWS).reduce((total, { cents }) => total + cents, 0),
						reader.base
					)
				})
			});
			const whole = !filter.category && !filter.label && !filter.kind;
			const left = incomeCents - expenseCents;
			const months = await byMonth(reader, period, read, matching, filter.kind);
			const limit =
				// A budget counts own transfers and these bars do not: with one among them, a bar under the
				// line could be a budget gone over.
				months &&
				filter.category &&
				!filter.label &&
				filter.kind !== 'income' &&
				!transfersIn(matching)
					? await budgetLimit(reader, filter.category)
					: undefined;
			return {
				chart: months
					? { ...months, ...(limit && { limit }) }
					: await before(reader, period, read, filter),
				href: whole ? reported(period) : listed(reader, period, filter),
				data: {
					...dayRange(period),
					...(filter.category && { category: named(shownCategory(reader, filter.category)) }),
					...(filter.kind !== 'income' && { spent: amount(expenseCents, reader.base) }),
					...(filter.kind !== 'expense' && { received: amount(incomeCents, reader.base) }),
					...(whole && {
						[left < 0 ? 'spent_more_than_received_by' : 'left_over']: amount(
							Math.abs(left),
							reader.base
						)
					}),
					transactions: transactionsIn(counted),
					...(!filter.category && {
						...(expenses.length > 0 && { spent_by_category: split(expenses, 'expense') }),
						...(income.length > 0 && { received_by_category: split(income, 'income') })
					}),
					transfers_left_out: transfersIn(matching),
					not_counted: notCounted(read.coverage)
				}
			};
		}
	}),

	compare_periods: tool({
		description:
			'What changed between two periods, in total and by category. Use it for « why » and « more than ».',
		arguments: z.strictObject({
			period: periodOf('The period asked about.'),
			with: periodOf('The period to compare it with.')
		}),
		async run(asked, reader) {
			const whole = [periodIn(reader, asked.period), periodIn(reader, asked.with)] as const;
			const [now, before] = await Promise.all(
				comparable(...whole, reader.today).map(async (period, index) => {
					const read = await rangeOf(reader, period);
					// What is typed in ahead is in no change, and is still said.
					const ahead =
						period.running && period.to < whole[index].to
							? await rangeOf(reader, whole[index])
							: null;
					const later =
						ahead && sumIncomeAndExpense(ahead.allocations.filter(({ date }) => date > period.to));
					const spent = new Map(
						buildCashFlowSankey(read.allocations, Infinity).expenses.map(
							({ category, cents }) => [category ?? UNCLASSIFIED_CATEGORY, cents] as const
						)
					);
					return {
						period,
						spent,
						...sumIncomeAndExpense(read.allocations),
						read,
						later,
						coverage: (ahead ?? read).coverage
					};
				})
			);
			// As on Reports: a period with rows left out is no base for a comparison.
			const partial = now.read.coverage.leftOut.count + before.read.coverage.leftOut.count > 0;
			const side = (each: typeof now) => ({
				...dayRange(each.period),
				spent: amount(each.expenseCents, reader.base),
				received: amount(each.incomeCents, reader.base),
				...(each.later &&
					(each.later.expenseCents > 0 || each.later.incomeCents > 0) && {
						dated_later_and_not_compared: {
							spent: amount(each.later.expenseCents, reader.base),
							received: amount(each.later.incomeCents, reader.base)
						}
					}),
				transfers_left_out: transfersIn(each.read.allocations),
				not_counted: notCounted(each.coverage)
			});
			const byCategory = [...new Set([...now.spent.keys(), ...before.spent.keys()])]
				.map((name) => ({
					name,
					after: now.spent.get(name) ?? 0,
					earlier: before.spent.get(name) ?? 0
				}))
				.filter(({ after, earlier }) => after !== earlier)
				.sort((a, b) => Math.abs(b.after - b.earlier) - Math.abs(a.after - a.earlier));
			return {
				href: reported(now.period),
				data: {
					period: side(now),
					compared_with: side(before),
					...(partial
						? { no_comparison: 'rows without an exchange rate are missing from a period' }
						: {
								spending: moved(now.expenseCents, before.expenseCents, reader.base),
								income: moved(now.incomeCents, before.incomeCents, reader.base),
								spending_that_changed_most: byCategory
									.slice(0, 8)
									.map(({ name, after, earlier }) => ({
										category: linkedCategory(reader, (after > 0 ? now : before).period, {
											category: name,
											kind: 'expense'
										}),
										period: amount(after, reader.base),
										compared_with: amount(earlier, reader.base),
										...moved(after, earlier, reader.base)
									}))
							})
				}
			};
		}
	}),

	find_transactions: tool({
		description:
			'The transactions that match, ten at most. Use it to name or show single transactions.',
		arguments: z.strictObject({
			period: periodOf('The period.'),
			label,
			category,
			min_amount: z
				.number()
				.nonnegative()
				.max(1e12)
				.optional()
				.describe('Only from this amount, without a sign.'),
			order: z.enum(['newest', 'largest']).optional().describe('Left out: newest.'),
			kind: kind.describe('Left out: both, and expenses for the largest.')
		}),
		async run(asked, reader) {
			const period = periodIn(reader, asked.period);
			const filter = {
				...asked,
				category: storedCategory(reader, asked.category),
				kind: asked.kind ?? (asked.order === 'largest' ? ('expense' as const) : undefined)
			};
			const read = await rangeOf(reader, period);
			// What of each transaction falls in the filter: one part of a split purchase, not all of it.
			const kept = keep(read, filter);
			const parts = new Map<string, { cents: number; categories: Set<string> }>();
			for (const each of countedInIncomeAndExpense(kept)) {
				const known = parts.get(each.transactionId) ?? { cents: 0, categories: new Set() };
				known.cents += Math.abs(each.amountCents);
				parts.set(each.transactionId, {
					...known,
					categories: known.categories.add(shownCategory(reader, each.category))
				});
			}
			const least = Math.round((asked.min_amount ?? 0) * 10 ** reader.base.exponent);
			const rows = read.transactions
				.flatMap((each) => {
					const part = parts.get(each.id);
					if (!part || part.cents < least) return [];
					return [{ each, own: part.cents, categories: [...part.categories] }];
				})
				.sort((a, b) =>
					asked.order === 'largest'
						? b.own - a.own
						: a.each.date < b.each.date
							? 1
							: a.each.date > b.each.date
								? -1
								: 0
				);
			return {
				href: listed(reader, period, filter),
				data: {
					...dayRange(period),
					...(asked.min_amount !== undefined && { from_amount: amount(least, reader.base) }),
					found: rows.length,
					...(rows.length > ROWS && { shown: ROWS }),
					total: filter.kind
						? amount(
								rows.reduce((total, { own }) => total + own, 0),
								reader.base
							)
						: undefined,
					transactions: rows.slice(0, ROWS).map(({ each, own, categories }) => ({
						date: each.date,
						label: outside(each.label),
						kind: getTransactionKind(each),
						amount: amount(own, reader.base),
						...(categories.length === 1
							? { category: named(categories[0]) }
							: { split_between: categories.map((name) => named(name)) })
					})),
					transfers_left_out: transfersIn(kept),
					not_counted: notCounted(read.coverage)
				}
			};
		}
	}),

	get_budgets: tool({
		description:
			'The budgets of this month: the limit, what is spent and what is left. With a category: its budget alone.',
		arguments: z.strictObject({ category: category.describe('Left out: every budget.') }),
		async run(asked, reader) {
			const { month, currency, budgets, otherBudgets, coverage } = await readBudgetMonth(
				reader.userId
			);
			const only = storedCategory(reader, asked.category);
			const key = only && normalizeForMatch(only);
			const wanted = key
				? budgets.filter(({ categoryName }) => normalizeForMatch(categoryName) === key)
				: // What does not fit in the list is what needs the least attention.
					budgets.length > CARD_LIST
					? byUrgency(budgets)
					: budgets;
			const period = periodIn(reader, month);
			return {
				href: only ? listed(reader, period, { category: only, kind: 'expense' }) : '/budgets',
				chart:
					only && wanted.length > 0
						? largestOf(reader, await rangeOf(reader, period), only)
						: undefined,
				data: {
					month,
					...(only && { category: named(shownCategory(reader, only)) }),
					...(only && wanted.length === 0
						? {
								no_budget: otherBudgets.some(
									({ categoryName }) => normalizeForMatch(categoryName) === key
								)
									? 'its budget is in another currency'
									: 'no budget is set for this category'
							}
						: {
								budgets: wanted.slice(0, CARD_LIST).map((budget) => ({
									category: linkedCategory(reader, period, {
										category: budget.categoryName,
										kind: 'expense'
									}),
									limit: amount(budget.availableCents, currency),
									spent: amount(budget.spentCents, currency),
									[budget.spentCents > budget.availableCents ? 'over_budget_by' : 'left']: amount(
										Math.abs(budget.availableCents - budget.spentCents),
										currency
									)
								}))
							}),
					...(wanted.length > CARD_LIST && { budgets_in_all: wanted.length }),
					...(!only &&
						otherBudgets.length > 0 && { budgets_in_another_currency: otherBudgets.length }),
					not_counted: notCounted(coverage)
				}
			};
		}
	}),

	get_recurring_payments: tool({
		description:
			"Bills, subscriptions and income that come back: the amount, how often, the date this month, and whether this month's is paid.",
		arguments: NOTHING,
		async run(_, reader) {
			const { bills, coverage } = await readBillsMonth(reader.userId, getCurrentBillsMonth());
			return {
				href: '/upcoming-bills',
				data: {
					month: bills.month,
					still_to_pay: amount(bills.remainingExpenseCents, reader.base),
					still_to_receive: amount(bills.expectedIncomeCents, reader.base),
					...Object.fromEntries(
						BILL_LISTS.map(([name, most, holds]) => [
							name,
							bills.rows
								.filter(holds)
								.slice(0, most)
								.map((row) => ({
									name: outside(row.label, paidBefore(row)),
									asked_about: mentions(reader, row.label),
									kind: row.direction,
									...(row.category && { category: named(shownCategory(reader, row.category)) }),
									amount: amount(Math.abs(row.amountCents), reader.base),
									every: row.cadence,
									// Named for what it is: the model called the day of a paid bill its next one.
									[row.status === 'settled' ? 'paid_or_received_on' : 'date']: row.dateIso,
									...(row.status === 'overdue' && { late: true })
								}))
						])
					),
					...(bills.rows.length > ROWS && { payments_in_all: bills.rows.length }),
					not_counted: notCounted(coverage)
				}
			};
		}
	}),

	get_forecast: tool({
		description:
			'The balance expected for the next 90 days: today, at the end of each month, and its lowest point.',
		arguments: NOTHING,
		async run(_, reader) {
			const { forecast, coverage } = await readForecastWithCoverage(
				reader.userId,
				reader.base,
				DEFAULT_FORECAST_DAYS
			);
			const href = '/reports?view=forecast';
			// Without a checking balance the curve starts at zero: a movement, and no balance at all.
			if (!forecast.hasBalanceAnchor) {
				return { href, data: { no_balance: 'no checking account balance is recorded' } };
			}
			const days = forecast.ledger.days.slice(forecast.ledger.todayIndex);
			const point = ({ date, balanceCents }: { date: string; balanceCents: number }) => ({
				date,
				balance: amount(balanceCents, reader.base)
			});
			const lowest = days.reduce((low, day) => (day.balanceCents < low.balanceCents ? day : low));
			const below = days.find(({ balanceCents }) => balanceCents < 0);
			return {
				href,
				chart: {
					kind: 'balance',
					// Labels as Reports shows them.
					days: toDisplayCashFlowForecast(forecast)
						.days.slice(forecast.ledger.todayIndex)
						.map((day) => ({
							...point(day),
							...(day.events.length > 0 && {
								planned: day.events.map(({ label, amountCents }) => ({
									label: outside(label),
									kind: amountCents < 0 ? ('expense' as const) : ('income' as const),
									amount: amount(Math.abs(amountCents), reader.base)
								}))
							})
						}))
				},
				data: {
					days: DEFAULT_FORECAST_DAYS,
					until: days[days.length - 1].date,
					today: point(days[0]),
					lowest: point(lowest),
					...(below ? { first_day_below_zero: below.date } : { goes_below_zero: false }),
					end_of_months: days
						.filter(({ date }, index) => days[index + 1]?.date.slice(0, 7) !== date.slice(0, 7))
						.map(point),
					not_counted: notCounted(coverage)
				}
			};
		}
	}),

	get_net_worth: tool({
		description:
			'What is owned and owed now, with the balance of each account, savings and loans included. With a period: how the total changed over it.',
		arguments: z.strictObject({ period: periodOf('Left out: now.').optional() }),
		async run(asked, reader) {
			if (asked.period !== undefined) {
				const period = periodIn(reader, asked.period);
				const { points, missed } = await readNetWorthSeries(reader.userId, reader.now);
				const lastBy = (day: string, before = false) =>
					points.findLast(({ capturedAt }) => {
						const at = capturedAt.slice(0, 10);
						return before ? at < day : at <= day;
					});
				// What it was before the period began, else the first balance recorded in it.
				const end = lastBy(period.to);
				const start =
					lastBy(period.from, true) ??
					points.find(({ capturedAt }) => capturedAt.slice(0, 10) >= period.from);
				const known = start && end && start.capturedAt <= end.capturedAt;
				return {
					href: '/net-worth',
					chart: known ? worthByMonth(reader, period, points, start, end) : undefined,
					data: {
						...dayRange(period),
						...(known
							? {
									start: {
										date: start.capturedAt.slice(0, 10),
										total: amount(start.totalCents, reader.base)
									},
									end: {
										date: end.capturedAt.slice(0, 10),
										total: amount(end.totalCents, reader.base)
									},
									...moved(end.totalCents, start.totalCents, reader.base)
								}
							: { no_balance: 'no balance is recorded for this period' }),
						accounts_not_counted: missed.size || undefined
					}
				};
			}
			const accounts = await readNetWorthAccounts(reader.userId, reader.now);
			const inBase = await convertBalances(reader.userId, accounts, reader.base, reader.now);
			return {
				href: '/net-worth',
				data: {
					total: amount(computeNetWorthTotal(inBase.rows, reader.base), reader.base),
					accounts: accounts.slice(0, CARD_LIST).map((account) => ({
						name: outside(account.name),
						asked_about: mentions(reader, account.name),
						type: account.type === 'debt' ? 'loan or debt' : account.type,
						[account.type === 'debt' ? 'owed' : 'balance']: amount(account.balanceCents, account)
					})),
					...(accounts.length > CARD_LIST && { accounts_in_all: accounts.length }),
					not_counted: notCounted(inBase.coverage)
				}
			};
		}
	}),

	get_goals: tool({
		description:
			'The savings goals: the target, what is saved, the date and whether it is on track.',
		arguments: NOTHING,
		async run(_, reader) {
			// `viewSavingsGoals` and not `readSavingsGoals`, which also stores what it worked out.
			const all = (await viewSavingsGoals(reader.userId)).map(({ record }) => record);
			// The one asked about, then the late ones, before what does not fit in the list.
			const first = ({ name, status }: (typeof all)[number]) =>
				(mentionsGoal(reader, name) ? 2 : 0) + (status === 'behind' ? 1 : 0);
			const goals = all.length > CARD_LIST ? all.toSorted((a, b) => first(b) - first(a)) : all;
			return {
				href: '/net-worth',
				data: {
					goals: goals.slice(0, CARD_LIST).map((goal) => {
						const due = goal.targetDate?.slice(0, 10);
						const pace = computeSuggestedMonthlyPaceCents(
							goal.targetAmountCents,
							goal.currentAmountCents,
							due ? new Date(`${due}T00:00:00.000Z`) : null,
							reader.now
						);
						return {
							goal: named(goal.name),
							asked_about: mentionsGoal(reader, goal.name),
							target: amount(goal.targetAmountCents, goal),
							saved: amount(goal.currentAmountCents, goal),
							still_to_save: amount(
								Math.max(0, goal.targetAmountCents - goal.currentAmountCents),
								goal
							),
							progress: { percent: goal.progressPercent },
							status: goal.status === 'behind' ? 'behind schedule' : goal.status,
							...(due && { due }),
							...(pace && { needed_each_month: amount(Math.round(pace), goal) })
						};
					}),
					...(goals.length > CARD_LIST && { goals_in_all: goals.length })
				}
			};
		}
	})
} satisfies Record<string, Tool<z.ZodType>>;

export type ToolName = keyof typeof TOOLS;
export const isToolName = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

/** Arguments as the transport lets them through: `runTool` is what decides, so that a slip goes back
 *  to the model instead of throwing the whole answer away. */
const ANYTHING = z.record(z.string(), z.unknown());

/** The tools as the model is shown them, with this member's categories to choose from. */
export function toolsFor(reader: Reader): ModelTool[] {
	const choices = categoryChoices(reader);
	return Object.entries(TOOLS).map(([name, { description, arguments: schema }]) => {
		const { $schema: _, ...parameters } = z.toJSONSchema(schema, { io: 'input' }) as {
			$schema?: string;
			properties?: Record<string, Record<string, unknown>>;
		};
		if (parameters.properties?.category && choices.length > 0) {
			const { maxLength: __, ...property } = parameters.properties.category;
			parameters.properties.category = { ...property, enum: choices };
		}
		return { name, description, parameters, schema: ANYTHING };
	});
}

/** Runs one tool on `reader`'s data. What the model got wrong comes back as an error to read. */
export async function runTool(
	name: ToolName,
	given: unknown,
	reader: Reader
): Promise<ToolAnswer & { arguments?: Record<string, unknown> }> {
	const { arguments: schema, run } = TOOLS[name] as Tool<z.ZodType<Record<string, unknown>>>;
	const asked = refusingParse(schema, given);
	if (!asked.success) {
		// The paths and codes of our own schema, never the value: it can hold what the member typed.
		const wrong = (asked.error?.issues ?? []).map(({ path, code }) => path.join('.') || code);
		return { error: `arguments not accepted: ${[...new Set(wrong)].slice(0, 5).join(', ')}` };
	}
	try {
		return { ...(await run(asked.data, reader)), arguments: asked.data };
	} catch (caught) {
		if (caught instanceof Refused) return { error: caught.message };
		throw caught;
	}
}

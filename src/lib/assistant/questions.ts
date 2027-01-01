import { normalizeForMatch } from '$lib/domain/normalize';
import * as m from '$lib/paraglide/messages';
import type { VisualKind } from './visual';

/** Written here and never by the model: an answer cannot put words in the member's mouth. */
const QUESTIONS = {
	budgets: m.assistant_q_budgets,
	forecast: m.assistant_q_forecast,
	subs: m.assistant_q_subs,
	split: m.assistant_q_split,
	compare: m.assistant_q_compare,
	months: m.assistant_q_months,
	list: m.assistant_q_list,
	bills: m.assistant_q_bills,
	cash: m.assistant_q_cash,
	networth: m.assistant_q_networth,
	goal: m.assistant_q_goal
};
type Key = keyof typeof QUESTIONS;

const NEXT: Record<VisualKind, readonly Key[]> = {
	figure: ['split', 'compare', 'months'],
	split: ['compare', 'list', 'budgets'],
	months: ['budgets', 'split', 'list'],
	cash: ['goal', 'split', 'forecast'],
	compare: ['split', 'months', 'list'],
	list: ['split', 'bills', 'compare'],
	budget: ['budgets', 'compare', 'forecast'],
	budgets: ['split', 'forecast', 'compare'],
	bills: ['subs', 'forecast', 'cash'],
	subs: ['bills', 'goal', 'budgets'],
	forecast: ['bills', 'cash', 'subs'],
	networth: ['goal', 'cash', 'split'],
	goal: ['cash', 'networth', 'subs'],
	none: ['split', 'forecast', 'bills']
};

export const starters = (): string[] =>
	(['budgets', 'forecast', 'subs'] as const).map((key) => QUESTIONS[key]());

/** Two to go on with, less those already asked. */
export function nextQuestions(after: VisualKind | undefined, asked: readonly string[]): string[] {
	return NEXT[after ?? 'none']
		.map((key) => QUESTIONS[key]())
		.filter((question) => !asked.includes(question))
		.slice(0, 2);
}

const ASKING =
	/^(pourquoi|combien|comment|quels?|quelles?|quand|ou part|est-ce|qu'est|how|why|what|which|when|where|did|do|does|is|are|will|can)\b|\?$/;
/** Typed in the search, yet worded as a question: the assistant goes before the list. */
export const looksLikeQuestion = (text: string) => ASKING.test(normalizeForMatch(text).trim());

import { userFacingErrorMessage } from '$lib/server/errors';
import { fail, isHttpError, redirect } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import type { StreamActionKind } from '$lib/domain/upcomingBills';
import { requireUser } from '$lib/server/auth';
import { parseMonth } from '$lib/server/budget/dashboard';
import {
	getCurrentBillsMonth,
	getOldestNavigableBillsMonth,
	readBillsMonth,
	recordStreamAction,
	undoStreamAction
} from '$lib/server/upcoming-bills/service';
import {
	createScheduledTransaction,
	deleteScheduledTransaction
} from '$lib/server/scheduled/service';
import { answerYearlyPayments, loadYearlyPayments } from '$lib/server/scheduled/yearly';
import type { Actions, PageServerLoad } from './$types';
import { monthPage } from './monthPage';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';

/**
 * Read-only month view plus the four row mutations.
 *
 * An explicit month goes through `parseMonth` rather than a local regex: it throws a 400 for a
 * malformed one, which is what keeps `formatMonthLabel` (a deliberate `RangeError` on a bad key)
 * from turning a hand-edited URL into a 500 in the component.
 *
 * Its DEFAULT is deliberately not used. `parseMonth(null)` returns `getCurrentMonth()`, which was
 * the server's LOCAL month while the service derives `isCurrentMonth`/`isFutureMonth` from a UTC
 * `todayIso` — so east of Greenwich, early on the 1st, the default load landed on a month the
 * service then called future. The route follows the service's own clock instead, and still does
 * now that `getCurrentMonth()` is UTC too: `getCurrentBillsMonth` is the value this page's badges
 * and navigation bounds are pinned against, so the default comes from there or from nowhere.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const monthParam = url.searchParams.get('month');
	const month = monthParam ? parseMonth(monthParam) : getCurrentBillsMonth();

	// Detection is pinned to the 12 months before today, so a month older than that window renders
	// nothing at all while `streamCount` stays non-zero — which puts the page on its "rien de prévu
	// ici, changez de mois" copy: false for a user who really did pay bills then, and the one remedy
	// that cannot work. The period navigator already refuses to walk there; this closes the typed and
	// bookmarked URL, which is the only other way in.
	//
	// A redirect, not a 400: the boundary slides forward every month, so a URL that was legal when it
	// was bookmarked falls out of range through no action of the user's. `parseMonth` above still
	// 400s a malformed month, which is never legal. And not a silent clamp, which would leave the URL
	// naming one period while the page shows another, on a page whose navigator contract is that the
	// URL names the period.
	//
	// Explicit param only: the default comes from `getCurrentBillsMonth()`, which reads the same UTC
	// clock the boundary is derived from, so it can never precede it.
	if (monthParam) {
		const oldestMonth = getOldestNavigableBillsMonth();
		if (month < oldestMonth) redirect(302, `/upcoming-bills?month=${oldestMonth}`);
	}

	const { bills, coverage } = await readBillsMonth(user.id, month);
	// `user.id` comes from the session, never from the query string.
	// Not about one month, so they are read for the month the page opens on.
	const yearly = bills.isCurrentMonth ? await loadYearlyPayments(user.id) : null;
	return { bills: monthPage(bills, url.searchParams), yearly, ...coverage };
};

/**
 * What a successful mutation hands back for the result banner. `month` is empty for the two kinds
 * whose copy does not name a period (`exclude`, `restore`); when it is set it is the `dueDate` the
 * service just validated, so the client can format it without re-testing the shape.
 */
interface BillActionResult {
	kind: StreamActionKind | 'restore' | 'unpaid';
	/** Feeds the banner's "Annuler"; null once a decision is taken back: nothing is left to undo. */
	actionId: string | null;
	month: string;
	/** The ANONYMIZED row label, echoed back from the form — never `actionPayload.label`. */
	label: string;
}

export const actions: Actions = {
	markPaid: async (event) => recordAction('paid', event),
	ignoreOccurrence: async (event) => recordAction('ignore', event),
	excludeStream: async (event) => recordAction('exclude', event),

	// #189: a recurring payment the member declares, and its removal.
	createSchedule: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		try {
			await createScheduledTransaction(user.id, {
				label: getFormValue(formData, 'label'),
				amount: getFormValue(formData, 'amount'),
				direction: getFormValue(formData, 'direction'),
				cadence: getFormValue(formData, 'cadence'),
				firstDate: getFormValue(formData, 'firstDate')
			});
		} catch (caught) {
			return fail(getErrorStatus(caught), { scheduleError: getErrorMessage(caught) });
		}
		logSensitiveCreate(user.id, 'create_scheduled_transaction');
		return { scheduleCreated: true };
	},

	deleteSchedule: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		try {
			await deleteScheduledTransaction(user.id, getFormValue(formData, 'scheduledId'));
		} catch (caught) {
			return fail(getErrorStatus(caught), { billError: getErrorMessage(caught) });
		}
		logSensitiveDelete(user.id, 'delete_scheduled_transaction');
		return { scheduleDeleted: true };
	},

	// #1807: the yearly payments found, kept or left out in one answer.
	answerYearly: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const texts = (key: string) =>
			formData.getAll(key).filter((value) => typeof value === 'string');
		let answer: Awaited<ReturnType<typeof answerYearlyPayments>>;
		try {
			answer = await answerYearlyPayments(user.id, {
				shown: texts('shown'),
				kept: texts('kept')
			});
		} catch (caught) {
			return fail(getErrorStatus(caught), { yearlyError: getErrorMessage(caught) });
		}
		if (answer.added > 0) logSensitiveCreate(user.id, 'create_scheduled_transaction');
		if (answer.refused > 0) logSensitiveCreate(user.id, BILL_OPERATION.exclude);
		return { yearlyAnswer: answer };
	},

	undoAction: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const actionId = getFormValue(formData, 'actionId');

		let undone: StreamActionKind;
		try {
			// Ownership lives in the service: it deletes by (id, userId) and 404s on a zero count, so a
			// forged id belonging to another account is indistinguishable from one that never existed.
			undone = await undoStreamAction(user.id, actionId);
		} catch (caught) {
			return fail(getErrorStatus(caught), { billError: getErrorMessage(caught) });
		}
		logSensitiveDelete(user.id, 'undo_bill_action');

		const result: BillActionResult = {
			kind: undone === 'paid' ? 'unpaid' : 'restore',
			actionId: null,
			month: '',
			label: ''
		};
		return { billAction: result };
	}
};

type ActionEvent = Parameters<NonNullable<Actions['markPaid']>>[0];

/** What each decision is called in the log (#1087); `undo_bill_action` deletes the record. */
const BILL_OPERATION = {
	paid: 'mark_bill_paid',
	ignore: 'ignore_bill_occurrence',
	exclude: 'exclude_bill_stream'
} as const satisfies Record<StreamActionKind, string>;

async function recordAction(kind: StreamActionKind, { locals, request }: ActionEvent) {
	const user = requireUser(locals.user);
	const formData = await request.formData();

	// Parsed here rather than in the service because a hand-edited (or truncated) hidden field would
	// otherwise throw a SyntaxError out of `JSON.parse` and surface as a 500. The service still
	// re-checks the element type, the count, the length and — the part that matters — the ownership
	// of every id against `user.id`.
	const anchorTransactionIds = parseAnchorIds(getFormValue(formData, 'anchorTransactionIds'));
	if (!anchorTransactionIds) {
		return fail(400, { billError: m.upcoming_bills_error_invalid_stream() });
	}

	// An exclude targets the whole stream and the service refuses one carrying a due date, so the
	// field is simply absent from that form; '' becomes null here rather than reaching it as ''.
	const dueDate = getFormValue(formData, 'dueDate').trim();

	try {
		// Object literal on purpose: `normalizedLabel` is NOT part of `RecordStreamActionInput` — the
		// service derives it from the label it stores — and only a direct literal gets TypeScript's
		// excess-property check, which is what makes forwarding it a compile error rather than a
		// silently ignored field.
		const { actionId } = await recordStreamAction(user.id, {
			kind,
			direction: getFormValue(formData, 'direction'),
			label: getFormValue(formData, 'label'),
			dueDate: dueDate || null,
			anchorTransactionIds,
			cadence: getFormValue(formData, 'cadence')
		});
		logSensitiveCreate(user.id, BILL_OPERATION[kind]);

		const result: BillActionResult = {
			kind,
			actionId,
			// Reached only after `recordStreamAction` accepted it, so it is a real ISO date and its
			// first seven characters are a month key `formatMonthLabel` can take.
			month: dueDate ? dueDate.slice(0, 7) : '',
			label: getFormValue(formData, 'displayLabel')
		};
		return { billAction: result };
	} catch (caught) {
		return fail(getErrorStatus(caught), { billError: getErrorMessage(caught) });
	}
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

/** `null` for anything that is not a JSON array of strings — the caller turns that into a 400. */
function parseAnchorIds(raw: string): string[] | null {
	if (!raw.trim()) return null;

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}

	if (!Array.isArray(parsed)) return null;
	if (!parsed.every((id) => typeof id === 'string')) return null;
	return parsed;
}

/**
 * Only an `error()` thrown by the service carries a message meant for a user; anything else (a
 * Prisma failure, say) is reported through a generic key rather than by echoing `caught.message`,
 * which can hold connection or query detail.
 */
function getErrorMessage(caught: unknown): string {
	// This one was already correct, written independently and never leaking. It moves to the shared
	// helper anyway: four copies that agree are four copies free to drift, and this is the copy that
	// proves the rule was known.
	return userFacingErrorMessage(caught, m.upcoming_bills_error_invalid_action());
}

function getErrorStatus(caught: unknown): number {
	return isHttpError(caught) ? caught.status : 400;
}

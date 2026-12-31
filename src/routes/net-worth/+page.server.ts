import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { isSavingsGoalLinkableAccountType } from '$lib/domain/savingsGoal';
import { money, toInputValue } from '$lib/domain/money';
import { getLocale } from '$lib/paraglide/runtime';
import {
	createNetWorthAccount,
	deleteNetWorthAccount,
	getManualAccountNetWorthLink,
	readNetWorthAccounts,
	readNetWorthSeries,
	setManualAccountNetWorthLink
} from '$lib/server/net-worth/service';
import {
	getErrorMessage,
	getErrorStatus,
	getFormValue,
	repaymentEntryOf,
	shouldConnectToTransactions,
	updateAccountAction
} from '$lib/server/net-worth/accountForm';
import { detectLoanPayment } from '$lib/server/net-worth/detectLoan';
import {
	createSavingsGoal,
	deleteSavingsGoal,
	dismissReachedBanner,
	readSavingsGoalHistory,
	readSavingsGoals,
	updateSavingsGoal
} from '$lib/server/savings-goals/service';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { convertBalances, mergeCoverage } from '$lib/server/money/conversion';
import { leftOutOf, NOTHING_LEFT_OUT } from '$lib/domain/leftOut';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	// One clock for both figures of the card: a payment due today counts in each or in neither.
	const now = new Date();
	const [accounts, series, manualAccountNetWorthAccountId, savingsGoals, currency] =
		await Promise.all([
			readNetWorthAccounts(user.id, now),
			readNetWorthSeries(user.id, now),
			getManualAccountNetWorthLink(user.id),
			readSavingsGoals(user.id),
			totalsCurrency(user.id)
		]);

	// #1453: the totals add every account in the base, converted at today's rate; the list below
	// keeps each in its own currency. An account with no rate is left out and counted.
	const inBase = await convertBalances(user.id, accounts, currency, now);
	// #1470: the open accounts the headline left out, so the curve's gaps do not count them twice.
	const headlineLeftOut = new Set(accounts.map((account) => account.id));
	for (const account of inBase.rows) headlineLeftOut.delete(account.id);

	const savingsGoalsWithHistory = await Promise.all(
		savingsGoals.map(async (goal) => ({
			...goal,
			// linkStale still means the goal HAD a link (just now stale/removed): the
			// NetWorthSnapshot history for that account is preserved regardless (same
			// principle as NetWorthAccount's own soft-delete keeping its snapshots alive on
			// the timeline), so it must not disappear from the detail view.
			history:
				goal.linkedAccount || goal.linkStale ? await readSavingsGoalHistory(user.id, goal.id) : []
		}))
	);

	const followed = accounts.flatMap(({ debt }) => (debt?.terms ? [debt.terms.paymentCents] : []));
	return {
		today: now.toISOString().slice(0, 10),
		// Not awaited: it reads a year of transactions, for one hint in a form.
		detectedLoan: detectLoanPayment(user.id, new Set(followed)),
		accounts: accounts.map((account) => ({
			...account,
			balanceEuros: formatBalanceInput(account)
		})),
		series: series.points,
		// #313: the page's totals add accounts in this currency only (the domain functions take it
		// as a required argument), so they read `totalsAccounts`, every account in the base.
		totalsCurrency: currency,
		totalsAccounts: inBase.rows,
		// #1470: and the accounts the curve left out of a step (closed, or no rate on a past day).
		...mergeCoverage(inBase.coverage, {
			converted: NOTHING_LEFT_OUT,
			leftOut: leftOutOf(
				[...series.missed]
					.filter(([id]) => !headlineLeftOut.has(id))
					.map(([, currency]) => currency)
			)
		}),
		manualAccountNetWorthAccountId,
		savingsGoals: savingsGoalsWithHistory,
		// Excludes 'debt' even though isLinkableNetWorthAccountType() allows it for the (unrelated)
		// Account-linking toggle above — see isSavingsGoalLinkableAccountType()'s doc comment. The
		// user must never be offered an account in this Combobox that the server would reject.
		// #1451: with their pair; each goal form keeps those in its goal's pair, since the server
		// refuses a link across pairs and a goal kept in an old base is edited in it.
		linkableAccounts: accounts.filter((account) => isSavingsGoalLinkableAccountType(account.type))
	};
};

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const type = getFormValue(formData, 'type');
		const connectToTransactions = shouldConnectToTransactions(formData, type);

		try {
			const created = await createNetWorthAccount(user.id, {
				name: getFormValue(formData, 'name'),
				type,
				balance: getFormValue(formData, 'balance'),
				asOfDate: getFormValue(formData, 'asOfDate') || undefined,
				// #1451: checked against the ISO 4217 table by the service; absent means the base.
				currency: getFormValue(formData, 'currency') || undefined,
				...repaymentEntryOf(formData)
			});
			// Before the link, which can fail with the account already stored.
			logSensitiveCreate(user.id, 'create_net_worth_account');
			if (connectToTransactions) {
				await setManualAccountNetWorthLink(user.id, created.id);
			}
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}

		return { success: m.net_worth_success_created() };
	},
	update: updateAccountAction,
	delete: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await deleteNetWorthAccount(user.id, getFormValue(formData, 'id'));
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}
		logSensitiveDelete(user.id, 'delete_net_worth_account');

		return { success: m.net_worth_success_deleted() };
	},
	createSavingsGoal: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await createSavingsGoal(user.id, {
				name: getFormValue(formData, 'name'),
				targetAmount: getFormValue(formData, 'targetAmount'),
				trackingMode: getFormValue(formData, 'trackingMode'),
				netWorthAccountId: getFormValue(formData, 'netWorthAccountId') || undefined,
				currentAmount: getFormValue(formData, 'currentAmount') || undefined,
				targetDate: getFormValue(formData, 'targetDate') || undefined
			});
			logSensitiveCreate(user.id, 'create_savings_goal');
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}

		return { success: m.savings_goal_success_created() };
	},
	updateSavingsGoal: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await updateSavingsGoal(user.id, getFormValue(formData, 'id'), {
				name: getFormValue(formData, 'name'),
				targetAmount: getFormValue(formData, 'targetAmount'),
				trackingMode: getFormValue(formData, 'trackingMode'),
				netWorthAccountId: getFormValue(formData, 'netWorthAccountId') || undefined,
				currentAmount: getFormValue(formData, 'currentAmount') || undefined,
				targetDate: getFormValue(formData, 'targetDate') || undefined
			});
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}

		return { success: m.savings_goal_success_updated() };
	},
	deleteSavingsGoal: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await deleteSavingsGoal(user.id, getFormValue(formData, 'id'));
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}
		logSensitiveDelete(user.id, 'delete_savings_goal');

		return { success: m.savings_goal_success_deleted() };
	},
	dismissSavingsGoalReachedBanner: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await dismissReachedBanner(user.id, formData.getAll('id').map(String));
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}

		return { success: true };
	}
};

/**
 * The account's own denomination, not the application default.
 *
 * The one-line change the design note promised: `money(balanceCents)` used to take the default
 * currency and the default exponent, so a non-euro account rendered with euro decimals. It now
 * reads the row, which is what storing the pair was for. `toInputValue` takes its fraction digits
 * from the EXPONENT rather than from locale data, deliberately, so an account stored at exponent 2
 * shows two decimals even for a code CLDR renders with none. See docs/audits/
 * 2026-08-21-stored-forms-design.md, Part B, for the fifteen codes where the two disagree.
 */
function formatBalanceInput(account: {
	balanceCents: number;
	currency: string;
	exponent: number;
}): string {
	return toInputValue(money(account.balanceCents, account.currency, account.exponent), getLocale());
}

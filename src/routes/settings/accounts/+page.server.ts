import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { hasGenericAccount, statementAccountsPage } from '$lib/server/accounts/list';
import {
	AccountWriteError,
	archiveStatementAccount,
	linkNetWorthAccount,
	MAX_ACCOUNT_NAME_LENGTH,
	renameStatementAccount,
	type AccountWriteRefusal
} from '$lib/server/accounts/service';
import { requireUser } from '$lib/server/auth';
import { askedOf } from '$lib/server/database/longList';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { readLinkableNetWorthAccounts } from '$lib/server/net-worth/service';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const [{ rows, paging }, invitation, linkableNetWorthAccounts] = await Promise.all([
		statementAccountsPage(user.id, askedOf(url)),
		hasGenericAccount(user.id),
		readLinkableNetWorthAccounts(user.id)
	]);
	return {
		accounts: rows,
		paging,
		invitation,
		linkableNetWorthAccounts,
		nameMaxLength: MAX_ACCOUNT_NAME_LENGTH
	};
};

export const actions: Actions = {
	/**
	 * The three account writes, each reading exactly the fields its form shows.
	 *
	 * MASS ASSIGNMENT IS THE CATEGORY AND A ONE-FIELD FORM IS WHERE NOBODY LOOKS FOR IT. Each action
	 * reads named keys off the submission and hands them to a service whose signature accepts
	 * nothing else, so `source`, `discriminant`, `netWorthAccountId` and `archivedAt` posted beside
	 * a rename have nowhere to arrive. That is an allow list expressed as three signatures rather
	 * than as a filter somebody has to keep complete.
	 *
	 * Every refusal is a 400 with a sentence, never a 5xx: `accountRefusal` maps the six reasons the
	 * service can produce, and anything else rethrows to the generic handler rather than being
	 * rendered as a guess.
	 */
	renameAccount: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) {
			// The answer `accountRefusal('not-found')` gives, so the same line (L4a design rule 3).
			logReferenceRefused(user.id, 'account');
			return fail(400, { accountsError: m.accounts_error_not_found(), field: null });
		}

		try {
			await renameStatementAccount({
				userId: user.id,
				accountId: id,
				name: getFormValue(formData, 'newName')
			});
		} catch (caught) {
			return accountRefusal(caught);
		}
		return { accountsSuccess: m.accounts_success_renamed() };
	},

	archiveAccount: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) {
			// The answer `accountRefusal('not-found')` gives, so the same line (L4a design rule 3).
			logReferenceRefused(user.id, 'account');
			return fail(400, { accountsError: m.accounts_error_not_found(), field: null });
		}

		// Positive: only the literal 'false' reactivates. An absent field archives, which is the
		// direction a hand-crafted request must not be able to obtain by omission — same reading
		// `does NOT consent to the delete when the answer is absent` makes for the import consent.
		const archived = getFormValue(formData, 'archived') !== 'false';
		try {
			await archiveStatementAccount({ userId: user.id, accountId: id, archived });
		} catch (caught) {
			return accountRefusal(caught);
		}
		return {
			accountsSuccess: archived ? m.accounts_success_archived() : m.accounts_success_unarchived()
		};
	},

	linkAccountNetWorth: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) {
			// The answer `accountRefusal('not-found')` gives, so the same line (L4a design rule 3).
			logReferenceRefused(user.id, 'account');
			return fail(400, { accountsError: m.accounts_error_not_found(), field: null });
		}

		// An empty selection means « aucun » and clears the link. Normalised to null HERE so the
		// service never has to decide what an empty string means about an object reference.
		const target = normalizeId(getFormValue(formData, 'netWorthAccountId'));
		try {
			await linkNetWorthAccount({
				userId: user.id,
				accountId: id,
				netWorthAccountId: target || null
			});
		} catch (caught) {
			return accountRefusal(caught);
		}
		return { accountsSuccess: m.accounts_success_linked() };
	}
};

/**
 * One sentence per refusal an account write can produce, and a rethrow for anything else.
 *
 * Exhaustive over `AccountWriteRefusal` on purpose: a `switch` the compiler checks is what stops a
 * seventh reason being added to the service and silently rendering somebody else's sentence. That
 * is the defect the create endpoint's catch-all `return` had, found while widening this union.
 *
 * Nothing here is a 5xx. The last audit drove 49 actions through two hostile passes with zero, and
 * a refusal a user can read is the whole difference between a rule and a crash.
 */
function accountRefusal(caught: unknown) {
	if (!(caught instanceof AccountWriteError)) throw caught;
	return fail(400, {
		accountsError: accountRefusalSentence(caught.reason),
		field: refusedField(caught.reason)
	});
}

function accountRefusalSentence(reason: AccountWriteRefusal): string {
	switch (reason) {
		case 'name-required':
			return m.accounts_error_name_required();
		case 'name-taken':
			return m.accounts_error_name_taken();
		case 'name-too-long':
			return m.accounts_error_name_too_long({ max: MAX_ACCOUNT_NAME_LENGTH });
		case 'net-worth-not-found':
			return m.accounts_error_net_worth_not_found();
		// #501, and it borrows the net worth catalogue's sentence rather than adding a twin to this
		// one, the same way `discriminant-taken` below borrows the import sheet's. D4 is ONE rule and
		// /imports/bank-connections already refuses in these words: a second string saying the same
		// thing is a second thing to keep true. The switch stays exhaustive on purpose, so a refusal
		// added to `AccountWriteRefusal` is a compile error here until a sentence exists for it
		// rather than a wrong sentence chosen by a default branch.
		case 'net-worth-already-synced':
			return m.net_worth_error_already_synced();
		case 'net-worth-holds-positions':
			return m.positions_error_link();
		case 'not-found':
			return m.accounts_error_not_found();
		// A fragment collision is unreachable from these three forms: none of them carries a
		// discriminant and no service they call sets one. Named rather than folded into a default,
		// so adding a form that DOES would be a compile error here rather than a wrong sentence.
		case 'discriminant-taken':
			return m.import_account_create_error_fragment_taken();
	}
}

/** The field of the dialog to go back to, or none when typing again changes nothing. */
function refusedField(reason: AccountWriteRefusal): string | null {
	if (reason.startsWith('name-')) return 'newName';
	return reason.startsWith('net-worth-') ? 'netWorthAccountId' : null;
}

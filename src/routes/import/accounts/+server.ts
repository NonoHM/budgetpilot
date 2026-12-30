import { json } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { isImportRateLimited, recordImportAttempt } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { logSensitiveCreate } from '$lib/server/logging/data';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { importFileMaxBytes, exceedsCsvProductLimit } from '$lib/server/import/resourceBounds';
import {
	AccountWriteError,
	MAX_ACCOUNT_NAME_LENGTH,
	createStatementAccount,
	type AccountCreateRefusal,
	type AccountWriteRefusal
} from '$lib/server/accounts/service';
import { findDiscriminantColumn } from '$lib/server/import/discriminant';
import { firstDataRowIndex } from '$lib/server/import/utils/csv';
import { accountDenominationFor } from '$lib/server/import/currencyDeclaration';
import { isSupportedImportFile, readImportFile } from '$lib/server/import/file';
import type { RequestHandler } from './$types';

/**
 * « Créer et sélectionner », the one write the create sheet performs.
 *
 * ## Why an endpoint rather than a form action
 *
 * Not a preference. `/import/columns/+page.server.ts` exports a `default` action, and SvelteKit
 * refuses a route that carries both a default and a named action, so there is no second action to
 * add on the screen the sheet belongs to. Posting to another route's action would put account
 * creation behind a page that does not exist yet (Task 9's), which is drafting rather than
 * building.
 *
 * It costs nothing here that a form action would have given: the designation flow is already
 * JavaScript-only by construction, because the FILE lives in memory and a full-page POST would lose
 * it. That is the same reason the import itself is posted with `fetch` and
 * `x-sveltekit-action` rather than by submitting the form.
 *
 * ## The file is re-posted, and that is what makes the fragment trustworthy
 *
 * `Account.discriminant` is the value rank 1 later treats as CERTAIN: it is what lets the
 * application say « this statement belongs to that account » without asking. A fragment read out of
 * the REQUEST would be a claim, and rank 1 would be certain about a claim. So the server re-reads
 * the bytes and runs its own `findDiscriminantColumn` over them, which is the doctrine
 * `/import/columns` states for every value it accepts: the client's indices are the only input that
 * survives, and everything else is recomputed.
 *
 * The file is OPTIONAL rather than required. Without it the account is created with no fragment,
 * which is exactly the account a file carrying no identifier column would have produced. Nothing is
 * gained by omitting it: a null is not shared, so the « two accounts may not hold one fragment »
 * invariant is untouched, and the create stays reusable by a caller that has no file at all.
 *
 * ## The closed allow list is the four lines that read the body
 *
 * `name`, `csvFile`, `currency` and `hasHeaderRow`. Nothing else is read, so `source`, `discriminant`,
 * `netWorthAccountId`, `archivedAt` and `institution` cannot be set whatever the request carries.
 * Validating positively rather than stripping a deny list is the difference between a rule about
 * this endpoint and a claim about every field the schema will ever have.
 *
 * ## `currency` is the one value posted rather than recomputed, and why that is safe (#741)
 *
 * `/import`'s currency refusal hands the page the currency the file declared, and its « Nouveau
 * compte » posts it back so the account is created in it. It is not re-read from the file here,
 * because which currency a file declares depends on the columns it is read through (a remembered
 * mapping on `/import`, the user's designation on `/import/columns`), and this door has neither.
 * So it is a claim, resolved through `accountDenominationFor`, the closed allow list: absent means
 * the application default, as before; anything off the list is refused and nothing is written.
 * What keeps money in the right currency is not this line: every import compares the file's own
 * declaration with its destination on the server (`declaredCurrencyRefusal`), so an account created
 * in a currency the file did not declare is refused at the next import, like any other wrong choice.
 */
export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	const user = requireUser(locals.user);

	// This door reads an uploaded file too, so it carries the same limiter as the other two.
	const importIp = resolveClientAddress({ getClientAddress, request });
	const trip = await isImportRateLimited(user.id, importIp);
	if (trip) {
		logWorkRateLimited('IMPORT', trip, user.id);
		return json({ error: m.import_error_too_many_attempts() }, { status: 429 });
	}
	await recordImportAttempt(user.id, importIp);

	let formData: FormData;
	try {
		formData = await request.formData();
	} catch {
		// `formData()` REJECTS on a body it cannot parse, and an unhandled rejection in an endpoint
		// is a 500 with a stack trace in the log. The refusal is generic on purpose: the caught value
		// is never rendered and never interpolated, so nothing internal can travel out through it.
		// ASVS 5.0 V16.5.1.
		return json({ error: m.import_account_create_error_generic() }, { status: 400 });
	}

	const posted = formData.get('name');
	const name = typeof posted === 'string' ? posted : '';

	// Absent is the designation screen's request, which names no currency: the member's own (#1738). Present, in
	// any shape, it must be on the allow list or nothing is created (a file or an empty string is not
	// a currency). Refused with the generic sentence and no `field`, because the name is not what is
	// wrong and the page, not the user, posted this value.
	const postedCurrency = formData.get('currency');
	const denomination =
		postedCurrency === null
			? await totalsCurrency(user.id)
			: typeof postedCurrency === 'string'
				? accountDenominationFor(postedCurrency)
				: null;
	if (denomination === null) {
		return json({ error: m.import_account_create_error_generic() }, { status: 400 });
	}

	// The member's answer about line 1 (#1211), validated positively: absent is a header row, as every
	// file was before; `true` and `false` are read; anything else is refused like a bad currency. It
	// only chooses which lines of the member's own file count as evidence, never an object.
	const postedHeader = formData.get('hasHeaderRow');
	if (postedHeader !== null && postedHeader !== 'true' && postedHeader !== 'false') {
		return json({ error: m.import_account_create_error_generic() }, { status: 400 });
	}
	const discriminant = await fragmentFromFile(formData.get('csvFile'), postedHeader !== 'false');

	try {
		const account = await createStatementAccount({
			userId: user.id,
			name,
			discriminant,
			denomination
		});
		logSensitiveCreate(user.id, 'create_statement_account');
		return json({
			account: {
				id: account.id,
				name: account.name,
				discriminant: account.discriminant,
				// Zero by construction rather than by a second query. An account that has just been
				// created has no transactions, and reading the count back would let the option show a
				// figure whose only possible value is the one written here.
				transactionCount: 0,
				// Read back from the row the create wrote, so the new option says its currency like every
				// other one in the panel (#600, second contradiction pass F3).
				currency: account.currency
			}
		});
	} catch (caught) {
		if (caught instanceof AccountWriteError && isCreateRefusal(caught.reason)) {
			// `field: 'name'` because ALL FOUR refusals this can return are about the name and are
			// fixable by editing it. The client renders a fixable refusal under the input, with
			// `aria-invalid` and the focus back in the field; a failure the user cannot fix is a
			// banner. Saying which is the server's to say: it is the side that knows what refused.
			return json({ error: refusalSentence(caught.reason), field: 'name' }, { status: 400 });
		}
		throw caught;
	}
};

/**
 * The fragment THIS server read, or null.
 *
 * Every way of not knowing collapses to null rather than to a refusal: no file, a file whose
 * extension the import path does not accept, one too large to read, one that is empty, and one
 * whose identifier column varies per row (a multi-account export, which is evidence AGAINST a
 * single account and must not be turned into one). The user asked to create an account with a name,
 * and none of those is a reason to refuse them one.
 */
async function fragmentFromFile(
	posted: FormDataEntryValue | null,
	hasHeaderRow: boolean
): Promise<string | null> {
	if (!(posted instanceof File) || posted.size === 0) return null;
	if (!isSupportedImportFile(posted.name)) return null;
	if (posted.size > importFileMaxBytes()) return null;

	try {
		const read = await readImportFile(posted, { maxBytes: importFileMaxBytes() });
		// The PRODUCT limit, which this door never had: it reads the file and returns a fragment
		// without ever calling `parseImportRows`, so the row and column caps the other two doors
		// apply did not exist here. Same two numbers, from the module that owns them, rather than a
		// third spelling of the rule. (The resource ceiling is already enforced inside
		// `readImportFile`, so this is the product half only.)
		// Under two rows read is an empty file on every door (`fileDimensionRefusal`), so this door
		// reads no fragment from one either. The rows counted against the limit are the data rows read.
		if (
			read.rows.length < 2 ||
			exceedsCsvProductLimit({
				columns: read.rows[0].cells.length,
				rows: read.rows.length - firstDataRowIndex(hasHeaderRow)
			})
		) {
			return null;
		}
		const found = findDiscriminantColumn(read.rows, hasHeaderRow);
		return found.kind === 'resolved' ? found.fragment : null;
	} catch {
		return null;
	}
}

/**
 * One sentence per refusal, and they are four different sentences on purpose.
 *
 * A name the user can fix and a failure they cannot must not read alike: the first asks them to
 * type something else, the second tells them what survived. 6g's own copy makes that split, and the
 * discriminant case is the plate's « phrase du nom pris adaptée » rather than a fifth idea.
 */
function refusalSentence(reason: AccountCreateRefusal): string {
	switch (reason) {
		case 'name-required':
			return m.import_account_create_error_name_required();
		case 'name-taken':
			return m.import_account_create_error_name_taken();
		case 'discriminant-taken':
			return m.import_account_create_error_fragment_taken();
		case 'name-too-long':
			return m.import_account_create_error_name_too_long({ max: MAX_ACCOUNT_NAME_LENGTH });
	}
}

/**
 * Whether this refusal is one CREATING an account can produce.
 *
 * `createStatementAccount` throws only these four today, so this narrowing is currently total and
 * the alternative branch unreachable. Written anyway, because the alternative to narrowing is a
 * catch-all sentence: the two refusals this endpoint cannot receive are about an account that does
 * not exist and a net worth account that does not, and rendering either as « ce nom est trop long »
 * would be a false statement about the user's own input. An unexpected reason falls through to the
 * generic 500 below instead, which says nothing rather than something wrong.
 */
function isCreateRefusal(reason: AccountWriteRefusal): reason is AccountCreateRefusal {
	return (
		reason === 'name-required' ||
		reason === 'name-too-long' ||
		reason === 'name-taken' ||
		reason === 'discriminant-taken'
	);
}

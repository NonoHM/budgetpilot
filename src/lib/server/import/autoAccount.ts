import { prisma } from '$lib/server/db';
import { accountsForPicker } from '$lib/server/accounts/projection';
import { buildAccountOffer, type AccountOffer } from './accountOffer';
import {
	findImportBucketAccountBySource,
	ImportBucketAccountError,
	resolveImportBucketAccountById,
	type ImportBucketAccount
} from './persist';
import { resolveNamedAccount, type ResolvableAccount } from './sourceSignature';
import { accountMemoryKeyOf, readRememberedAccount } from './accountMemory';
import { accountHoldingFragment, findDiscriminantColumn } from './discriminant';
import type { ParsedCsvRow } from './types';
import { logReferenceRefused } from '$lib/server/logging/authz';

/**
 * Which account an AUTO-DETECTED statement lands in, decided with nothing on screen.
 *
 * ## Why this is a module rather than four branches in the route
 *
 * The same reason `accountOffer.ts` gives one door down: the route would have to build the offer to
 * refuse with it and then read the offer again to decide whether to refuse at all, and those two
 * readings are the pair that drifts. Here the question is asked once and the answer carries
 * everything the caller needs for either outcome.
 *
 * ## THE FILE IS READ BEFORE THE MEMORY, AND THE MEMORY DECIDES NOTHING HERE
 *
 * Rank 2 short-circuits unconditionally, ahead of source bucketing: a V3 export's own PROFILE
 * always buckets as `csv` regardless of which account its rows actually left, so if rank 2 waited
 * for the source lookup to be ambiguous the way rank 1 does below, it would never run on the
 * common case of a fresh re-import, and #464 would still double every row. Rank 1 stays scoped to
 * the ambiguous branch: a recognised bank file's own PROFILE already buckets it correctly, so rank
 * 1 only has within-source accounts to disambiguate, which is a question that does not arise until
 * the source lookup already found more than one.
 *
 * `resolveNamedAccount` is called directly rather than the full `resolveStatementAccount`, and
 * that is what keeps rank 3 out of every DECISION this function returns: the combined resolver
 * falls through to a memory read the moment ranks 1 and 2 both miss. Letting it decide here would
 * replay a remembered answer on the one path that shows the user nothing, which is the failure
 * `sourceSignature.ts` refuses under « THE FILE BEATS THE MEMORY, ALWAYS ». The memory is read
 * only once this function has decided to ASK, inside the offer (`buildAccountOffer`), where it
 * PRE-FILLS the question the user sees and still answers with « Importer » (#599's ruling: read
 * only on the ambiguous branch, visible, and never over a file that proves its own account).
 * One read sits outside the offer, `answeredBefore` (#1578), and it chooses no account: it can
 * only skip a question whose answer it already holds for the very account `by-source` files into.
 *
 * `{ rank: 1, kind: 'multi-account' }` does not short-circuit either, and deliberately falls
 * through to today's behaviour rather than becoming a new refusal: a file that imports today must
 * not stop importing because this path learned to read. What it gets instead is a sentence, built
 * by the caller from `findDiscriminantColumn`, saying where the rows went and that the file carried
 * several accounts. Filed as its own defect (#485); the sentence is the mitigation, not the fix.
 */
export type AutoAccountDecision =
	/**
	 * Nothing is ambiguous, so the untouched resolve-or-create path decides.
	 *
	 * `existing` is that source's one account when it already has one, and null when it does not.
	 * It is named for what it IS rather than `bucket`, because it is not a decision: the caller's
	 * own resolve-or-create call is what may create the first bucket for a source, and a second
	 * writer of that row is the duplication this whole piece removes. It is carried only so the
	 * collision fingerprints are built against the row the transactions will land in, which is what
	 * the caller read from this lookup before this function existed.
	 */
	| { kind: 'by-source'; existing: ImportBucketAccount | null }
	/** An account is decided: the file named it, or the user answered with it. */
	| { kind: 'account'; bucket: ImportBucketAccount }
	/**
	 * Nothing decides, so the user is asked. The offer IS the question; `cause` is what the banner
	 * above it says, because the two causes are different facts: « vous avez plusieurs comptes pour
	 * cette banque » is false for #599's user, who holds one.
	 */
	| { kind: 'ask'; offer: AccountOffer; cause: AskCause }
	/** A posted account reference that does not resolve against this user's own accounts. */
	| { kind: 'refused'; reason: 'not-found' | 'archived' };

/**
 * - `several-accounts`: two or more accounts share the file's source and the file names none of
 *   them.
 * - `names-another-account`: the source has ONE account, and the file's own account column names
 *   an identifier that account does not hold (#599).
 */
export type AskCause = 'several-accounts' | 'names-another-account';

/**
 * #599: the ONE account of this source holds a known fragment, and the file's account column
 * names a different one.
 *
 * Ruled « ask » (2026-09-23), the ambiguous branch of the file-evidence rule: a constant identifier
 * the held account does not carry could be another account at the same bank, or this account
 * written another way (M2 measured one account under three identifiers: IBAN or RIB, bare account
 * number, card number). Nothing in the file contradicts itself, so it is not a refusal, and the
 * file is not silent, so it is not a default.
 *
 * An account holding NO fragment is asked about too (#1578, reversing the first scoping to a known
 * fragment). Nothing ties a file that names its account to an account no file ever named: the blind
 * test filed a savings OFX into the current account a CSV without account number had made, silently.
 * #1370's rule: fill in only what every column proves, and ask otherwise. The cost is
 * one question per identifier, not per statement: « Nouveau compte » stores the identifier, so the
 * next statement is filed by rank 1, and an answer naming THIS account is remembered, which
 * `answeredBefore` reads to file the next one by source without asking again.
 */
function namesAnotherAccount(
	rows: ParsedCsvRow[],
	account: { id: string; discriminant: string | null } | undefined
): boolean {
	if (account === undefined) return false;
	// `true`: the auto path always parses with a header row (#1211).
	const verdict = findDiscriminantColumn(rows, true);
	// Rank 1's own comparison, called rather than retyped: « holds this fragment » means one thing.
	return (
		verdict.kind === 'resolved' && accountHoldingFragment(verdict.fragment, [account]) === null
	);
}

/**
 * #1578: the member already answered THIS identifier with THIS fragmentless account. The memory
 * decides no destination here: it can only agree with the one `by-source` files into, so it spares
 * the same question on every statement and never redirects (a memory naming another account still
 * asks). An account holding a different fragment (#599) is asked about whatever the memory says.
 */
async function answeredBefore(
	userId: string,
	rows: ParsedCsvRow[],
	held: { id: string; discriminant: string | null } | undefined,
	destinations: ResolvableAccount[]
): Promise<boolean> {
	if (held === undefined || (held.discriminant ?? '').trim() !== '') return false;
	// `true`: the auto path always parses with a header row (#1211).
	const key = accountMemoryKeyOf(userId, rows, destinations, true);
	if (key === null) return false;
	return (await readRememberedAccount(userId, key))?.accountId === held.id;
}

/**
 * #1578: the account a statement's import just CREATED by source takes that statement's identifier,
 * as « Nouveau compte » does (`createStatementAccount`). Without it the bucket holds no fragment and
 * the next statement of the very same account is asked about as naming another one.
 *
 * Written only when the file names one identifier (`resolved`) that no account of this user holds,
 * archived included (`assertDiscriminantFree`'s rule, through `accountHoldingFragment`), and only
 * onto an account of this user that still holds none: `userId` and `discriminant: null` are in the
 * update's own where clause (ASVS v5.0.0-8.2.2), so it never overwrites a fragment.
 */
export async function adoptStatementFragment(input: {
	userId: string;
	accountId: string;
	rows: ParsedCsvRow[];
}): Promise<void> {
	// `true`: the auto path always parses with a header row (#1211).
	const verdict = findDiscriminantColumn(input.rows, true);
	if (verdict.kind !== 'resolved') return;
	const held = await prisma.account.findMany({
		where: { userId: input.userId },
		select: { id: true, discriminant: true }
	});
	if (held.some((account) => accountHoldingFragment(verdict.fragment, [account]) !== null)) return;
	await prisma.account.updateMany({
		where: { id: input.accountId, userId: input.userId, discriminant: null },
		data: { discriminant: verdict.fragment }
	});
}

export async function decideAutoAccount(input: {
	userId: string;
	source: string;
	rows: ParsedCsvRow[];
	/** The user's answer to a previous `ask`, when there has been one. */
	chosenId?: string | null;
	/** #1208: the uploaded file's name, which may propose the account the question asks for. */
	fileName?: string;
}): Promise<AutoAccountDecision> {
	if (input.chosenId) {
		// The answer is a CLAIM (ASVS 5.0 V8.2.2, data-specific access / IDOR / BOLA, and V8.3.1 for
		// enforcing it at the service layer rather than in the browser), resolved against this
		// user's own accounts and never trusted for having arrived in a form.
		//
		// V8.2.2 and not V8.1.1, which several older comments in this tree cite for the same rule.
		// V8.1.1 is a DOCUMENTATION requirement, and the local L1 mapping
		// (untracked, not in a clone, #601) marks it `X`, not met, tracked as #246. Citing an unmet documentation requirement as the
		// control a line implements reads, to the next person auditing this, as evidence for
		// something it is not.
		//
		// `resolveImportBucketAccountById` is called
		// rather than its query retyped, so the auto path and the designation path refuse an
		// account that is not yours, or archived, by one rule and with one pair of answers.
		try {
			return {
				kind: 'account',
				bucket: await resolveImportBucketAccountById({
					userId: input.userId,
					accountId: input.chosenId
				})
			};
		} catch (error) {
			if (error instanceof ImportBucketAccountError) {
				// The client's answer did not resolve under this user. An archived account of their own
				// gets an answer of its own, so it writes nothing here (L4a design rule 3).
				if (error.reason === 'not-found') logReferenceRefused(input.userId, 'account');
				return { kind: 'refused', reason: error.reason };
			}
			throw error;
		}
	}

	// RANK 2, ahead of any source bucketing. See the module doc for why this must not wait for
	// the by-source lookup to be ambiguous, and `sourceSignature.ts`'s own doc for why a name
	// matching more than one of the user's accounts refuses rather than guesses.
	const destinations = accountsForPicker(
		await prisma.account.findMany({
			where: { userId: input.userId, archivedAt: null },
			select: { id: true, name: true, source: true, archivedAt: true, discriminant: true }
		})
	);
	const namedByExport = resolveNamedAccount(input.rows, destinations);
	if (namedByExport !== null) {
		try {
			return {
				kind: 'account',
				bucket: await resolveImportBucketAccountById({
					userId: input.userId,
					accountId: namedByExport
				})
			};
		} catch (error) {
			if (!(error instanceof ImportBucketAccountError)) throw error;
			// No authz_fail: this id is one the server read from the user's own accounts a moment ago,
			// not a client reference, so its absence is a race (L4a design rule 3).
			// The named account no longer resolves (archived or gone between the two reads above,
			// a race rather than the ordinary case): by-source bucketing decides below, exactly as
			// it would have if rank 2 had found nothing.
		}
	}

	const lookup = await findImportBucketAccountBySource({
		userId: input.userId,
		source: input.source
	});
	if (lookup.kind === 'none') return { kind: 'by-source', existing: null };
	if (lookup.kind === 'one') {
		const held = destinations.find((account) => account.id === lookup.bucket.accountId);
		if (
			!namesAnotherAccount(input.rows, held) ||
			(await answeredBefore(input.userId, input.rows, held, destinations))
		) {
			return { kind: 'by-source', existing: lookup.bucket };
		}
		return {
			kind: 'ask',
			offer: await buildAccountOffer({
				userId: input.userId,
				rows: input.rows,
				source: input.source,
				// The auto path parses with a header row: a recognised profile is found by its names.
				hasHeaderRow: true,
				fileName: input.fileName
			}),
			cause: 'names-another-account'
		};
	}

	const offer = await buildAccountOffer({
		userId: input.userId,
		rows: input.rows,
		source: input.source,
		hasHeaderRow: true,
		fileName: input.fileName
	});

	/**
	 * The rank 1 account, checked against the candidates of THIS source rather than accepted.
	 *
	 * `resolveStatementAccount` searches every destination the user holds, and
	 * `assertDiscriminantFree` makes a fragment unique across those without making it unique within
	 * one source. So a Banque Populaire statement whose column ends 4417 can resolve at rank 1 onto
	 * a Revolut account holding that same fragment. Taking it would file a statement across banks on
	 * a four-character coincidence, silently and with full confidence, which is worse than the dead
	 * end this function removes. The `find` is the check and the lookup is what made it writable.
	 */
	const named =
		offer.resolution.rank === 1 && 'accountId' in offer.resolution
			? offer.resolution.accountId
			: null;
	const chosen = named
		? lookup.candidates.find((candidate) => candidate.accountId === named)
		: undefined;

	return chosen
		? { kind: 'account', bucket: chosen }
		: { kind: 'ask', offer, cause: 'several-accounts' };
}

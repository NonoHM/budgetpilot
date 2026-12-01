import { prisma } from '$lib/server/db';
import { findDiscriminantColumn, fragmentIsHeld } from './discriminant';
import { institutionForSource } from './accountBackfill';
import { prefillAccountName } from '$lib/server/accounts/service';
import { accountsForPicker, displayAccountName } from '$lib/server/accounts/projection';
import { accountMemoryKeyOf, readRememberedAccount } from './accountMemory';
import { resolveStatementAccount, type AccountResolution } from './sourceSignature';
import type { ParsedCsvRow } from './types';

/**
 * What the designation screen's account row needs, computed once on the server.
 *
 * ## Why this exists as a module rather than inline in the route
 *
 * Two call sites build the designation payload on `/import` (the correction branch and the
 * unrecognised-file branch), and they have drifted from each other before: the payload is rebuilt
 * key by key at both, deliberately, so that a field added to one and forgotten at the other reaches
 * the screen as `undefined` and draws nothing. That guard works and it does not stop the two
 * COMPUTATIONS diverging, which is what this module removes.
 *
 * ## The options are the destinations, and archived is not one of them
 *
 * `accountsForPicker` is CALLED rather than its condition retyped. It reads `isStatementAccount`,
 * which is an exclusion set, and the asymmetry is the reason it is one: forgetting a connector in an
 * inclusion list hides a real account with no error message, while forgetting one in an exclusion
 * list offers a destination the user can see and correct.
 *
 * An archived account is absent from the panel (6h's last edge case) and keeps the imports it
 * already has. Filtered in the QUERY rather than after it, so the count and the list cannot
 * disagree.
 *
 * ## The count is what tells two accounts at one bank apart
 *
 * `···4417 · 128 transactions` is the option's second line, and 6f is explicit that without it two
 * accounts of one bank are indistinguishable in the control built to separate them. So the count is
 * part of the offer rather than a decoration, and it is read here rather than on the screen, where
 * there is no database.
 */
export interface AccountOfferOption {
	id: string;
	name: string;
	discriminant: string | null;
	transactionCount: number;
	/**
	 * The ISO code the account holds (#600). Required, so the one writer below cannot forget it: a
	 * refusal asking for « un compte en EUR » is unanswerable from a panel that does not say which
	 * accounts are in euros.
	 */
	currency: string;
}

/**
 * What the memory knows about this shape, when it is the memory that answered.
 *
 * Read HERE and not in `resolveStatementAccount`, whose contract is a ranked answer rather than a
 * report: widening it would make every caller carry figures only the screen needs, and would change
 * a function that already shipped with its own battery. Null whenever the answer did not come from
 * memory, so the screen renders the sentence that is true rather than the one with numbers in it.
 */
export interface AccountMemory {
	useCount: number;
	/** When the answer was given, which is what « depuis le » means in the hint. */
	rememberedAt: Date;
}

export interface AccountOffer {
	options: AccountOfferOption[];
	resolution: AccountResolution;
	memory: AccountMemory | null;
	/**
	 * The name the create sheet opens with, composed HERE from what the file said.
	 *
	 * Composed on the server rather than on the screen for the same reason the memorised sentence's
	 * date is: this is where the file has been read. Sending the two halves separately would put a
	 * second copy of the joining rule in the browser, and a name that becomes a database column may
	 * not be assembled twice.
	 */
	prefillName: string;
	/**
	 * Whether « Nouveau compte » answers this question: the file names one account identifier that
	 * none of the user's accounts holds, so the statement may belong to an account they do not have
	 * yet. Whatever the question's cause (second contradiction pass): offering only existing
	 * accounts there made the user misfile it, and the misfile was then remembered.
	 */
	offersNewAccount: boolean;
}

export async function buildAccountOffer(input: {
	userId: string;
	rows: ParsedCsvRow[];
	/**
	 * The profile's source, when the caller knows it, so the prefill can carry the bank's proper
	 * noun. Absent on the correction branch, which decides before anything is parsed: absent means
	 * « we do not know this bank », not « there is none », and the prefill then carries the fragment
	 * alone rather than a guess.
	 */
	source?: string;
	/** The answer about line 1 every reader below uses, so the prefill reads the lines the screen shows (#1248). */
	hasHeaderRow: boolean;
	/** #1208: the uploaded file's name, which may propose the account (`resolveStatementAccount`). */
	fileName?: string;
}): Promise<AccountOffer> {
	const accounts = await prisma.account.findMany({
		where: { userId: input.userId, archivedAt: null },
		select: {
			id: true,
			name: true,
			// The two columns `displayAccountName` needs beyond the name, and they are here rather
			// than derived on the screen for the reason that rule has one home at all: this panel is
			// the fourth caller, and a fourth expression of « is this still the machine's own name »
			// is the copy that drifts.
			nameKey: true,
			institution: true,
			source: true,
			discriminant: true,
			archivedAt: true,
			currency: true,
			_count: { select: { transactions: true } }
		},
		orderBy: [{ name: 'asc' }, { id: 'asc' }]
	});
	// `accountsForPicker` rather than a filter written here. The query above already excludes
	// archived rows, so this call is the SECOND half of a rule whose first half is a where clause,
	// and that split is exactly how the picker and the Comptes list would have drifted: one of them
	// would have kept the query and forgotten the predicate, or the reverse.
	const destinations = accountsForPicker(accounts);
	const resolution = await resolveStatementAccount({
		userId: input.userId,
		rows: input.rows,
		hasHeaderRow: input.hasHeaderRow,
		fileName: input.fileName,
		accounts: destinations.map((account) => ({
			id: account.id,
			name: account.name,
			source: account.source,
			archivedAt: account.archivedAt,
			discriminant: account.discriminant
		}))
	});
	/**
	 * The figures behind « Mémorisé, 3 imports depuis le 15 août », and only when memory is what
	 * answered. Any other rank has nothing to count: rank 1 read the file itself.
	 */
	let memory: AccountMemory | null = null;
	if (resolution.rank === 3 && resolution.kind === 'remembered') {
		const key = accountMemoryKeyOf(input.userId, input.rows, destinations, input.hasHeaderRow);
		const remembered = key === null ? null : await readRememberedAccount(input.userId, key);
		memory = remembered && { useCount: remembered.useCount, rememberedAt: remembered.rememberedAt };
	}

	/**
	 * Read a second time rather than threaded out of `resolveStatementAccount`, and that is the
	 * cheaper of the two. The resolver returns a RANKED ANSWER, and the fragment survives it only
	 * when exactly one account already holds it, which is precisely the case where nobody is about
	 * to create one. The case the sheet exists for, a fragment no account holds, is the case the
	 * answer has thrown away. `findDiscriminantColumn` is pure over the rows the caller already has.
	 */
	// The same answer `resolveStatementAccount` above reads under (#1248).
	const named = findDiscriminantColumn(input.rows, input.hasHeaderRow);

	return {
		// Over EVERY account, archived included: the set `assertDiscriminantFree` refuses the create
		// on (third contradiction pass). Offered over the picker's set, it was refused with « Vous
		// avez déjà un compte pour cet identifiant » for an account the picker does not list.
		offersNewAccount:
			named.kind === 'resolved' &&
			!fragmentIsHeld(
				named.fragment,
				await prisma.account.findMany({
					where: { userId: input.userId },
					select: { discriminant: true }
				})
			),
		prefillName: prefillAccountName({
			institution: input.source ? institutionForSource(input.source) : null,
			fragment: named.kind === 'resolved' ? named.fragment : null
		}),
		// #1208: on a tie, the accounts the file name names come first (#1206: the evidence first).
		options: matchesFirst(destinations, resolution).map((account) => ({
			id: account.id,
			// THE DISPLAYED NAME, never the stored one. The generic bucket's stored name is a lookup
			// key, half of `@@unique([userId, name, source])`, and it is a French literal on an
			// English page. Every other surface already substitutes it; this panel was the one screen
			// left showing a storage key, on the feature whose whole subject is that name. Found by a
			// screenshot, which is what the eleven assertions over this module could not see.
			name: displayAccountName(account),
			discriminant: account.discriminant ?? null,
			transactionCount: account._count.transactions,
			currency: account.currency
		})),
		resolution,
		memory
	};
}

function matchesFirst<T extends { id: string }>(accounts: T[], resolution: AccountResolution): T[] {
	if (resolution.rank !== 3 || resolution.kind !== 'file-name') return accounts;
	const named = (account: T) => resolution.accountIds.includes(account.id);
	return [...accounts.filter(named), ...accounts.filter((account) => !named(account))];
}

import type { AmountSign } from '$lib/domain/amountSign';
import type { DesignationFile, RoleAssignment } from '$lib/domain/columnDesignation';
// TYPE ONLY. See `domain/columnDesignation.ts`: a type import from `$lib/server` is erased before
// the bundler sees it, and this module is imported by the browser.
import type { DateOrder } from '$lib/server/import/dateOrder';
import type { AccountResolution } from '$lib/server/import/sourceSignature';
import type { DesignationLayer } from '$lib/domain/designationLayer';
import type { MappingRole } from '$lib/domain/mappingRoles';

/**
 * The file, held in the BROWSER, between the import screen and the designation screen.
 *
 * ## Owner ruling 2, and what it refuses
 *
 * The browser keeps the file and re-posts it. Server-side retention was refused, and the reasoning
 * is worth carrying next to the code that implements the alternative: storing the upload between
 * two requests creates an asset with a lifetime, an expiry and a key to protect. That is three
 * problems created to avoid one re-post of a file the user already has on their device, and the
 * file is capped at 256000 bytes, so the re-post costs almost nothing.
 *
 * ## Nothing here is trusted
 *
 * `headers`, `samples` and `rowCount` exist so the screen can DRAW the file. They are not evidence
 * and the server never reads them back: the submit re-posts the file itself, the server re-derives
 * its own header list, and every posted index is validated against that. If this module were
 * tampered with from a console, the worst it produces is a screen that draws the wrong labels and a
 * submit the server refuses.
 *
 * ## Module state, and why the screen tolerates it being empty
 *
 * This lives for as long as the tab does and does not survive a reload, which is correct: a `File`
 * cannot be serialised into `sessionStorage` and a designation screen with no file is a screen that
 * cannot submit. The route redirects back to `/import` when it finds nothing here, which is the
 * honest outcome of a reload rather than an error to report.
 */
export interface PendingDesignation {
	/** The uploaded file itself, re-posted verbatim on submit. */
	file: File;
	/** What the screen draws. Never read back by the server. */
	view: DesignationFile;
	/** What detection worked out, so the screen opens with the unambiguous columns already filled. */
	initialAssignment: RoleAssignment;
	/**
	 * #1207: the correspondance a correction reopens and the layer stored with each role, for the
	 * rows' « Your choice » line (#1278). DRAWN only, like `view`: the save path re-reads the stored row and
	 * computes the layer it writes, so a tampered value changes a label and nothing stored. Absent
	 * on a fresh file.
	 */
	remembered?: {
		/** The correspondance reopened, re-posted so the save carries its layers (#1207). */
		mappingId: string;
		assignment: RoleAssignment;
		layers: Partial<Record<MappingRole, DesignationLayer | null>>;
		/**
		 * #1294: the kept sign answer and the account it was given for, through `storedAmountSign`.
		 * Required so every writer of this payload is named. DRAWN only: the screen shows it answered,
		 * and what is posted is the member's answer on that screen, which the server re-parses.
		 */
		amountSign: { sign: AmountSign; accountId: string } | null;
	} | null;
	/**
	 * A READING ALREADY ANSWERED, or null when the question has not been put to anybody.
	 *
	 * REQUIRED rather than optional, and that asymmetry is the point. An optional field makes the
	 * compiler name no writer at all, which is exactly how two fields were added to the designation
	 * payload and to none of the places that copy it, reaching the screen as `undefined` while every
	 * level stayed green (#638). Required, the compiler enumerates all four writers, and three of
	 * them are spreads that carry it for free.
	 *
	 * Null on the way IN: nothing has asked yet. It is filled by the designation screen's own answer
	 * on the way back through a refusal, and by the duplicate-statement dialog's decline leg, which
	 * is what stops the user being asked a question they have answered.
	 */
	dateOrder: DateOrder | null;
	/**
	 * #1213: « Aucune colonne devise » was answered, carried like `dateOrder` so a reopened screen
	 * shows the decline rather than prefilling the detected column over it. False on the way in.
	 */
	currencyDeclined: boolean;
	/**
	 * The accounts this statement could belong to, and which one the server worked out.
	 *
	 * Carried for the same reason `initialAssignment` is: it is what the SERVER derived from the
	 * file, and the file itself never crosses this navigation in a form the designation screen could
	 * re-read. Without it the row would have to ask on every import, including the ones already
	 * recognised, which is the two extra acts the whole piece is measured against.
	 *
	 * Not trusted, exactly like the rest of this module. `accountId` is re-resolved server side
	 * against this user's own accounts in the request that acts on it, so tampering with it from a
	 * console selects an account that is already yours or is refused as not-found.
	 */
	account: {
		options: {
			id: string;
			name: string;
			discriminant: string | null;
			transactionCount: number;
			/** The ISO code the account holds (#600). */
			currency?: string;
		}[];
		/**
		 * The currency the file DECLARED, sent only with the currency refusal (#600): the panel mutes
		 * the accounts held in another one. Absent everywhere else.
		 */
		declaredCurrency?: string;
		/** Set on #599's question (the file names another account): offer « Nouveau compte ». */
		allowCreate?: boolean;
		/** With `allowCreate`: the one currency the file declares, the new account's (#1560). */
		fileCurrency?: string | null;
		resolution: AccountResolution;
		/** ISO, formatted on the screen where the negotiated locale is known. */
		memory: { useCount: number; rememberedAt: string } | null;
		/**
		 * The name the create sheet opens with, composed on the server from what the file said.
		 *
		 * Carried rather than recomposed here for the reason the memorised sentence's date is: this
		 * value becomes an `Account.name`, and the joining rule lives in one place. Empty when the
		 * file said nothing, which is a state and not missing data.
		 */
		prefillName: string;
		/**
		 * The account the USER chose, when they have already chosen one.
		 *
		 * Null on the way in from `/import`, where nobody has chosen anything yet and the screen
		 * derives its prefill from `resolution`. Filled on the way BACK from the collision dialog,
		 * where the choice was already made and re-deriving it would silently replace the user's
		 * answer with the application's, on the one screen built to stop exactly that.
		 */
		chosenId: string | null;
	} | null;
	/**
	 * #1305: the step the screen opens on. `'sign'` only on the way in from « Change how amounts are
	 * read », so the member lands on the question they came to change; null on every reopen (a
	 * refusal, the duplicate dialog), which must not send them back to it. Required so every writer
	 * is named.
	 */
	openOn: 'sign' | null;
	/**
	 * The correction this designation belongs to, when it is one.
	 *
	 * Carried because the designation request is the one that DELETES, and until this field existed
	 * nothing survived the navigation to tell it so. That absence is why the collision guard fired
	 * against the very batch the user came to fix, and why a correction left two identical imports
	 * behind.
	 *
	 * Not trusted, exactly like the rest of this module. The id is resolved again, server side,
	 * against this user's own batches and against the correspondance being corrected, in the request
	 * that acts on it. Tampering with it from a console selects a batch that is already yours.
	 */
	correction: {
		/**
		 * The correspondance being corrected, carried ONLY so the way out can rebuild the address it
		 * came from.
		 *
		 * It decides nothing. `batchId` below travels to a request that deletes and is re-resolved
		 * there; this one is a NAVIGATION target, and the page it navigates to resolves it again from
		 * its own load before anything is echoed into a form. An id that only rebuilds a URL does not
		 * need the treatment an id that names a delete does, and saying so here is what stops the two
		 * being confused later.
		 *
		 * Without it, abandoning the designation screen landed on a bare `/import`: the correction
		 * notice gone, the checkbox gone, and the obvious next action re-importing the statement
		 * through the very correspondance the user came to fix.
		 */
		mappingId: string;
		batchId: string;
		/**
		 * What the designation screen needs to NAME the import it would replace, and to say what
		 * deleting it costs.
		 *
		 * Formatted upstream, by the route that knows the negotiated locale, so the control the user
		 * ticks and whatever the run reports afterwards name one import identically.
		 *
		 * THE CONSENT ITSELF IS NO LONGER CARRIED HERE (Planche 5c). It used to be, because the
		 * checkbox lived on `/import` and its answer had to survive the navigation. The question is
		 * now asked in the designation footer, at the moment it forms, so the answer is born on the
		 * screen that submits and never travels.
		 */
		namedAt: string;
		replacedRows: number;
		hasUserWork: boolean;
		/** How many of its rows a checked statement covers (#187): above zero, consenting unlocks. */
		lockedRows: number;
	} | null;
}

let pending: PendingDesignation | null = null;

export function setPendingDesignation(next: PendingDesignation): void {
	pending = next;
}

export function takePendingDesignation(): PendingDesignation | null {
	return pending;
}

/**
 * Cleared once the import has been submitted and accepted.
 *
 * Not cleared on a REFUSAL: a server-side refusal returns the user to the same screen with their
 * designations intact, and dropping the file here would turn a correctable mistake into a re-upload.
 */
export function clearPendingDesignation(): void {
	pending = null;
}

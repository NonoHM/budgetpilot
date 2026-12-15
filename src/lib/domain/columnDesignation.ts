// TYPE ONLY, and it must stay type only. This module is imported by the browser; $lib/server is
// not. A type import is erased before the bundler sees it, which is why the SvelteKit guard admits
// it and why `npm run build` passes. A VALUE import of anything from that module would pull server
// code into the client bundle, and this repository has one expensive instance of a domain module
// reaching across that line and failing at container startup after every gate had passed.
import type { ColumnDateState } from '$lib/server/import/columnDateState';
import {
	DESIGNATION_ROLES,
	REQUIRED_MAPPING_ROLES,
	type DesignationRole,
	type MappingRole
} from './mappingRoles';

/**
 * The designation screen's state, derived rather than stored.
 *
 * **Is this a fact about the past or a verdict on the present?** It is a verdict: which page state
 * the screen is in follows entirely from which roles hold a column, so it is recomputed and can
 * never disagree with the assignment it describes. A stored `state` field would be a second source
 * of truth for something already fully determined, and the day the two disagree nothing is watching.
 *
 * The screen iterates over the FOUR ROLES, never over the N columns. That is the structural decision
 * the whole design rests on: column count is unbounded and role count is closed at four, so the
 * layout's height is a constant and a fifteen-column file costs the same vertical space as a
 * three-column one.
 */

/**
 * The file AS THE USER HAS DECLARED IT: everything `DesignationFile` carries, with the guess
 * replaced by the answer.
 *
 * A separate type rather than a flag on the same one, because the two are not interchangeable and
 * the bug that produced this was an assignment between them. Every component that DRAWS a file
 * takes this, so `file.hasHeaderRow` at a call site is always the declaration and reading the guess
 * there is a compile error rather than a comment somebody has to notice.
 *
 * Built by `readWithHeaderRow`, which is also where the row count and the preview follow the answer.
 */
export type ResolvedDesignationFile = Omit<
	DesignationFile,
	'detectedHeaderRow' | 'otherHeaderRowFacts'
> & {
	hasHeaderRow: boolean;
};

/**
 * THE PER-ROW FACTS: every field of `DesignationFile` whose value depends on which line is the
 * first DATA line, and therefore on the « Première ligne » answer.
 *
 * The registry, not a description. `readWithHeaderRow` swaps exactly these when the answer differs
 * from detection, the server computes exactly these for both answers (`designationRowFacts`), and
 * the specs enumerate this list rather than a hand-written one. `DESIGNATION_FIXED_FIELDS` below
 * names the rest, and the type check under it fails the build when a field of `DesignationFile`
 * is in neither list, so a new fact cannot be added that ignores the switch (#735).
 */
/** What a column's amounts say about their direction (#1207 C2c-S1). */
export type AmountSignState = 'signed' | 'unsigned' | 'none';

export const DESIGNATION_ROW_FACTS = [
	'samples',
	'firstRow',
	'previewRows',
	'coverage',
	'dateStates',
	'dateReadings',
	'dateEvidence',
	'proposals',
	'amountSignStates'
] as const;
export type DesignationRowFact = (typeof DESIGNATION_ROW_FACTS)[number];

/**
 * The fields that do NOT follow the switch, each for its own reason:
 *
 * - `name`: the file's name.
 * - `headers`: line 1's cells either way. Under « données » the screen names columns by position
 *   and never reads these as names (`titleFor`).
 * - `rowCount`: follows the switch, but by ONE line and not by a recomputation: it is the parse's
 *   own count (`summary.totalRows` on the offer), which the payload cannot rebuild for the other
 *   answer. `readWithHeaderRow` moves it by that line.
 * - `detectedHeaderRow`: the guess the facts were computed under.
 * - `otherHeaderRowFacts`: the facts under the other answer, which is what the swap reads.
 */
export const DESIGNATION_FIXED_FIELDS = [
	'name',
	'headers',
	'rowCount',
	'detectedHeaderRow',
	'otherHeaderRowFacts'
] as const;

/** The per-row facts under ONE answer about line 1. Every key required, `undefined` allowed. */
export type DesignationRowFacts = { [K in DesignationRowFact]: DesignationFile[K] };

/**
 * Every field of `DesignationFile` is classified exactly once. Resolves to `true` only when the two
 * lists above cover `keyof DesignationFile` and name nothing else; the assignment below it is what
 * turns a miss into a build failure rather than a comment.
 */
type Classified = DesignationRowFact | (typeof DESIGNATION_FIXED_FIELDS)[number];
type ExactlyClassified = [Exclude<keyof DesignationFile, Classified>] extends [never]
	? [Exclude<Classified, keyof DesignationFile>] extends [never]
		? true
		: false
	: false;
const everyFieldClassified: ExactlyClassified = true;
void everyFieldClassified;

/**
 * Which column index, if any, each role currently holds. `currency` is offered only while line 1
 * is data (#1213) and is never stored; it is `null` everywhere else.
 */
export type RoleAssignment = Readonly<Record<DesignationRole, number | null>>;

export const EMPTY_ASSIGNMENT: RoleAssignment = {
	date: null,
	label: null,
	amount: null,
	category: null,
	currency: null
};

/**
 * What detection proposes for one answer about line 1, arbitration B3 (#352): `designated` holds a
 * column only where its header names exactly one column and the values parse; `candidates` is what
 * the picker pins under « Proposée · n », two or more making the row « n colonnes possibles ».
 * A rule, never a score, so there is no confidence field to render.
 */
export interface ColumnProposals {
	designated: RoleAssignment;
	candidates: Readonly<Record<DesignationRole, readonly number[]>>;
}

export interface DesignationFile {
	/** The uploaded file's name, shown on the file block's first line and ellipsed there. */
	name: string;
	/** Header cells as the file writes them. Empty string where the file has no readable header. */
	headers: readonly string[];
	/**
	 * Per column, three data values chosen because they exist rather than because they come
	 * first. Columns with fewer than three values are padded with ''.
	 */
	samples: readonly (readonly string[])[];
	/**
	 * The first data row, padded to the header's width.
	 *
	 * The four role rows read their example from HERE, not from `samples`: handoff §3.2 makes
	 * "the four examples are one transaction, read vertically" load-bearing, because it is the
	 * stated reason the screen carries no rows-preview at 390 (ruling D2). `samples` answers a
	 * different question and is chosen to discriminate.
	 */
	firstRow?: readonly string[];
	/**
	 * The file's first rows, REAL and consecutive, for the desktop preview table.
	 *
	 * Not `samples`, and the distinction is load-bearing: samples are chosen per column because
	 * they discriminate, so two of them on the same index routinely come from different rows.
	 * Drawn as a grid they would invent a transaction the statement does not contain, and the
	 * preview's whole justification is that it shows the file.
	 *
	 * Absent on the recap route, which has no file in hand: the correspondance survives, the
	 * upload does not, so there are no rows to draw and the table is not rendered.
	 */
	previewRows?: readonly (readonly string[])[];
	/**
	 * Per column, how many data rows carry a value. Read against `rowCount`.
	 *
	 * Optional because a `DesignationFile` assembled by a test or an older client may not carry
	 * it, and a missing count must degrade to saying nothing rather than to saying zero.
	 */
	coverage?: readonly number[];
	/**
	 * Per column, what the file says about it AS A DATE COLUMN, computed by the parser over the
	 * whole column at the moment this payload was built.
	 *
	 * The screen READS this and never computes it. Three preview values cannot answer the question:
	 * a file whose fortieth row reads `24/06/2026` has already settled its own order, and a verdict
	 * taken over what the picker happens to show would ask about it anyway.
	 *
	 * Optional so a payload assembled by a test, or by a client from before this shipped, degrades
	 * to saying nothing about the reading rather than to claiming a state.
	 */
	dateStates?: readonly ColumnDateState[];
	/**
	 * Per column, the cell that PROVES its order (#1280), date part only, or null when the column
	 * proves none. The Date row's line 3 names it, so it says what line 2's raw value cannot.
	 */
	dateEvidence?: readonly (string | null)[];
	/**
	 * Per column, whether its amounts carry a sign (#1207 C2c-S1): `signed` when one cell parses
	 * below zero or the format defines the sign of positive amounts, `unsigned` when every parsed cell is zero or above and one is above, `none` when
	 * no cell parses. The screen opens the sign step on `unsigned`; the parser's own verdict reads
	 * only rows carrying a dated amount, so the one disagreement possible is the parser asking where
	 * this said `signed`, and the screen opens the step from that refusal. Optional for the same
	 * reason as `dateStates`.
	 */
	amountSignStates?: readonly AmountSignState[];
	/**
	 * Per column, each cell read under BOTH orders, as ISO or null when it is not a date that way.
	 *
	 * Index 0 is the first data row's cell, which is what the Date row prints and converts. Indices
	 * 1 onward are `samples`, which is what the picker's cards print. They are DIFFERENT cells on a
	 * sparse column by design, so the two surfaces each convert the value they actually show.
	 *
	 * ISO rather than formatted text, because the conversion is a PARSE and belongs to the parser,
	 * while turning an ISO date into "3 avril 2026" is a locale concern and belongs here.
	 */
	dateReadings?: readonly {
		dayFirst: readonly (string | null)[];
		monthFirst: readonly (string | null)[];
	}[];
	/**
	 * What detection proposes under this answer about line 1 (#352), computed by the server's
	 * `columnProposals`. A row fact because header names count only when line 1 is headers.
	 *
	 * Optional so the recap, which has no file, and a payload from an older client degrade to
	 * proposing nothing rather than to a claim.
	 */
	proposals?: ColumnProposals;
	/** Data rows, excluding the header row. Displayed, and used in the primary's label. */
	rowCount: number;
	/**
	 * WHAT DETECTION GUESSED, and the name says so because the guess and the user's answer are two
	 * different facts that used to share one word.
	 *
	 * They sat two lines apart in the collision repost, `pending.view.hasHeaderRow` beside
	 * `result.hasHeaderRow`, and reading the wrong one hard-coded a header row back in: the server
	 * then ate the first line of a file the user had declared headerless. `/import`'s action always
	 * sends this as `true`, so the wrong read was not merely stale, it was constant.
	 *
	 * Nothing draws from this field. What every consumer renders is the RESOLVED file, whose
	 * `hasHeaderRow` is the declaration, so a component reading the guess by accident no longer
	 * type-checks.
	 */
	detectedHeaderRow: boolean;
	/**
	 * The per-row facts under the OTHER answer about line 1: the file read with line 1 as data when
	 * detection read it as headers, computed by the server's same function (`designationRowFacts`).
	 * `readWithHeaderRow` swaps them in when the user's answer differs from detection (#735).
	 *
	 * Optional because the recap has no file to compute them from. A payload without them that the
	 * user flips anyway degrades to showing no evidence rather than evidence about the wrong lines.
	 */
	otherHeaderRowFacts?: DesignationRowFacts;
}

/**
 * What `DesignationFile.samples` pads a column holding fewer than three values with. ONE
 * definition, written by `importSampleValues` and read by every surface that must not render it.
 *
 * The padding exists for `ColumnCard`, which draws exactly three lines and prints `(vide)` on a
 * padded one. Every OTHER reader of `samples` meets it as a value that is not in the file: #485's
 * account dialog joined it into « 10000001, 10000002, », and #669's reading cards announced
 * « Trois exemples : 1 juin 2026, 2 juin 2026, . ». Two spellings of `value !== ''` had grown by
 * then, which is how a third reader would have forgotten it.
 *
 * Safe as an exact comparison because `importSampleValues` never pushes a blank cell: a real
 * value is always non-blank, so `''` in `samples` can only be the padding.
 */
export const SAMPLE_PADDING = '';

/** Whether one entry of `DesignationFile.samples` is padding rather than a cell of the file. */
export function isSamplePadding(value: string): boolean {
	return value === SAMPLE_PADDING;
}

/**
 * `DesignationFile` with every key REQUIRED TO BE WRITTEN, and every value type left alone.
 *
 * The mapping is deliberately NOT homomorphic. `{ [K in keyof T]: T[K] }` preserves the optional
 * modifier, so it changes nothing; `{ [K in keyof T]-?: T[K] }` removes the modifier AND strips
 * `undefined` from the value, so it forbids copying a payload that legitimately carries no preview
 * rows, and writing `| undefined` back does not survive the same `-?`. Both were tried here and
 * both are wrong. Mapping over `Extract<keyof T, string>` breaks the homomorphism, which is what
 * makes the keys required while `T[K]` still carries the `undefined` an optional field implies.
 *
 * So `previewRows: undefined` compiles and leaving `previewRows` out does not, which is exactly the
 * line this type exists to draw.
 */
type CompleteDesignationFile = {
	[K in Extract<keyof DesignationFile, string>]: DesignationFile[K];
};

/**
 * The `DesignationFile` the screen draws, built from the transport payload ONE KEY AT A TIME.
 *
 * ## Why this is a function and not a spread
 *
 * The payload is a `DesignationFile` PLUS what the server worked out about the account, and the
 * account must not travel inside the view: the view is what the screen draws and is explicitly
 * untrusted, while the account resolution is carried beside it and re-resolved server side. A
 * spread would quietly widen the view every time the transport gained a field.
 *
 * ## Why it is a function AT ALL, which is the part that cost a defect
 *
 * This copy used to be an object literal inside `/import/+page.svelte`, under a comment stating
 * exactly what would go wrong: a field added to the payload and not added here reaches the screen
 * as `undefined`. Two fields were then added to the payload and not added here, and the comment
 * did not stop it. The screen drew nothing and every level stayed green, because the server spec
 * asserts the offer CARRIES the fields and the component specs assert the row DRAWS them from its
 * prop, and nothing stood at the crossing.
 *
 * As a function it has a caller-independent contract that `designationView.spec.ts` asserts over
 * `Object.keys` of the payload rather than over a list of field names, so a field added tomorrow
 * is covered on the day it is added.
 */
export function designationView(payload: DesignationFile): DesignationFile {
	// EVERY KEY PRESENT, and the type is what says so. `-?` strips optionality from the KEY while
	// leaving `undefined` in the value type, so a field the payload legitimately does not carry is
	// written out as `undefined` rather than left out. Omission stops being representable, which is
	// this repository's recorded answer to an invariant that a comment was being asked to hold:
	// a REQUIRED field makes the compiler enumerate every writer, an optional one does not, and
	// both fields that were dropped here were optional.
	//
	// What it does NOT buy, because describing the second as the first is the failure this tree
	// records: omission is unrepresentable, a lie (`dateStates: undefined`) is only likely to be
	// noticed. `designationView.spec.ts` is what narrows that half, by comparing values rather
	// than keys.
	//
	// The type is `CompleteDesignationFile`, whose whole definition is one modifier. Break-checked:
	// dropping one line from the object below fails the build and names the property.
	const view: CompleteDesignationFile = {
		name: payload.name,
		headers: payload.headers,
		samples: payload.samples,
		previewRows: payload.previewRows,
		coverage: payload.coverage,
		firstRow: payload.firstRow,
		dateStates: payload.dateStates,
		dateReadings: payload.dateReadings,
		dateEvidence: payload.dateEvidence,
		proposals: payload.proposals,
		amountSignStates: payload.amountSignStates,
		rowCount: payload.rowCount,
		detectedHeaderRow: payload.detectedHeaderRow,
		otherHeaderRowFacts: payload.otherHeaderRowFacts
	};
	return view;
}

/**
 * The page states, from the plate's own inventory. `submitting` is the one that is
 * not a function of the assignment, which is why they are passed in rather than derived.
 */
export type DesignationPageState =
	| 'submitting'
	| 'tooFewColumns'
	| 'nothingDesignated'
	| 'partial'
	| 'complete'
	| 'signaturePartial';

/**
 * The three roles a transaction cannot be built without, in ROW ORDER.
 *
 * Row order is not cosmetic here. The plate requires the missing-roles sentence to name them
 * ("Il reste la date et le montant") rather than count them ("2 colonnes manquent"), and naming
 * them in a different order than the rows are drawn in makes the reader hunt.
 */
export function missingRequiredRoles(assignment: RoleAssignment): MappingRole[] {
	return REQUIRED_MAPPING_ROLES.filter((role) => assignment[role] === null);
}

export function designatedRequiredCount(assignment: RoleAssignment): number {
	return REQUIRED_MAPPING_ROLES.length - missingRequiredRoles(assignment).length;
}

/**
 * How many of the file's columns no role uses.
 *
 * The plate puts this in state 2's sentence ("11 colonnes seront ignorées") and the number is the
 * point: on a fifteen-column statement, eleven ignored columns is the NORMAL outcome, and saying so
 * is what stops a user hunting for a way to use them.
 *
 * Counted over DISTINCT column indices, not over roles. Two roles may not share a column today, but
 * counting roles would make this figure wrong the moment that changes, and wrong quietly.
 */
export function ignoredColumnCount(assignment: RoleAssignment, columnCount: number): number {
	const used = new Set<number>();
	for (const role of DESIGNATION_ROLES) {
		const index = assignment[role];
		if (index !== null) used.add(index);
	}
	return Math.max(0, columnCount - used.size);
}

/**
 * The role, if any, that currently holds this column.
 *
 * Drives the picker's « Actuellement : Date » marker. Returns the FIRST match in role order, which
 * is unambiguous today because `validateColumnMapping` refuses two roles sharing a column, and the
 * refusal is enforced on the server rather than only here.
 */
export function roleHolding(
	assignment: RoleAssignment,
	columnIndex: number
): DesignationRole | null {
	return DESIGNATION_ROLES.find((role) => assignment[role] === columnIndex) ?? null;
}

/**
 * Owner ruling 1. Categorie may never take a column a REQUIRED role holds.
 *
 * The card stays in the Categorie picker carrying « Actuellement : Libellé » and is not choosable,
 * rather than being hidden: removing it would send the user hunting for a column that is visibly in
 * their own file. This is the affordance; `validateColumnMapping` is the control.
 */
export function isUnavailableFor(
	assignment: RoleAssignment,
	role: DesignationRole,
	columnIndex: number
): boolean {
	// The two optional roles. Currency too may not take a required role's column: the door refuses
	// it (`readCurrencyAnswer`), so the screen must not offer it.
	if (role !== 'category' && role !== 'currency') return false;
	const holder = roleHolding(assignment, columnIndex);
	return holder !== null && holder !== 'category' && holder !== 'currency';
}

/**
 * Designate a column, MOVING it when another role already holds it.
 *
 * The plate is explicit that a conflict has no representation in the model: a role holds exactly one
 * column by construction, so what exists is the move, not an error to display. The role that loses
 * its column is reported back so the screen can render « Reprise par X » on it, which is a
 * TRANSIENT display state and deliberately not stored: it describes the last gesture, not the file.
 *
 * Returns the vacated role rather than mutating a flag, so the caller decides how long to show it.
 */
export function designate(
	assignment: RoleAssignment,
	role: DesignationRole,
	columnIndex: number
): { assignment: RoleAssignment; vacated: DesignationRole | null } {
	const previousHolder = roleHolding(assignment, columnIndex);
	const next: Record<DesignationRole, number | null> = { ...assignment };

	if (previousHolder !== null && previousHolder !== role) {
		next[previousHolder] = null;
	}
	next[role] = columnIndex;

	return {
		assignment: next,
		vacated: previousHolder !== null && previousHolder !== role ? previousHolder : null
	};
}

/**
 * The page state, given the assignment and the two conditions that are not derived from it.
 *
 * `tooFewColumns` is checked FIRST and is the one honest refusal on this screen: a file with fewer
 * than three columns cannot carry a transaction whatever the user designates. Zinc, never rose, in
 * the render: the user did nothing wrong, the file is incomplete.
 */
export function pageStateOf(input: {
	assignment: RoleAssignment;
	columnCount: number;
	submitting?: boolean;
	/** At least one remembered column was found by name and at least one was lost. Plate state 3b. */
	signaturePartial?: boolean;
}): DesignationPageState {
	if (input.submitting) return 'submitting';
	if (input.columnCount < REQUIRED_MAPPING_ROLES.length) return 'tooFewColumns';
	if (input.signaturePartial) return 'signaturePartial';

	const designated = designatedRequiredCount(input.assignment);
	if (designated === 0) return 'nothingDesignated';
	if (designated < REQUIRED_MAPPING_ROLES.length) return 'partial';
	return 'complete';
}

/**
 * Whether the import may be attempted. The primary reads this and nothing else.
 *
 * Deliberately NOT `pageStateOf(...) === 'complete'`: state 3c presents as `nothingDesignated` and
 * `submitting` presents as itself, and reading the state name would make this true or false for
 * reasons about presentation rather than about the three columns being designated.
 */
export function canImport(assignment: RoleAssignment, columnCount: number): boolean {
	return (
		columnCount >= REQUIRED_MAPPING_ROLES.length && missingRequiredRoles(assignment).length === 0
	);
}

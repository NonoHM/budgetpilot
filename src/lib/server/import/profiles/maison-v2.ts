import { DEFAULT_CURRENCY, DEFAULT_EXPONENT, withoutFractionZeros } from '$lib/domain/money';
import { isTransactionNature, validateTransaction } from '$lib/domain/transaction';
import type { TransactionNature } from '$lib/domain/transaction';
import { MAX_SPLITS_PER_TRANSACTION, MIN_SPLITS_PER_TRANSACTION } from '$lib/domain/allocation';
import type {
	CsvImportResult,
	CsvProfileParseInput,
	ImportedSplitPart,
	ImportedTransaction,
	ImportedTransactionType,
	UnkeyedSource
} from '../types';
import type { CsvRefusal, CsvRefusalFact } from '../refusals';
import { addRefusal, buildSummary, emptyResult, readRowDate, toRecord } from '../utils/csv';
import { MAISON_DATE_COLUMN, unkeyedSourceOf } from './maison';
import type { DateOrder } from '../dateOrder';
import { parseAmountCents } from '../utils/money';
import {
	buildPreviewRowId,
	hasStrandedControlCharacter,
	refusalCellValue,
	sanitizeImportedText,
	UNCLASSIFIED_CATEGORY
} from '../utils/safety';
import { foldExactHeader } from '../utils/encoding';

/**
 * « maison » version 2 — the export's own format once a transaction can be répartie (OD-2, option b).
 *
 * **This is a second profile, not an edit to the first.** `maison.ts` still recognises the seven-
 * column header byte for byte, because a file a user exported before this shipped is already on
 * their disk and an export format is a CONTRACT, not an output. Any column added later inherits the
 * same rule: add a version, never change the shape an installed file already has.
 *
 * The file states one line per ALLOCATION, so a répartition is N lines that must be put back
 * together. Three columns make that possible, and each is load-bearing:
 *
 *  - `montant_total` completes the grouping key (date, libellé, montant_total) and is the sum the
 *    parts are checked against.
 *  - `part` is `i/n`: `n` is how a TRUNCATED group is told from a complete one — without it, two of
 *    three lines would import as a perfectly plausible two-part répartition summing to the wrong
 *    total — and `i` restores `position`, which decides which part carries the rounding cent and is
 *    therefore visible to the user rather than an implementation detail.
 *  - `categorie_parent` is the parent's own category, which appears in NO line otherwise: a
 *    correctly-split transaction has a zero remainder, so `allocationsOf` emits only the parts.
 *
 * Everything a group is refused for is refused BEFORE any transaction is produced, so a hand-edited
 * file cannot reach `replaceSplits` with a répartition that does not sum. That service re-checks it
 * anyway — it is the single write path and must not trust a caller — but the refusal a user reads
 * belongs here, with a line number.
 */
export const MAISON_V2_HEADER =
	'date;libelle;categorie;montant;type;nature;source_bancaire;montant_total;part;categorie_parent';

const MAISON_V2_HEADERS = MAISON_V2_HEADER.split(';');
const MAX_CATEGORY_LENGTH = 80;
const PART_PATTERN = /^(\d{1,3})\/(\d{1,3})$/;

export function matchesMaisonV2Header(headers: string[]): boolean {
	const normalizedHeaders = headers.map(foldExactHeader);
	return (
		normalizedHeaders.length === MAISON_V2_HEADERS.length &&
		normalizedHeaders.every((header, index) => header === MAISON_V2_HEADERS[index])
	);
}

/** One parsed line, before the lines of a répartition are put back together. */
interface AllocationLine {
	line: number;
	date: string;
	label: string;
	category: string;
	parentCategory: string;
	amountCents: number;
	totalCents: number;
	type: ImportedTransactionType;
	natureManual: TransactionNature | null;
	index: number;
	count: number;
	/** The currency this line declares (version 4, #1480), absent when it declares none. */
	declaredCurrency?: string;
	/** The exponent this line's amounts were read at. */
	exponent: number;
	unkeyedSource?: UnkeyedSource;
}

/**
 * The denomination of one line, read off a column version 2 does not have (#1480), or the refusal
 * that line gets. Version 2 has no currency, so its reader answers « the destination's exponent ».
 */
export type LineDenomination =
	| {
			ok: true;
			declaredCurrency?: string;
			exponent: number;
			/** Drop zero decimals past `exponent` before parsing (see `parseMaisonV4Rows`). */
			trimFractionZeros?: boolean;
	  }
	| { ok: false; fact: CsvRefusalFact; field: string };

/** Called with the 1-based line number, after the line's width is checked. */
export type LineDenominator = (line: number) => LineDenomination;

/**
 * Where this file's dates are, as indices. See `CsvProfileParser.dateColumns`.
 *
 * Resolved by NAME against the file's own header rather than returned as a constant index, even
 * though the match is exact ordered equality and the answer is therefore always the same. A
 * constant would be correct today and silently wrong the first time a column is inserted before
 * it, which is precisely how a version of this format is added.
 */
export function maisonV2DateColumns(headers: string[]): number[] {
	const index = headers.map(foldExactHeader).indexOf(MAISON_DATE_COLUMN);
	return index >= 0 ? [index] : [];
}

export function parseMaisonV2Rows(
	{ rows, dateOrder, exponent = DEFAULT_EXPONENT, now }: CsvProfileParseInput,
	denominate: LineDenominator = () => ({ ok: true, exponent })
): CsvImportResult {
	const headers = rows[0].cells.map(foldExactHeader);

	if (!matchesMaisonV2Header(headers)) {
		return emptyResult(
			[{ code: 'header-not-recognized', profile: 'maison' }],
			'maison',
			// The rows the file has, like its three sibling profiles. A zero here was the same false
			// figure the row cap carried: a claim about the file rather than about the refusal.
			rows.length - 1
		);
	}

	const refusals: CsvRefusal[] = [];

	// Grouped in file order, so the first line of a group is the one a refusal is reported against —
	// the line the user's eye lands on when they open the file at the reported number.
	const groups = new Map<string, AllocationLine[]>();
	const groupOrder: string[] = [];
	// Lines refused before they could join a group. Counted here rather than derived from
	// `invalidRows` afterwards, so the summary's arithmetic is a tally rather than a guess.
	let ungroupableLines = 0;

	rows.slice(1).forEach((parsedRow) => {
		const parsed = parseAllocationLine(
			parsedRow.cells,
			headers,
			parsedRow.line,
			refusals,
			dateOrder,
			denominate,
			now
		);
		if (!parsed) {
			ungroupableLines += 1;
			return;
		}

		// The currency is part of the key (#1480): parts in two currencies are two groups, each then
		// refused as incomplete, never one total summed across units.
		const key = `${parsed.declaredCurrency ?? ''}|${parsed.date}|${parsed.label.toLowerCase()}|${parsed.totalCents}`;
		const existing = groups.get(key);
		if (existing) {
			existing.push(parsed);
			return;
		}
		groups.set(key, [parsed]);
		groupOrder.push(key);
	});

	const transactions: ImportedTransaction[] = [];
	// Kept at zero and still reported: within one file nothing is a duplicate any more, and
	// saying so in the summary is what stops a reader inferring the counter was forgotten.
	const duplicateRows = 0;
	const validDates: string[] = [];

	for (const key of groupOrder) {
		const group = (groups.get(key) as AllocationLine[]).slice().sort((a, b) => a.index - b.index);
		const line = group[0].line;

		const shape = validateGroupShape(group);
		if (shape) {
			addRefusal(refusals, { kind: 'row', line }, shape.fact, shape.field);
			continue;
		}

		const { date, label, totalCents, type, parentCategory, declaredCurrency, exponent } = group[0];
		// The ordinal is what makes two identical rows two transactions rather than one. The
		// in-file skip that used to sit here collapsed them and counted the second as a
		// duplicate, so a file carrying the same row twice imported one of them.
		// `dedupeGroup` rather than `group`: this file's `group` is the allocation group, a
		// different thing entirely, and one of them shadowing the other would read as the same
		// concept.
		// A nature the whole group agrees on is the parent's override reproduced; a group that
		// disagrees is OD-4 working as designed, and there is no honest single value to store.
		const natures = new Set(group.map((part) => part.natureManual));
		const natureManual = natures.size === 1 ? group[0].natureManual : null;
		// Same rule: parts that disagree on where they came from say nothing.
		const sources = new Set(group.map((part) => part.unkeyedSource));
		const unkeyedSource = sources.size === 1 ? group[0].unkeyedSource : undefined;

		const transaction: ImportedTransaction = {
			id: buildPreviewRowId('csv', line, date, label, totalCents),
			date,
			label,
			amountCents: totalCents,
			category: parentCategory,
			source: 'csv',
			// Spread so an undeclared line carries no key, like `resolvedRows.ts` (#1480).
			...(declaredCurrency ? { declaredCurrency } : {}),
			// #1500: the declared currency's exponent, else the destination's.
			exponent,
			...(unkeyedSource ? { unkeyedSource } : {}),
			metadata: {
				reference: '',
				notes: label,
				type,
				natureManual: natureManual ?? undefined
			}
		};
		if (group.length >= MIN_SPLITS_PER_TRANSACTION) {
			transaction.splitParts = group.map<ImportedSplitPart>((part) => ({
				category: part.category,
				amountCents: part.amountCents
			}));
		}

		// The bound is read in the unit the amount was parsed in (#1451, #1500).
		const validation = validateTransaction(transaction, {
			currency: declaredCurrency ?? DEFAULT_CURRENCY,
			exponent
		});
		if (!validation.ok) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{
					code: 'transaction-invalid',
					violations: validation.violations
				}
			);
			continue;
		}

		// The PARENT's total, once — a per-line sum would report a split transaction's money twice.
		validDates.push(date);
		transactions.push(transaction);
	}

	return {
		transactions,
		invalidRows: refusals,
		summary: buildSummary({
			profile: 'maison',
			// TRANSACTIONS, not physical lines: a file of five répartitions is five things the user
			// asked to import, and a row count of twelve against five valid ones would read as seven
			// failures. Lines refused before a group could form have no group to be counted as, so
			// they are added back individually and the three tallies reconcile.
			totalRows: groupOrder.length + ungroupableLines,
			validRows: transactions.length,
			invalidRows: refusals.length,
			fileLevelRefusals: 0,
			duplicateRows,
			dates: validDates
		})
	};
}

function parseAllocationLine(
	row: string[],
	headers: string[],
	line: number,
	refusals: CsvRefusal[],
	dateOrder: DateOrder | undefined,
	denominate: LineDenominator,
	now: Date | undefined
): AllocationLine | null {
	if (row.length !== headers.length) {
		addRefusal(
			refusals,
			{ kind: 'row', line },
			{ code: 'bad-column-count', expected: headers.length, actual: row.length },
			'colonnes'
		);
		return null;
	}

	// Before the amounts, because the scale of the integer IS the currency's (#1500).
	const denomination = denominate(line);
	if (!denomination.ok) {
		addRefusal(refusals, { kind: 'row', line }, denomination.fact, denomination.field);
		return null;
	}
	const { declaredCurrency, exponent, trimFractionZeros = false } = denomination;

	const record = toRecord(headers, row);

	const dateReading = readRowDate([{ column: 'date', value: record.date }], dateOrder, now);
	if (dateReading.kind === 'refused') {
		addRefusal(refusals, { kind: 'row', line }, dateReading.fact, dateReading.fact.column);
		return null;
	}
	const date = dateReading.date;

	// Checked on the RAW cell, before sanitizing strips it: #652, a control character reaching a
	// stored label crashes the write on PostgreSQL, and this refuses the row rather than silently
	// importing an altered one. See `hasStrandedControlCharacter`'s own docstring.
	if (hasStrandedControlCharacter(record.libelle ?? '')) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'control-character' }, 'libelle');
		return null;
	}
	const label = sanitizeImportedText(record.libelle ?? '');

	const category = resolveV2Category(record.categorie ?? '');
	if (!category.ok) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'category-too-long' }, 'category');
		return null;
	}

	// Falls back to the allocation's own category when the column is blank, which is what a
	// hand-written file looks like. For an unsplit line the two are the same value anyway; for a
	// split one this is the only way to answer at all, and taking the first part is what the column
	// exists to avoid — so a blank cell degrades visibly rather than silently.
	const parentRaw = (record.categorie_parent ?? '').trim();
	const parentCategory = parentRaw ? resolveV2Category(parentRaw) : category;
	if (!parentCategory.ok) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'category-too-long' }, 'category');
		return null;
	}

	// Each refusal names the CELL that caused it, which is why the two zero branches carry their
	// own column instead of both pointing at `montant`: a user handed a refusal has to know which
	// of the two amount columns to go and look at.
	const amount = parseSignedAmount(record.montant ?? '', exponent, trimFractionZeros);
	if (!amount.ok) {
		addRefusal(
			refusals,
			{ kind: 'row', line },
			amount.why === 'zero'
				? { code: 'zero-amount', column: 'montant' }
				: { code: 'invalid-amount', column: 'montant' },
			'amount'
		);
		return null;
	}
	const amountCents = amount.cents;
	const parsedTotal = parseSignedAmount(record.montant_total ?? '', exponent, trimFractionZeros);
	if (!parsedTotal.ok) {
		addRefusal(
			refusals,
			{ kind: 'row', line },
			parsedTotal.why === 'zero'
				? { code: 'zero-amount', column: 'montant_total' }
				: { code: 'invalid-total-amount', column: 'montant_total' },
			'amount'
		);
		return null;
	}
	const totalCents = parsedTotal.cents;

	const type: ImportedTransactionType = amountCents >= 0 ? 'income' : 'expense';
	const rawType = (record.type ?? '').trim().toLowerCase();
	if (rawType !== type) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'type-amount-mismatch' }, 'type');
		return null;
	}

	const rawNature = (record.nature ?? '').trim();
	let natureManual: TransactionNature | null = null;
	if (rawNature) {
		if (!isTransactionNature(rawNature)) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'invalid-nature', value: refusalCellValue(rawNature) },
				'nature'
			);
			return null;
		}
		natureManual = rawNature;
	}

	const part = PART_PATTERN.exec((record.part ?? '').trim());
	if (!part) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'split-column-unreadable' }, 'part');
		return null;
	}
	const index = Number(part[1]);
	const count = Number(part[2]);
	if (index < 1 || count < 1 || index > count || count > MAX_SPLITS_PER_TRANSACTION) {
		addRefusal(refusals, { kind: 'row', line }, { code: 'split-out-of-bounds' }, 'part');
		return null;
	}

	return {
		line,
		date,
		label,
		category: category.value,
		parentCategory: parentCategory.value,
		amountCents,
		totalCents,
		type,
		natureManual,
		index,
		count,
		...(declaredCurrency ? { declaredCurrency } : {}),
		exponent,
		unkeyedSource: unkeyedSourceOf(record.source_bancaire)
	};
}

/** `null` when the group is sound; otherwise the single fact a user is shown for it. */
function validateGroupShape(
	group: AllocationLine[]
): { fact: CsvRefusalFact; field: string } | null {
	const count = group[0].count;
	if (group.some((part) => part.count !== count)) {
		return { fact: { code: 'split-inconsistent' }, field: 'part' };
	}
	// Two directions, two facts, and the pair is ORDERED. Found by break-checking: deleting the
	// length test left the file still refused — by the index test below, since a missing line also
	// shrinks the set — but under the fact `split-duplicate-positions`, which is simply not what
	// happened. And the index test alone cannot see a group with one line too MANY whose indices
	// happen to repeat (1, 2, 2 against a stated 2), because the set is then exactly the right size.
	// So each check earns its place only with the other in front of it: once the count is known to
	// match, a short set can mean nothing but a duplicate.
	if (group.length < count) {
		return { fact: { code: 'split-incomplete' }, field: 'part' };
	}
	if (group.length > count) {
		return { fact: { code: 'split-too-many-lines' }, field: 'part' };
	}
	if (new Set(group.map((part) => part.index)).size !== count) {
		return { fact: { code: 'split-duplicate-positions' }, field: 'part' };
	}
	if (new Set(group.map((part) => part.parentCategory)).size !== 1) {
		return { fact: { code: 'split-parent-category-inconsistent' }, field: 'category' };
	}
	// OD-5: no part may carry the sentinel — money allocated to « à classer » is money that is
	// categorised and uncategorised at once, and a répartie transaction is excluded from the one
	// screen built to find uncategorised money. The PARENT may hold it (that is an ordinary row in
	// the pile), which is why this is asymmetric and why it is checked here rather than on the line.
	// `replaceSplits` refuses it too; without this the refusal would arrive with no line number,
	// after the parent row had already been inserted.
	if (group.length > 1 && group.some((part) => part.category === UNCLASSIFIED_CATEGORY)) {
		return { fact: { code: 'split-reserved-category-on-part' }, field: 'category' };
	}

	// The two zero branches that used to sit here are DELETED rather than kept (#303). They were
	// unreachable then and they would be unreachable now, but for the opposite reason: the refusal
	// moved UPSTREAM into `parseSignedAmount`'s call sites, where the line and the column are still
	// in hand. Keeping a second copy against the day the upstream check moves is how two places
	// that agree today start disagreeing, and an unreachable branch cannot be the one that notices.
	const total = group[0].totalCents;
	// Same sign as the parent, for the same reason `replaceSplits` refuses the opposite one: a part
	// pointing the other way is a refund or a transfer, not an allocation, and no per-category total
	// can interpret it. Checked here too so the refusal carries a line number.
	if (group.some((part) => part.amountCents > 0 !== total > 0)) {
		return { fact: { code: 'split-sign-opposite' }, field: 'amount' };
	}
	if (group.reduce((sum, part) => sum + part.amountCents, 0) !== total) {
		return { fact: { code: 'split-sum-mismatch' }, field: 'amount' };
	}

	return null;
}

/**
 * A parse failure and a zero are two different refusals, and this used to fold them into one
 * `null` (#303). The caller could not tell them apart, so it reported `invalid-amount` for both —
 * and that sentence is FALSE for a zero: the cell parsed correctly and was refused by a rule the
 * application applies on purpose. `maison` v1 says « montant à zéro refusé » for the same input,
 * and these are two versions of ONE export format, so a user moving between them saw the reason
 * change for no reason they could see.
 *
 * Discriminated rather than a sentinel number, because every sentinel available here is a legal
 * amount somewhere else in the file.
 */
const EXPORTED_DECIMAL = /^[+-]?\d+\.\d+$/;

type SignedAmount = { ok: true; cents: number } | { ok: false; why: 'unparseable' | 'zero' };

function parseSignedAmount(
	raw: string,
	exponent: number,
	trimFractionZeros: boolean
): SignedAmount {
	// The export prefixes a leading apostrophe onto anything a spreadsheet would evaluate, which
	// every negative amount is. v1 strips it in the same place and for the same reason.
	const unguarded = raw.trim().replace(/^'/, '');
	// The export's own decimal POINT only: on « 1,200 » the comma may be grouping, and trimming it
	// would change the value. Linear helper, #1568.
	const amountText =
		trimFractionZeros && EXPORTED_DECIMAL.test(unguarded)
			? withoutFractionZeros(unguarded)
			: unguarded;
	const amountCents = parseAmountCents(amountText, exponent);
	if (amountCents === null) return { ok: false, why: 'unparseable' };
	if (amountCents === 0) return { ok: false, why: 'zero' };
	return { ok: true, cents: amountCents };
}

function resolveV2Category(rawValue: string): { ok: true; value: string } | { ok: false } {
	const sanitized = sanitizeImportedText(rawValue);
	if (!sanitized) return { ok: true, value: UNCLASSIFIED_CATEGORY };
	if (sanitized.length > MAX_CATEGORY_LENGTH) return { ok: false };
	// Accepted rather than refused, exactly as in v1 and for the same reason: it is what the export
	// writes for every row in the « à classer » pile.
	return { ok: true, value: sanitized };
}

import { normalizeForMatch } from './normalize';

/**
 * A bank label read as a payee: `name` for the screen, `key` for comparing two labels.
 *
 * Derived on every read and never stored, so changing the rules below changes every screen at
 * once and needs no migration. The raw label stays the record: search, rules and recurrence
 * detection still read it.
 */
export interface Payee {
	name: string;
	key: string;
}

// Leading bank wording, matched on accent-folded uppercase tokens, longest phrase first.
const PREFIXES = [
	'PURCHASE AUTHORIZED ON',
	'FACTURE CARTE DU',
	'FACTURE CARTE',
	'PRELEVEMENT EUROPEEN',
	'VIREMENT EUROPEEN',
	'VIR EUROPEEN',
	'VIR RECU',
	'VIR EMIS',
	'ACHAT CB',
	'CHECKCARD',
	'PURCHASE',
	'REMBT',
	'AVOIR',
	'PAIEMENT PAR CARTE',
	'DEBIT CARD PURCHASE',
	'VIR SEPA INST',
	'VIREMENT SEPA EMIS',
	'VIREMENT SEPA RECU',
	'CARD PAYMENT TO',
	'DIRECT DEBIT TO',
	'FASTER PAYMENTS TO',
	'FASTER PAYMENT TO',
	'FASTER PAYMENT FROM',
	'CONTACTLESS PAYMENT',
	'PRLV SEPA',
	'PRELEVEMENT SEPA',
	'VIR SEPA RECU',
	'VIR SEPA EMIS',
	'VIR SEPA',
	'VIR INST',
	'VIREMENT SEPA',
	'VIREMENT EMIS',
	'VIREMENT RECU',
	'PAIEMENT CB',
	'RETRAIT DAB',
	'CARD PAYMENT',
	'DIRECT DEBIT',
	'FASTER PAYMENTS',
	'FASTER PAYMENT',
	'POS PURCHASE',
	'TRANSFER TO',
	'TRANSFER FROM',
	'ACH DEBIT',
	'CONTACTLESS',
	'PRELEVEMENT',
	'VIREMENT',
	'CARTE',
	'PRLV',
	'VIR',
	'CB',
	'DD',
	'POS',
	'ACH'
]
	.map((phrase) => phrase.split(' '))
	.sort((a, b) => b.length - a.length);

const LEADING_CONNECTORS = new Set(['DE', 'A', 'TO', 'FROM', 'VERS']);
const TRAILING_WORDS = new Set(['DE', 'DU', 'LE', 'A', 'ON', 'AT', 'TO', 'CARTE', 'CB']);
// Field markers French and English exports put after the payee: everything from here on is a
// reference, a mandate or a free-text reason.
const FIELD_MARKERS = new Set(['REF', 'REFERENCE', 'MDT', 'RUM', 'ECH', 'MOTIF', 'ID']);

const DATE = /^\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?$/;
const CARD_MASK = /^(?:X+|\*+|CB\*+)\d{2,}$/;
const NUMERIC = /^[#*]?\d[\d/.:,-]*$/;
const GLUED_REFERENCE = /^(\p{L}{2,})\d{4,}$/u;

function fold(token: string): string {
	let folded = normalizeForMatch(token).toUpperCase().replace(/^\/+/, '');
	while (folded.endsWith(':')) folded = folded.slice(0, -1);
	return folded;
}

function isNoise(folded: string): boolean {
	return DATE.test(folded) || CARD_MASK.test(folded) || NUMERIC.test(folded) || folded === '';
}

function isCut(folded: string): boolean {
	if (isNoise(folded)) return true;
	if (FIELD_MARKERS.has(folded.split('/')[0])) return true;
	// An alphanumeric run carrying four digits or more is a reference, not a word.
	if (/\d{4}/.test(folded)) return true;
	// The detail masks a digit followed by six more characters (anonymizeDetailText), so the
	// heading cuts it too rather than show what the line under it hides.
	const digit = folded.search(/\d/);
	return digit !== -1 && digit <= folded.length - 7 && /^[A-Z0-9]+$/.test(folded);
}

function prefixLength(folded: string[], start: number): number {
	for (const phrase of PREFIXES) {
		if (phrase.every((word, index) => folded[start + index] === word)) return phrase.length;
	}
	return 0;
}

function titleCase(text: string): string {
	return text
		.toLowerCase()
		.replace(/(^|[\s&-])(\p{L})/gu, (_, lead, letter) => lead + letter.toUpperCase());
}

export function cleanPayee(label: string): Payee {
	const raw = label.normalize('NFKC').trim();
	const tokens = raw.split(/\s+/).filter(Boolean);
	const folded = tokens.map(fold);

	// An index, not a slice per step: a label of thousands of numeric tokens stays linear.
	let start = 0;
	for (;;) {
		let skip = prefixLength(folded, start);
		if (skip === 0 && start < folded.length) {
			if (isNoise(folded[start]) || LEADING_CONNECTORS.has(folded[start])) skip = 1;
		}
		if (skip === 0) break;
		start += skip;
	}

	const kept: string[] = [];
	for (let index = start; index < tokens.length; index++) {
		const token = tokens[index];
		const glued = GLUED_REFERENCE.exec(token);
		if (glued) {
			// Glued to the name's start it is the name (« CARREFOUR1234 »); after it, a marker or a
			// country code (« REF12345 », an IBAN), so it goes.
			if (kept.length === 0) kept.push(glued[1]);
			break;
		}
		if (isCut(folded[index])) break;
		kept.push(token.replace(/^\/+/, ''));
	}
	while (kept.length > 0 && TRAILING_WORDS.has(fold(kept[kept.length - 1]))) kept.pop();

	const cleaned = kept.join(' ');
	// Empty when nothing survives: the caller decides what to show instead.
	const name = !/[\p{L}\p{N}]/u.test(cleaned)
		? ''
		: /\p{Ll}/u.test(cleaned)
			? cleaned
			: titleCase(cleaned);
	const key = normalizeForMatch(name)
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
	return { name, key };
}

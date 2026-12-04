import { DOMParser, type Element } from '@xmldom/xmldom';
import { joinLabel, machineDecimal, StatementRefusal, type StatementEntry } from './statement';

const NOT_BOOKED = new Set(['PDNG', 'INFO', 'FUTR']);

const CAMT_053 = /^urn:iso:std:iso:20022:tech:xsd:camt\.053\.001\.\d{2}$/;

/**
 * ISO 20022 camt.053 (end-of-day statement), any version from .001.02.
 *
 * Parsed with xmldom, already shipped as the `.xlsx` parser's dependency, which expands no DTD
 * entities (`xml-entities.spec.ts`); `readStatement` also refuses any DOCTYPE before this runs.
 *
 * One `Ntry` is one movement of the account, so it is one row even when it batches several `TxDtls`.
 * Entries marked not booked (PDNG, INFO, FUTR) are skipped: a pending one would be imported now and again once booked, under a
 * different date, which the fingerprint deduplication cannot recognise as the same movement.
 */
export function readCamt053(text: string): StatementEntry[] {
	let root: Element | null;
	try {
		root = new DOMParser({
			// Every report refuses, warnings included: xmldom WARNS about an unquoted attribute and
			// reads on, and a statement that is not well-formed XML is not one to guess about. It
			// also warns about a U+FFFD the bank wrote itself (`decode` never produces one): damaged
			// encoding is a fact about the file, so that file is refused whole too.
			onError: () => {
				throw new StatementRefusal('unreadable_statement');
			}
		}).parseFromString(text, 'text/xml').documentElement;
	} catch {
		throw new StatementRefusal('unreadable_statement');
	}
	if (!root || root.localName !== 'Document' || !CAMT_053.test(root.namespaceURI ?? ''))
		throw new StatementRefusal('unreadable_statement');

	const entries: StatementEntry[] = [];
	for (const statement of children(child(root, 'BkToCstmrStmt'), 'Stmt')) {
		const id = child(child(statement, 'Acct'), 'Id');
		const account = textOf(child(id, 'IBAN')) || textOf(child(child(id, 'Othr'), 'Id'));
		for (const entry of children(statement, 'Ntry')) {
			// ISO ExternalEntryStatus1Code: only the codes that SAY not booked are skipped. A
			// proprietary status (`<Prtry>`) is imported rather than dropped unseen.
			if (NOT_BOOKED.has(textOf(child(entry, 'Sts')))) continue;

			const amount = child(entry, 'Amt');
			const direction = textOf(child(entry, 'CdtDbtInd'));
			const value = machineDecimal(textOf(amount));
			const booked = child(entry, 'BookgDt') ?? child(entry, 'ValDt');
			const date = textOf(child(booked, 'Dt')) || textOf(child(booked, 'DtTm')).slice(0, 10);
			// The other party: whom a debit paid, who paid a credit. `Cdtr/Nm` up to v.07,
			// `Cdtr/Pty/Nm` after, so the first `Nm` below it.
			const party = child(
				child(child(child(entry, 'NtryDtls'), 'TxDtls'), 'RltdPties'),
				direction === 'DBIT' ? 'Cdtr' : 'Dbtr'
			);
			const remittance = [...descendants(entry, 'Ustrd')].map(textOf);

			entries.push({
				date,
				// Counterparty and remittance first, as Actual Budget reads it: banks often fill
				// AddtlNtryInf with the product name (« SEPA CREDIT TRANSFER ») on every entry.
				label:
					joinLabel([textOf(descendants(party, 'Nm')[0] ?? null), ...remittance]) ||
					textOf(child(entry, 'AddtlNtryInf')),
				// A missing or unknown indicator leaves the amount empty, so the row is refused rather
				// than imported with a sign nobody stated.
				amount: direction === 'DBIT' ? `-${value}` : direction === 'CRDT' ? value : '',
				currency: amount?.getAttribute('Ccy') ?? '',
				account
			});
		}
	}
	return entries;
}

function children(parent: Element | null, name: string): Element[] {
	if (!parent) return [];
	const found: Element[] = [];
	for (let node = parent.firstChild; node; node = node.nextSibling)
		if (node.nodeType === 1 && (node as Element).localName === name) found.push(node as Element);
	return found;
}

function child(parent: Element | null, name: string): Element | null {
	return children(parent, name)[0] ?? null;
}

function descendants(parent: Element | null, name: string): Element[] {
	return parent ? Array.from(parent.getElementsByTagNameNS('*', name)) : [];
}

function textOf(element: Element | null): string {
	return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

import { money, toDecimalString } from '$lib/domain/money';
import type { Locale } from '$lib/paraglide/runtime';
import { escapeXml, withoutNonXml } from '$lib/server/xml/text';
import { signedCents, statementWriter, type Statement } from './statements';

/**
 * OFX 2.2, the XML one: its text is UTF-8 with nothing to declare, where OFX 1 needs a code page.
 *
 * The specification asks for a bank number, an account number and a balance. The app has neither
 * number, and writes its own reference: the same for an account until a backup is restored, so that
 * the other app files the next export in the same place. The balance is the last one the bank or the member stated. When
 * there is none the element is left out, against the specification, rather than an amount made up.
 */
function ofx(
	{ accountId, currency, ownCurrency, balance, rows }: Statement,
	locale: Locale
): string {
	const days = rows.map(({ date }) => date.getTime());
	const lines = [
		'<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
		'<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>',
		`<OFX><SIGNONMSGSRSV1><SONRS>${STATUS}<DTSERVER>${day(new Date())}</DTSERVER>` +
			`<LANGUAGE>${LANGUAGES[locale]}</LANGUAGE></SONRS></SIGNONMSGSRSV1>`,
		`<BANKMSGSRSV1><STMTTRNRS><TRNUID>0</TRNUID>${STATUS}<STMTRS><CURDEF>${currency}</CURDEF>`,
		// Letters in both, or our own import would take the reference for an account number.
		`<BANKACCTFROM><BANKID>BP-EXPORT</BANKID><ACCTID>BP-${escapeXml(accountId.slice(-14))}` +
			`${ownCurrency ? '' : `-${currency}`}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>`,
		`<BANKTRANLIST><DTSTART>${day(new Date(days.reduce((a, b) => Math.min(a, b))))}</DTSTART>` +
			`<DTEND>${day(new Date(days.reduce((a, b) => Math.max(a, b))))}</DTEND>`
	];
	for (const row of rows) {
		const amountCents = signedCents(row);
		const [name, memo] = nameAndMemo(row.label);
		lines.push(
			`<STMTTRN><TRNTYPE>${amountCents < 0 ? 'DEBIT' : 'CREDIT'}</TRNTYPE>` +
				`<DTPOSTED>${day(row.date)}</DTPOSTED>` +
				`<TRNAMT>${toDecimalString(money(amountCents, row.currency, row.exponent))}</TRNAMT>` +
				// What tells the other app that it already has this transaction.
				`<FITID>${escapeXml(row.id)}</FITID>` +
				(name && `<NAME>${escapeXml(name)}</NAME>`) +
				(memo && `<MEMO>${escapeXml(memo)}</MEMO>`) +
				'</STMTTRN>'
		);
	}
	lines.push(
		'</BANKTRANLIST>' +
			(balance
				? `<LEDGERBAL><BALAMT>${toDecimalString(balance.amount)}</BALAMT>` +
					`<DTASOF>${day(balance.day)}</DTASOF></LEDGERBAL>`
				: ''),
		'</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
		''
	);
	return lines.join('\n');
}

export const writeOfx = statementWriter('ofx', ofx);

const STATUS = '<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>';
const LANGUAGES = { en: 'ENG', fr: 'FRA' };

/**
 * With a time, which some readers complain about without, and one that is the same day from
 * UTC-10 to UTC+13 for a reader that turns it into its own.
 */
const day = (date: Date) => `${date.toISOString().slice(0, 10).replace(/-/g, '')}105900`;

/** The most characters of `NAME` and `MEMO`. */
const MAX_NAME = 32;
const MAX_MEMO = 255;

/**
 * A label is often longer than a name may be: the name takes the words that fit and the memo the
 * rest. Our own import puts a space between the two and drops a memo equal to the name, so a label
 * that would not come back from that goes whole in the memo: another label is another transaction.
 */
function nameAndMemo(label: string): [name: string, memo: string] {
	const text = Array.from(withoutNonXml(label).replace(/\s+/g, ' ').trim());
	if (text.length <= MAX_NAME) return [text.join(''), ''];
	for (let end = MAX_NAME; end > 0; end--) {
		if (text[end] !== ' ') continue;
		const [name, rest] = [text.slice(0, end).join(''), text.slice(end + 1)];
		if (name !== rest.join('')) return [name, rest.slice(0, MAX_MEMO).join('')];
	}
	return ['', text.slice(0, MAX_MEMO).join('')];
}

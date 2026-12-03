import { denominationOf } from '$lib/domain/currencies';
import { ANCHOR_CURRENCY, parseRate, type DatedRate } from '$lib/domain/exchangeRate';
import { isStorableIsoDate } from '$lib/domain/transaction';

/** The file is not one the ECB publishes: nothing from it is stored. */
export class EcbFileRefused extends Error {
	constructor() {
		super('ECB reference rate file refused');
		this.name = 'EcbFileRefused';
	}
}

// The envelope's opening, up to the outer `<Cube>`: the ECB's two namespaces and its fixed header.
const HEAD =
	/^\s*(?:<\?xml version=(['"])1\.0\1 encoding=(['"])UTF-8\2\?>)?\s*<gesmes:Envelope xmlns:gesmes=(['"])http:\/\/www\.gesmes\.org\/xml\/2002-08-01\3 xmlns=(['"])http:\/\/www\.ecb\.int\/vocabulary\/2002-08-01\/eurofxref\4>\s*<gesmes:subject>Reference rates<\/gesmes:subject>\s*<gesmes:Sender>\s*<gesmes:name>European Central Bank<\/gesmes:name>\s*<\/gesmes:Sender>\s*<Cube>/y;

// One token of the rate section. Every quantifier is bounded, so a scan is linear in the input.
const TOKEN =
	/\s*(?:<Cube time=(['"])([^'"<>&]{0,16})\1>|<Cube currency=(['"])([^'"<>&]{0,8})\3 rate=(['"])([^'"<>&]{0,24})\5\/>|(<\/Cube>))/y;

const TAIL = /\s*<\/Cube>\s*<\/gesmes:Envelope>\s*$/y;

/**
 * A storable calendar day at UTC midnight, or null: `2026-02-30` is not rolled into March, and a
 * year outside the storable range (#758) is refused like any other malformed date.
 */
function readDay(text: string): Date | null {
	return isStorableIsoDate(text) ? new Date(`${text}T00:00:00.000Z`) : null;
}

/**
 * Reads an ECB euro reference rate file (`eurofxref-daily.xml`, `-hist-90d.xml`, `-hist.xml`)
 * against its exact published shape (#1452). These bytes come from outside and reach storage.
 *
 * Not a general XML parser, on purpose: the history file is 8.2 MB and 220 000 elements, and a DOM
 * of it ran a 192 MB heap out of memory (measured 2026-12-03), at boot, where a crash restarts the
 * container into the same fetch. So the file is read by a closed grammar: the ECB's fixed header,
 * then only `<Cube time>`, `<Cube currency rate/>` and `</Cube>` tokens, then the closing tags. Any
 * other byte, a DOCTYPE, an entity, a comment or a text node included, refuses the whole file. No
 * entity can expand because `&` matches no token.
 *
 * A row is kept only when its day is a calendar day, its currency an ISO 4217 code other than the
 * euro, and its rate passes `parseRate`. `skipped` counts a code no member can hold (the history
 * file still carries currencies since withdrawn, TRL to LTL: 27 979 skipped beside 194 419 kept on
 * 2026-12-03, with 0 refused); `refused` counts a malformed row, so that figure means damage.
 * The same file parsed in 101 ms and 30 MB of heap here.
 */
export function readEcbFile(text: string): { rows: DatedRate[]; refused: number; skipped: number } {
	HEAD.lastIndex = 0;
	if (!HEAD.test(text)) throw new EcbFileRefused();

	const rows: DatedRate[] = [];
	let refused = 0;
	let skipped = 0;
	let day: Date | null | undefined; // undefined: outside a day; null: inside one with a bad date
	let position = HEAD.lastIndex;
	for (;;) {
		TAIL.lastIndex = position;
		if (day === undefined && TAIL.test(text)) break;
		TOKEN.lastIndex = position;
		const token = TOKEN.exec(text);
		if (!token) throw new EcbFileRefused();
		position = TOKEN.lastIndex;

		if (token[2] !== undefined) {
			if (day !== undefined) throw new EcbFileRefused(); // a day inside a day
			day = readDay(token[2]);
			if (!day) refused++;
		} else if (token[7] !== undefined) {
			if (day === undefined) throw new EcbFileRefused(); // closes nothing
			day = undefined;
		} else {
			if (day === undefined) throw new EcbFileRefused(); // a rate outside a day
			const [currency, rate] = [token[4], parseRate(token[6])];
			if (!day) continue; // already counted once for its day
			if (currency === ANCHOR_CURRENCY || !denominationOf(currency)) skipped++;
			else if (rate) rows.push({ date: day, currency, rate });
			else refused++;
		}
	}
	if (rows.length + refused + skipped === 0) throw new EcbFileRefused();
	return { rows, refused, skipped };
}
